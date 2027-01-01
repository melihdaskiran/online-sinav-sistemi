namespace Exam.Api;

internal sealed class ExamService(IExamStore store, CatalogService catalog, TimeProvider clock)
{
    public Task<ExamView[]> ListExamsAsync(string userId, string role, CancellationToken cancellation) =>
        role == ExamRoles.Student
            ? store.ReadScopedAsync(state => ListStudentExams(state, userId), ExamStoreScope.ForStudentExamList(userId), cancellation)
            : Task.FromResult(ListStaffExams(userId, role));

    private ExamView[] ListStudentExams(ExamState state, string userId)
    {
        RequireActiveUser(state, userId, ExamRoles.Student);
        var now = clock.GetUtcNow();
        var attempts = state.Sessions.Where(session => session.StudentId == userId).ToDictionary(session => session.ExamId);
        return state.Exams
            .Where(exam => attempts.ContainsKey(exam.Id) || CanStart(exam, userId))
            .Select(exam =>
            {
                var attempt = attempts.GetValueOrDefault(exam.Id);
                var availability = attempt?.Status switch
                {
                    "active" => "in_progress",
                    "cancelled" => "cancelled",
                    null => Availability(exam, now),
                    _ => "completed"
                };
                return ToExamView(exam, [], attempt is not null, availability);
            }).ToArray();
    }

    private ExamView[] ListStaffExams(string userId, string role) => store.Read(state =>
    {
        RequireActiveUser(state, userId, role);
        var now = clock.GetUtcNow();
        var attempted = state.Sessions.Select(session => session.ExamId).ToHashSet();
        var emails = state.Users.ToDictionary(user => user.Id, user => user.Email);
        return state.Exams
            .Where(exam => role == ExamRoles.Admin || role == ExamRoles.Instructor && exam.InstructorId == userId)
            .Select(exam => StaffView(exam, emails, attempted.Contains(exam.Id), now))
            .ToArray();
    });

    public async Task<ExamView> CreateExamAsync(string instructorId, CreateExamRequest request, CancellationToken cancellation)
    {
        var title = RequireText(request.Title, "Sınav adı", 3, 120);
        var mode = request.Mode;
        if (mode is not ("fixed" or "adaptive") || request.DurationMinutes is not (>= 1 and <= 180))
        {
            throw Invalid("Geçerli bir sınav türü ve 1–180 dakika arası süre girin.");
        }
        if (request.TopicQuotas is not { Length: >= 1 and <= 12 } quotas)
        {
            throw Invalid("1–12 konu için soru sayısı belirleyin.");
        }
        var validatedQuotas = quotas.Select(quota =>
        {
            if (quota is not { Count: >= 1 and <= 30 })
            {
                throw Invalid("Her konu için 1–30 soru belirleyin.");
            }
            return quota.TopicId is null
                ? new TopicQuotaRequest(CatalogService.RequireLegacyTopicName(quota.Topic), quota.Count, null)
                : new TopicQuotaRequest(null, quota.Count, RequireText(quota.TopicId, "Konu kimliği", 1, 100));
        }).ToArray();
        if (validatedQuotas.Sum(quota => quota.Count) > 60)
        {
            throw Invalid("Konuları birer kez ekleyin ve en fazla 60 soru seçin.");
        }

        var hasAccess = request.Published || request.OpensAt.HasValue || request.ClosesAt.HasValue || request.StudentEmails is not null || request.GroupIds is not null;
        var access = hasAccess ? ValidateAccess(request.OpensAt, request.ClosesAt) : null;
        var legacyNames = validatedQuotas.Where(quota => quota.Topic is not null).Select(quota => quota.Topic!)
            .Distinct(StringComparer.Ordinal).ToArray();
        var normalizedNames = await catalog.NormalizeLegacyTopicsAsync(legacyNames, cancellation);

        return store.Write((state, now) =>
        {
            RequireActiveUser(state, instructorId, ExamRoles.Instructor);
            var resolvedQuotas = ResolveQuotas(state.Courses, instructorId, validatedQuotas, normalizedNames);
            var activeQuestions = state.Questions.Where(question => question.InstructorId == instructorId && !question.Archived)
                .ToLookup(question => question.TopicId);
            var questionPool = new List<Question>();
            foreach (var quota in resolvedQuotas)
            {
                var candidates = activeQuestions[quota.TopicId].ToArray();
                if (candidates.Length < quota.Count)
                {
                    throw Invalid($"“{quota.Topic}” konusunda yeterli soru yok.");
                }
                questionPool.AddRange(candidates.Select(question => question with
                {
                    Topic = quota.Topic, Options = question.Options.ToArray()
                }));
            }
            var exam = new ExamDefinition(NewId(), instructorId, title, mode, request.DurationMinutes.Value,
                resolvedQuotas, questionPool.ToArray());
            if (access is not null)
            {
                ApplyAccess(exam, access, StudentGroups.ResolveMembers(state, instructorId, request.GroupIds, request.StudentEmails));
            }
            if (request.Published)
            {
                RequirePublishable(exam, now);
                exam.Published = true;
            }
            state.Exams.Add(exam);
            return StaffView(state, exam, now);
        }, courseCatalogInstructorId: instructorId, rosterInstructorId: instructorId);
    }

