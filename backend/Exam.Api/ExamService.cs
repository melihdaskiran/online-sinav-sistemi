using Microsoft.AspNetCore.Identity;

namespace Exam.Api;

internal sealed class ExamService(ExamStore store)
{
    private readonly PasswordHasher<ExamUser> passwordHasher = new();

    public UserView? Login(LoginRequest request)
    {
        var email = request.Email?.Trim();
        var password = request.Password;
        if (string.IsNullOrEmpty(email) || email.Length > 254 || string.IsNullOrEmpty(password) || password.Length > 256)
        {
            return null;
        }

        return store.Read(state =>
        {
            var user = state.Users.Find(user => user.Email.Equals(email, StringComparison.OrdinalIgnoreCase));
            if (user is null ||
                passwordHasher.VerifyHashedPassword(user, user.PasswordHash, password) == PasswordVerificationResult.Failed)
            {
                return null;
            }
            return ToUserView(user);
        });
    }

    public UserView CurrentUser(string userId) => store.Read(state =>
        ToUserView(state.Users.Find(user => user.Id == userId) ?? throw new ApiError(401, "Oturum bulunamadı.")));

    public UserView[] ListUsers() => store.Read(state => state.Users.Select(ToUserView).ToArray());

    public QuestionView[] ListQuestions(string instructorId) => store.Read(state => state.Questions
        .Where(question => question.InstructorId == instructorId)
        .Select(ToQuestionView)
        .ToArray());

    public QuestionView CreateQuestion(string instructorId, CreateQuestionRequest request)
    {
        var prompt = RequireText(request.Prompt, "Soru metni", 3, 500);
        var topic = RequireText(request.Topic, "Konu", 1, 80);
        var difficulty = request.Difficulty;
        if (difficulty is not ("easy" or "medium" or "hard"))
        {
            throw Invalid("Geçerli bir zorluk düzeyi seçin.");
        }
        if (request.Options is not { Length: >= 2 and <= 6 } choices ||
            request.CorrectIndex is not int correctIndex || correctIndex < 0 || correctIndex >= choices.Length)
        {
            throw Invalid("2–6 seçenek ve geçerli bir doğru cevap gerekir.");
        }
        var options = choices.Select(choice => RequireText(choice, "Seçenek", 1, 200)).ToArray();
        if (options.Distinct(StringComparer.OrdinalIgnoreCase).Count() != options.Length)
        {
            throw Invalid("Cevap seçenekleri farklı olmalıdır.");
        }

        return store.Write((state, _) =>
        {
            var matchingTopic = state.Questions.Find(question => question.InstructorId == instructorId
                && SameTopic(question.Topic, topic))?.Topic ?? topic;
            var question = new Question(NewId(), instructorId, prompt, matchingTopic, difficulty, options, correctIndex);
            state.Questions.Add(question);
            return ToQuestionView(question);
        });
    }

    public ExamView[] ListExams(string userId, string role) => store.Read(state => state.Exams
        .Where(exam => role switch
        {
            ExamRoles.Admin => true,
            ExamRoles.Instructor => exam.InstructorId == userId,
            ExamRoles.Student => exam.Published,
            _ => false
        })
        .Select(ToExamView)
        .ToArray());