    private static TopicQuota[] ResolveQuotas(List<Course> courses, string instructorId,
        TopicQuotaRequest[] requested, Dictionary<string, string> normalizedNames)
    {
        var topicsById = courses.SelectMany(course => course.Topics).ToDictionary(topic => topic.Id);
        var defaultTopics = courses.Find(course => course.Id == CatalogService.DefaultCourseId(instructorId))?.Topics ?? [];
        var included = new HashSet<string>(StringComparer.Ordinal);
        return requested.Select(quota =>
        {
            var topic = quota.TopicId is { } id ? topicsById.GetValueOrDefault(id) :
                defaultTopics.Find(candidate => candidate.NormalizedName == normalizedNames[quota.Topic!]);
            if (topic is null)
            {
                throw quota.TopicId is not null ? NotFound("Konu bulunamadı.") :
                    Invalid($"“{quota.Topic}” konusunda yeterli soru yok.");
            }
            if (!included.Add(topic.Id))
            {
                throw Invalid("Konuları birer kez ekleyin ve en fazla 60 soru seçin.");
            }
            return new TopicQuota(topic.Name, quota.Count, topic.Id);
        }).ToArray();
    }

    public ExamView SetAccess(string instructorId, string examId, ExamAccessRequest request) => store.Write((state, now) =>
    {
        var exam = FindOwnedExam(state, instructorId, examId);
        if (exam.Published || state.Sessions.Any(session => session.ExamId == exam.Id))
        {
            throw Conflict("Katılım ayarları yalnızca oturum açılmamış taslaklarda değiştirilebilir.");
        }
        ApplyAccess(exam, ValidateAccess(request.OpensAt, request.ClosesAt),
            StudentGroups.ResolveMembers(state, instructorId, request.GroupIds, request.StudentEmails));
        return StaffView(state, exam, now);
    }, rosterInstructorId: instructorId);

    public ExamView SetPublication(string instructorId, string examId, PublicationRequest request)
    {
        if (request.Published is not bool published)
        {
            throw Invalid("Yayın durumu belirtilmelidir.");
        }
        return store.Write((state, now) =>
        {
            var exam = FindOwnedExam(state, instructorId, examId);
            if (published == exam.Published)
            {
                return StaffView(state, exam, now);
            }
            if (state.Sessions.Any(session => session.ExamId == exam.Id))
            {
                throw Conflict("Oturum açılmış bir sınavın yayın durumu değiştirilemez.");
            }
            if (published)
            {
                RequirePublishable(exam, now);
            }
            exam.Published = published;
            return StaffView(state, exam, now);
        });
    }

    public ExamView PublishResults(string instructorId, string examId) => store.Write((state, now) =>
    {
        var exam = FindOwnedExam(state, instructorId, examId);
        if (exam.ResultsPublishedAt is null)
        {
            if (exam.ClosesAt > now)
            {
                throw Conflict("Sonuçlar yalnızca katılım penceresi kapandıktan sonra yayımlanabilir.");
            }
            var sessions = state.Sessions.Where(session => session.ExamId == exam.Id).ToArray();
            if (sessions.Length == 0 || sessions.Any(session => session.Status == "active"))
            {
                throw Conflict("Sonuçları yayımlamak için en az bir oturum açılmış olmalı ve açık oturum kalmamalıdır.");
            }
            exam.ResultsPublishedAt = now;
        }
        return StaffView(state, exam, now);
    });

    public Task<SessionView> StartSessionAsync(
        string studentId, string examId, CancellationToken cancellation) => store.WriteScopedAsync((state, now) =>
    {
        RequireActiveUser(state, studentId, ExamRoles.Student);
        var exam = state.Exams.Find(exam => exam.Id == examId) ?? throw NotFound("Sınav bulunamadı.");
        var existing = state.Sessions.Find(session => session.ExamId == examId && session.StudentId == studentId);
        if (existing is not null)
        {
            return ToSessionView(existing, exam);
        }
        if (!CanStart(exam, studentId))
        {
            throw NotFound("Sınav bulunamadı.");
        }

        if (exam.OpensAt is not { } opensAt || exam.ClosesAt is not { } closesAt || now < opensAt || now >= closesAt)
        {
            throw Conflict("Sınav şu anda katılıma açık değil.");
        }

        var personalDeadline = now.AddMinutes(exam.DurationMinutes);
        var session = new ExamSession
        {
            Id = NewId(),
            ExamId = examId,
            StudentId = studentId,
            Deadline = personalDeadline < closesAt ? personalDeadline : closesAt
        };
        SelectNextQuestion(exam, session, now);
        state.Sessions.Add(session);
        return ToSessionView(session, exam);
    }, ExamStoreScope.ForStudentExam(studentId, examId), cancellation);

    public Task<SessionView> GetSessionAsync(
        string studentId, string sessionId, CancellationToken cancellation) => store.ReadScopedAsync(state =>
    {
        var session = FindOwnedSession(state, studentId, sessionId);
        return ToSessionView(session, SessionExam(state, session));
    }, ExamStoreScope.ForStudentSession(studentId, sessionId), cancellation);

    public Task<SessionView> SaveAnswerDraftAsync(
        string studentId, string sessionId, SaveAnswerDraftRequest request, CancellationToken cancellation)
    {
        var questionId = RequireText(request.QuestionId, "Soru kimliği", 1, 100);
        if (request.OptionIndex is not int optionIndex || optionIndex < 0)
        {
            throw Invalid("Geçerli bir cevap seçeneği gerekir.");
        }
        if (request.ExpectedVersion is not int expectedVersion || expectedVersion < 0)
        {
            throw Invalid("Geçerli bir taslak sürümü gerekir.");
        }

        return store.WriteScopedAsync((state, _) =>
        {
            var session = FindOwnedSession(state, studentId, sessionId);
            var exam = SessionExam(state, session);
            if (session.Status != "active")
            {
                return ToSessionView(session, exam);
            }
            if (CurrentQuestion(session, exam) is not { } question || question.Id != questionId)
            {
                throw Conflict("Yalnızca ekrandaki güncel sorunun taslağı kaydedilebilir.");
            }
            if (optionIndex >= question.Options.Length)
            {
                throw Invalid("Geçerli bir cevap seçeneği gerekir.");
            }

            var current = DraftForQuestion(session, question);
            if (current?.OptionIndex == optionIndex)
            {
                return ToSessionView(session, exam);
            }
            var currentVersion = current?.Version ?? 0;
            if (currentVersion != expectedVersion || currentVersion == int.MaxValue)
            {
                throw Conflict("Cevap taslağı değişti. Güncel taslağı yeniden yükleyin.");
            }

            session.AnswerDraft = new AnswerDraft(questionId, optionIndex, currentVersion + 1);
            return ToSessionView(session, exam);
        }, ExamStoreScope.ForStudentSession(studentId, sessionId), cancellation);
    }