    public ExamView CreateExam(string instructorId, CreateExamRequest request)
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
            return new TopicQuota(RequireText(quota.Topic, "Konu", 1, 80), quota.Count);
        }).ToArray();
        if (validatedQuotas.Select(quota => quota.Topic).Distinct(StringComparer.OrdinalIgnoreCase).Count() != quotas.Length
            || validatedQuotas.Sum(quota => quota.Count) > 60)
        {
            throw Invalid("Konuları birer kez ekleyin ve en fazla 60 soru seçin.");
        }

        return store.Write((state, _) =>
        {
            var questionPool = state.Questions.Where(question => question.InstructorId == instructorId
                && validatedQuotas.Any(quota => SameTopic(question.Topic, quota.Topic))).ToArray();
            foreach (var quota in validatedQuotas)
            {
                if (questionPool.Count(question => SameTopic(question.Topic, quota.Topic)) < quota.Count)
                {
                    throw Invalid($"“{quota.Topic}” konusunda yeterli soru yok.");
                }
            }
            var exam = new ExamDefinition(NewId(), instructorId, title, mode, request.DurationMinutes.Value,
                validatedQuotas, questionPool) { Published = request.Published };
            state.Exams.Add(exam);
            return ToExamView(exam);
        });
    }

    public ExamView SetPublication(string instructorId, string examId, PublicationRequest request)
    {
        if (request.Published is not bool published)
        {
            throw Invalid("Yayın durumu belirtilmelidir.");
        }
        return store.Write((state, _) =>
        {
            var exam = FindOwnedExam(state, instructorId, examId);
            exam.Published = published;
            return ToExamView(exam);
        });
    }

    public SessionView StartSession(string studentId, string examId) => store.Write((state, now) =>
    {
        var exam = state.Exams.Find(exam => exam.Id == examId) ?? throw NotFound("Sınav bulunamadı.");
        var existing = state.Sessions.Find(session => session.ExamId == examId && session.StudentId == studentId);
        if (existing is not null)
        {
            return ToSessionView(existing, exam);
        }
        if (!exam.Published)
        {
            throw NotFound("Sınav bulunamadı.");
        }

        var session = new ExamSession
        {
            Id = NewId(),
            ExamId = examId,
            StudentId = studentId,
            Deadline = now.AddMinutes(exam.DurationMinutes)
        };
        SelectNextQuestion(exam, session, now);
        state.Sessions.Add(session);
        return ToSessionView(session, exam);
    });

    public SessionView GetSession(string studentId, string sessionId) => store.Read(state =>
    {
        var session = FindOwnedSession(state, studentId, sessionId);
        return ToSessionView(session, SessionExam(state, session));
    });

    public SessionView SaveAnswer(string studentId, string sessionId, SaveAnswerRequest request)
    {
        var requestId = RequireText(request.RequestId, "İstek kimliği", 1, 100);
        var questionId = RequireText(request.QuestionId, "Soru kimliği", 1, 100);
        if (request.OptionIndex is not int optionIndex || optionIndex < 0)
        {
            throw Invalid("Geçerli bir cevap seçeneği gerekir.");
        }

        return store.Write((state, now) =>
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
                return ToSessionView(session, exam);
            }
            if (session.Status != "active")
            {
                return ToSessionView(session, exam);
            }
            if (CurrentQuestion(session, exam) is not { } question || question.Id != questionId)
            {
                throw Conflict("Yalnızca ekrandaki güncel soru cevaplanabilir.");
            }
            if (optionIndex >= question.Options.Length)
            {
                throw Invalid("Geçerli bir cevap seçeneği gerekir.");
            }

            session.Answers.Add(new StudentAnswer(questionId, optionIndex, requestId,
                optionIndex == question.CorrectIndex, Math.Max(0, (now - session.QuestionOpenedAt).TotalSeconds)));
            SelectNextQuestion(exam, session, now);
            return ToSessionView(session, exam);
        });
    }

    public SessionView SubmitSession(string studentId, string sessionId) => store.Write((state, now) =>
    {
        var session = FindOwnedSession(state, studentId, sessionId);
        if (session.Status == "active")
        {
            session.Status = "submitted";
            session.CompletedAt = now;
        }
        return ToSessionView(session, SessionExam(state, session));
    });

    public void RecordEvent(string studentId, string sessionId, RecordEventRequest request)
    {
        var eventId = RequireText(request.EventId, "Olay kimliği", 1, 100);
        var type = request.Type;
        if (type is not ("tab_hidden" or "fullscreen_exit" or "connection_restored"))
        {
            throw Invalid("Geçerli bir olay türü gerekir.");
        }

        store.Write((state, now) =>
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
            }
            return true;
        });
    }

    public void ReviewSession(string instructorId, string sessionId, ReviewRequest request)
    {
        var status = request.Status;
        if (status is not ("pending" or "reviewed"))
        {
            throw Invalid("Geçerli bir inceleme durumu gerekir.");
        }

        store.Write((state, _) =>
        {
            var session = state.Sessions.Find(session => session.Id == sessionId)
                ?? throw NotFound("Sınav oturumu bulunamadı.");
            FindOwnedExam(state, instructorId, session.ExamId);
            session.ReviewStatus = status;
            return true;
        });
    }

    public StudentResultView[] ListResults(string studentId) => store.Read(state => state.Sessions
        .Where(session => session.StudentId == studentId && session.CompletedAt.HasValue)
        .OrderByDescending(session => session.CompletedAt)
        .Select(session =>
        {
            var exam = SessionExam(state, session);
            var result = CalculateResult(session, exam);
            return new StudentResultView(session.Id, exam.Id, exam.Title, exam.Mode,
                result.Score, result.CorrectCount, result.QuestionCount, session.CompletedAt!.Value);
        }).ToArray());

    public ExamReportView GetReport(string instructorId, string examId) => store.Read(state =>
    {
        var exam = FindOwnedExam(state, instructorId, examId);
        var sessions = state.Sessions.Where(session => session.ExamId == examId).ToArray();
        return ExamStatistics.Create(exam, sessions, state.Users);
    });

    internal static ResultView CalculateResult(ExamSession session, ExamDefinition exam)
    {
        var correctCount = session.Answers.Count(answer => answer.Correct);
        return new ResultView(Math.Round(100d * correctCount / exam.QuestionCount, 2), correctCount, exam.QuestionCount);
    }

    private static void SelectNextQuestion(ExamDefinition exam, ExamSession session, DateTimeOffset now)
    {
        if (session.SelectedQuestionIds.Count >= exam.QuestionCount)
        {
            return;
        }

        // Cycle through the remaining topic quotas, so an early finish still samples different topics.
        var topic = Enumerable.Range(0, exam.TopicQuotas.Max(quota => quota.Count))
            .SelectMany(round => exam.TopicQuotas.Where(quota => quota.Count > round))
            .ElementAt(session.SelectedQuestionIds.Count).Topic;
        var candidates = exam.QuestionPool.Where(question =>
            SameTopic(question.Topic, topic) && !session.SelectedQuestionIds.Contains(question.Id));
        var preferredLevel = 1;
        if (exam.Mode == "adaptive" && session.Answers.LastOrDefault() is { } lastAnswer)
        {
            var previousLevel = Level(exam.QuestionPool.Single(question => question.Id == lastAnswer.QuestionId));
            preferredLevel = Math.Clamp(previousLevel + (lastAnswer.Correct ? 1 : -1), 0, 2);
        }
        var next = exam.Mode == "adaptive"
            ? candidates.OrderBy(question => Math.Abs(Level(question) - preferredLevel))
                .ThenBy(Level).ThenBy(question => question.Id, StringComparer.Ordinal).First()
            : candidates.OrderBy(question => question.Id, StringComparer.Ordinal).First();

        session.SelectedQuestionIds.Add(next.Id);
        session.QuestionOpenedAt = now;
    }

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

    private static ExamDefinition FindOwnedExam(ExamState state, string instructorId, string examId) =>
        state.Exams.Find(exam => exam.Id == examId && exam.InstructorId == instructorId)
        ?? throw NotFound("Sınav bulunamadı.");

    private static ExamSession FindOwnedSession(ExamState state, string studentId, string sessionId) =>
        state.Sessions.Find(session => session.Id == sessionId && session.StudentId == studentId)
        ?? throw NotFound("Sınav oturumu bulunamadı.");

    private static ExamDefinition SessionExam(ExamState state, ExamSession session) =>
        state.Exams.Single(exam => exam.Id == session.ExamId);

    private static UserView ToUserView(ExamUser user) => new(user.Id, user.Email, user.Name, user.Role);

    private static QuestionView ToQuestionView(Question question) => new(
        question.Id, question.Prompt, question.Topic, question.Difficulty, question.Options, question.CorrectIndex);

    private static ExamView ToExamView(ExamDefinition exam) => new(
        exam.Id, exam.Title, exam.Mode, exam.DurationMinutes, exam.QuestionCount, exam.TopicQuotas, exam.Published);

    private static SessionView ToSessionView(ExamSession session, ExamDefinition exam)
    {
        var question = CurrentQuestion(session, exam);
        return new SessionView(session.Id, exam.Id, exam.Title, exam.Mode, session.Status, session.Deadline,
            session.Answers.Count, exam.QuestionCount,
            question is null ? null : new CurrentQuestionView(
                question.Id, question.Prompt, question.Topic, question.Difficulty, question.Options),
            session.CompletedAt.HasValue ? CalculateResult(session, exam) : null);
    }

    private static string NewId() => Guid.NewGuid().ToString("N");
    private static bool SameTopic(string left, string right) => left.Equals(right, StringComparison.OrdinalIgnoreCase);
    private static ApiError Invalid(string message) => new(400, message);
    private static ApiError NotFound(string message) => new(404, message);
    private static ApiError Conflict(string message) => new(409, message);
}

internal sealed class ApiError(int statusCode, string message) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}