    public Task<(SessionView Session, bool Completed)> SaveAnswerAsync(
        string studentId, string sessionId, SaveAnswerRequest request, CancellationToken cancellation)
    {
        var requestId = RequireText(request.RequestId, "İstek kimliği", 1, 100);
        var questionId = RequireText(request.QuestionId, "Soru kimliği", 1, 100);
        if (request.OptionIndex is not int optionIndex || optionIndex < 0)
        {
            throw Invalid("Geçerli bir cevap seçeneği gerekir.");
        }

        return store.WriteScopedAsync<(SessionView, bool)>((state, now) =>
        {
            var session = FindOwnedSession(state, studentId, sessionId);
            var exam = SessionExam(state, session);
            var priorAnswer = session.Answers.Find(answer => answer.RequestId == requestId);
            if (priorAnswer is not null)
            {
                if (priorAnswer.QuestionId != questionId || priorAnswer.OptionIndex != optionIndex)
                {
                    throw Conflict("İstek kimliği başka bir cevap için kullanıldı.");
                }
                return (ToSessionView(session, exam), false);
            }
            if (session.Status != "active")
            {
                return (ToSessionView(session, exam), false);
            }
            if (CurrentQuestion(session, exam) is not { } question || question.Id != questionId)
            {
                throw Conflict("Yalnızca ekrandaki güncel soru cevaplanabilir.");
            }
            if (optionIndex >= question.Options.Length)
            {
                throw Invalid("Geçerli bir cevap seçeneği gerekir.");
            }

            // Check after idempotent replay, under the same lock as the draft write.
            // A client without a draft can still post an answer directly.
            var draft = DraftForQuestion(session, question);
            if ((request.ExpectedVersion ?? 0) != (draft?.Version ?? 0)
                || draft is not null && draft.OptionIndex != optionIndex)
            {
                throw Conflict("Cevap taslağı değişti. Güncel seçimi kontrol edip yeniden onaylayın.");
            }

            session.Answers.Add(new StudentAnswer(questionId, optionIndex, requestId,
                optionIndex == question.CorrectIndex, Math.Max(0, (now - session.QuestionOpenedAt).TotalSeconds)));
            var completed = session.Answers.Count == exam.QuestionCount;
            if (completed)
            {
                MarkSubmitted(session, now);
            }
            else
            {
                session.AnswerDraft = null;
                SelectNextQuestion(exam, session, now);
            }
            return (ToSessionView(session, exam), completed);
        }, ExamStoreScope.ForStudentSession(studentId, sessionId), cancellation);
    }

    public Task<SessionView> SubmitSessionAsync(
        string studentId, string sessionId, CancellationToken cancellation) => store.WriteScopedAsync((state, now) =>
    {
        var session = FindOwnedSession(state, studentId, sessionId);
        if (session.Status == "active")
        {
            MarkSubmitted(session, now);
        }
        return ToSessionView(session, SessionExam(state, session));
    }, ExamStoreScope.ForStudentSession(studentId, sessionId), cancellation);

    private static void MarkSubmitted(ExamSession session, DateTimeOffset now)
    {
        session.Status = "submitted";
        session.CompletedAt = now;
        session.AnswerDraft = null;
    }

    public Task<string?> RecordEventAsync(
        string studentId, string sessionId, RecordEventRequest request, CancellationToken cancellation)
    {
        var eventId = RequireText(request.EventId, "Olay kimliği", 1, 100);
        var type = request.Type;
        if (type is not ("tab_hidden" or "fullscreen_exit" or "connection_restored"))
        {
            throw Invalid("Geçerli bir olay türü gerekir.");
        }

        return store.WriteScopedAsync<string?>((state, now) =>
        {
            var session = FindOwnedSession(state, studentId, sessionId);
            var previous = session.Events.Find(item => item.Id == eventId);
            if (previous is not null && previous.Type != type)
            {
                throw Conflict("Olay kimliği başka bir olay için kullanıldı.");
            }
            if (previous is null && session.Status == "active" && session.Events.Count < 250)
            {
                session.Events.Add(new SecurityEvent(eventId, type, now));
                return session.ExamId;
            }
            return null;
        }, ExamStoreScope.ForStudentEvent(studentId, sessionId), cancellation);
    }

    public Task<string?> ReviewSessionAsync(
        string instructorId, string loginId, string sessionId, ReviewRequest request, CancellationToken cancellation)
    {
        var status = request.Status;
        if (status is not ("pending" or "reviewed"))
        {
            throw Invalid("Geçerli bir inceleme durumu gerekir.");
        }
        if (request.ExpectedStatus is not (null or "pending" or "reviewed") ||
            (request.ExpectedStatus is null or "pending") && request.ExpectedReviewedAt.HasValue)
        {
            throw Invalid("Geçerli bir önceki inceleme durumu gerekir.");
        }

        var outcome = request.Outcome;
        var reason = request.Reason?.Trim();
        var hasDecision = outcome is not null || reason is not null;
        if (hasDecision && (status != "reviewed" || outcome is not ("no_action" or "technical_issue" or "follow_up")))
        {
            throw Invalid("Geçerli bir inceleme sonucu seçin.");
        }
        if (hasDecision && (reason is not { Length: >= 3 and <= 1000 } ||
            reason.Any(character => char.IsControl(character) && character is not ('\r' or '\n' or '\t'))))
        {
            throw Invalid("Gerekçe 3–1000 karakter olmalıdır.");
        }

        return store.WriteScopedAsync<string?>((state, now) =>
        {
            var session = FindInstructorSession(state, instructorId, sessionId);
            if (session.ReviewStatus == status &&
                (!hasDecision || (session.ReviewOutcome == outcome && session.ReviewReason == reason)))
            {
                return null;
            }
            if (request.ExpectedStatus is { } expected &&
                (session.ReviewStatus != expected || session.ReviewedAt != request.ExpectedReviewedAt))
            {
                throw Conflict("İnceleme başka bir ekranda değişti. Güncel kararı açıp tekrar deneyin.");
            }
            session.ReviewStatus = status;
            session.ReviewOutcome = outcome;
            session.ReviewReason = reason;
            session.ReviewedAt = status == "reviewed" ? now : null;
            return session.ExamId;
        }, ExamStoreScope.ForInstructorSession(instructorId, sessionId, loginId), cancellation);
    }

    public async Task<string?> CancelSessionAsync(
        string instructorId, string loginId, string sessionId, CancellationToken cancellation)
    {
        var (changedExamId, alreadyEnded) = await store.WriteScopedAsync<(string?, bool)>((state, now) =>
        {
            var session = FindInstructorSession(state, instructorId, sessionId);
            if (session.Status == "cancelled") return (null, false);
            if (session.Status != "active") return (null, true);
            session.Status = "cancelled";
            session.CompletedAt = now;
            session.AnswerDraft = null;
            return (session.ExamId, false);
        }, ExamStoreScope.ForInstructorSession(instructorId, sessionId, loginId), cancellation);

        if (alreadyEnded) throw Conflict("Yalnızca devam eden sınav oturumu iptal edilebilir.");
        return changedExamId;
    }

    private static ExamSession FindInstructorSession(ExamState state, string instructorId, string sessionId)
    {
        RequireActiveUser(state, instructorId, ExamRoles.Instructor);
        return state.Sessions.Find(session => session.Id == sessionId && state.Exams.Any(exam =>
            exam.Id == session.ExamId && exam.InstructorId == instructorId))
            ?? throw NotFound("Sınav oturumu bulunamadı.");
    }

    public Task<StudentResultView[]> ListResultsAsync(
        string studentId, CancellationToken cancellation) => store.ReadScopedAsync(
            state => ListStudentResults(state, studentId), ExamStoreScope.ForStudentResults(studentId), cancellation);

    internal static StudentResultView[] ListStudentResults(ExamState state, string studentId)
    {
        RequireActiveUser(state, studentId, ExamRoles.Student);
        var exams = state.Exams.ToDictionary(exam => exam.Id);
        return state.Sessions.Where(session => session.StudentId == studentId && session.CountsTowardGrade)
            .OrderByDescending(session => session.CompletedAt)
            .Select(session =>
            {
                var exam = exams[session.ExamId];
                var result = VisibleResult(session, exam);
                return new StudentResultView(session.Id, exam.Id, exam.Title, exam.Mode,
                    result?.Score, result?.CorrectCount, exam.QuestionCount, session.CompletedAt!.Value, exam.ResultsPublishedAt,
                    result is null ? null : StudentTopicStatistics.Create(exam, session));
            }).ToArray();
    }

    public Task<ExamReportView> GetReportAsync(
        string instructorId, string loginId, string examId, CancellationToken cancellation) => store.ReadScopedAsync(state =>
    {
        var exam = FindOwnedExam(state, instructorId, examId);
        var sessions = state.Sessions.Where(session => session.ExamId == examId).ToArray();
        return ExamStatistics.Create(exam, sessions, state.Users);
    }, ExamStoreScope.ForInstructorReport(instructorId, examId, loginId), cancellation);

    public Task<ExamReportSummaryView> GetReportSummaryAsync(
        string instructorId, string examId, CancellationToken cancellation) => store.ReadScopedAsync(state =>
    {
        var exam = FindOwnedExam(state, instructorId, examId);
        var sessions = state.Sessions.Where(session => session.ExamId == examId).ToArray();
        return ExamStatistics.CreateSummary(exam, sessions);
    }, ExamStoreScope.ForInstructorReportSummary(instructorId, examId), cancellation);

    internal static ResultView CalculateResult(ExamSession session, ExamDefinition exam)
    {
        var correctCount = session.Answers.Count(answer => answer.Correct);
        return new ResultView(Math.Round(100d * correctCount / exam.QuestionCount, 2), correctCount, exam.QuestionCount);
    }

    internal static bool MatchesTopic(TopicQuota quota, Question question) =>
        quota.TopicId is { } id ? question.TopicId == id : question.Topic.Equals(quota.Topic, StringComparison.OrdinalIgnoreCase);

    internal static void SelectNextQuestion(ExamDefinition exam, ExamSession session, DateTimeOffset now)
    {
        if (session.SelectedQuestionIds.Count >= exam.QuestionCount)
        {
            return;
        }

        // Cycle through the remaining topic quotas, so an early finish still samples different topics.
        var topic = Enumerable.Range(0, exam.TopicQuotas.Max(quota => quota.Count))
            .SelectMany(round => exam.TopicQuotas.Where(quota => quota.Count > round))
            .ElementAt(session.SelectedQuestionIds.Count);
        var candidates = exam.QuestionPool.Where(question =>
            MatchesTopic(topic, question) && !session.SelectedQuestionIds.Contains(question.Id));
        var previous = exam.Mode == "adaptive" ? session.Answers.LastOrDefault() : null;
        var preferredLevel = TargetLevel(previous is null ? null :
            exam.QuestionPool.Single(question => question.Id == previous.QuestionId), previous?.Correct ?? false);
        var next = exam.Mode == "adaptive"
            ? candidates.OrderBy(question => Math.Abs(Level(question) - preferredLevel))
                .ThenBy(Level).ThenBy(question => question.Id, StringComparer.Ordinal).First()
            : candidates.OrderBy(question => question.Id, StringComparer.Ordinal).First();

        session.SelectedQuestionIds.Add(next.Id);
        session.QuestionOpenedAt = now;
    }

    internal static int TargetLevel(Question? previous, bool correct) =>
        previous is null ? 1 : Math.Clamp(Level(previous) + (correct ? 1 : -1), 0, 2);

    private static int Level(Question question) => question.Difficulty switch
    {
        "easy" => 0,
        "hard" => 2,
        _ => 1
    };

    private static Question? CurrentQuestion(ExamSession session, ExamDefinition exam) =>
        session.Status == "active" && session.Answers.Count < session.SelectedQuestionIds.Count
            ? exam.QuestionPool.Single(question => question.Id == session.SelectedQuestionIds[session.Answers.Count])
            : null;

    private static string RequireText(string? value, string field, int minimum, int maximum)
    {
        var trimmed = value?.Trim();
        if (trimmed is null || trimmed.Length < minimum || trimmed.Length > maximum)
        {
            throw Invalid($"{field} {minimum}–{maximum} karakter içermelidir.");
        }
        return trimmed;
    }

    private static void RequireActiveUser(ExamState state, string userId, string role)
    {
        if (!state.Users.Any(user => user.Id == userId && user.Role == role && !user.Disabled))
        {
            throw new ApiError(401, "Oturum artık geçerli değil.");
        }
    }

    private static ExamDefinition FindOwnedExam(ExamState state, string instructorId, string examId)
    {
        RequireActiveUser(state, instructorId, ExamRoles.Instructor);
        return state.Exams.Find(exam => exam.Id == examId && exam.InstructorId == instructorId)
            ?? throw NotFound("Sınav bulunamadı.");
    }

    private static ExamSession FindOwnedSession(ExamState state, string studentId, string sessionId)
    {
        RequireActiveUser(state, studentId, ExamRoles.Student);
        return state.Sessions.Find(session => session.Id == sessionId && session.StudentId == studentId)
            ?? throw NotFound("Sınav oturumu bulunamadı.");
    }

    private static ExamDefinition SessionExam(ExamState state, ExamSession session) =>
        state.Exams.Single(exam => exam.Id == session.ExamId);

    private sealed record ValidatedAccess(DateTimeOffset OpensAt, DateTimeOffset ClosesAt);

    private static ValidatedAccess ValidateAccess(DateTimeOffset? opens, DateTimeOffset? closes)
    {
        if (opens is null || closes is null)
        {
            throw Invalid("Sınavın açılış ve kapanış zamanı gerekir.");
        }

        // Normalize to the database's microsecond precision before comparing the two instants.
        var opensAt = PostgreSqlTimestamp(opens.Value);
        var closesAt = PostgreSqlTimestamp(closes.Value);
        if (opensAt >= closesAt)
        {
            throw Invalid("Kapanış, açılıştan sonra olmalıdır.");
        }
        return new ValidatedAccess(opensAt, closesAt);
    }

    private static DateTimeOffset PostgreSqlTimestamp(DateTimeOffset value) =>
        new(value.UtcTicks - value.UtcTicks % 10, TimeSpan.Zero);

    private static void ApplyAccess(ExamDefinition exam, ValidatedAccess access, HashSet<string> studentIds)
    {
        exam.OpensAt = access.OpensAt;
        exam.ClosesAt = access.ClosesAt;
        exam.Assignments.RemoveAll(assignment => !studentIds.Contains(assignment.StudentId));
        studentIds.ExceptWith(exam.Assignments.Select(assignment => assignment.StudentId));
        exam.Assignments.AddRange(studentIds.Select(studentId => new ExamAssignment(exam.Id, studentId)));
    }

    private static void RequirePublishable(ExamDefinition exam, DateTimeOffset now)
    {
        if (exam.OpensAt is null || exam.ClosesAt <= now || exam.ClosesAt is null || exam.Assignments.Count == 0)
        {
            throw Conflict("Yayımlamak için geçerli bir katılım aralığı ve en az bir atanmış öğrenci gerekir.");
        }
    }

    private static bool CanStart(ExamDefinition exam, string studentId) =>
        exam.Published && exam.Assignments.Any(assignment => assignment.StudentId == studentId);

    private static string Availability(ExamDefinition exam, DateTimeOffset now)
    {
        if (!exam.Published) return "draft";
        if (exam.OpensAt > now) return "upcoming";
        return exam.ClosesAt > now ? "open" : "closed";
    }

    private static ExamView StaffView(ExamState state, ExamDefinition exam, DateTimeOffset now) =>
        StaffView(exam, state.Users.ToDictionary(user => user.Id, user => user.Email),
            state.Sessions.Any(session => session.ExamId == exam.Id), now);

    private static ExamView StaffView(ExamDefinition exam, Dictionary<string, string> emails, bool hasAttempts, DateTimeOffset now) =>
        ToExamView(exam, exam.Assignments.Select(assignment => emails[assignment.StudentId]).Order(StringComparer.Ordinal).ToArray(),
            hasAttempts, Availability(exam, now));

    private static ExamView ToExamView(ExamDefinition exam, string[] studentEmails, bool hasAttempts, string availability) => new(
        exam.Id, exam.Title, exam.Mode, exam.DurationMinutes, exam.QuestionCount, exam.TopicQuotas, exam.Published,
        exam.OpensAt, exam.ClosesAt, exam.ResultsPublishedAt, studentEmails, hasAttempts, availability);

    private static ResultView? VisibleResult(ExamSession session, ExamDefinition exam) =>
        session.CountsTowardGrade && exam.ResultsPublishedAt.HasValue ? CalculateResult(session, exam) : null;

    private static SessionView ToSessionView(ExamSession session, ExamDefinition exam)
    {
        var question = CurrentQuestion(session, exam);
        return new SessionView(session.Id, exam.Id, exam.Title, exam.Mode, session.Status, session.Deadline,
            session.Answers.Count, exam.QuestionCount,
            question is null ? null : new CurrentQuestionView(
                question.Id, question.Prompt, question.Topic, question.Options),
            VisibleResult(session, exam), DraftForQuestion(session, question));
    }

    private static AnswerDraft? DraftForQuestion(ExamSession session, Question? question) =>
        session.AnswerDraft is { } draft && draft.QuestionId == question?.Id ? draft : null;

    private static string NewId() => Guid.NewGuid().ToString("N");
    private static ApiError Invalid(string message) => new(400, message);
    private static ApiError NotFound(string message) => new(404, message);
    private static ApiError Conflict(string message) => new(409, message);
}

internal sealed class ApiError(int statusCode, string message, TimeSpan? retryAfter = null) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
    public TimeSpan? RetryAfter { get; } = retryAfter;
}
