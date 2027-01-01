"use client";

import dynamic from "next/dynamic";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  BookOpen, CalendarClock, CircleDot, ClipboardList, Clock3, FilePenLine, Files,
  ListChecks, LockKeyhole, PencilLine, Plus, Search, Send, UsersRound, type LucideIcon,
} from "lucide-react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { api, errorMessage } from "./api";
import { Admin } from "./admin";
import { catalogTopics, type Course } from "./catalog";
import { Courses } from "./courses";
import { Groups, studentEmailAddresses, type StudentGroup } from "./groups";
import { useLiveExamReport } from "./live-exam";
import { Questions, type Question } from "./questions";
import { commonGuidance, QualitySummary, reviewPriority } from "./question-quality";
import { formatDate, searchText, useRequest, Panel, RequestFeedback, Table, MutationFeedback, type FormState } from "./staff-ui";
import { groupStudentEmails, maximumExamStudents, normalizeStudentEmails, StudentPicker } from "./student-picker";
import { ReportExport } from "./report-export";
import type { ReportStatistics } from "./report-pdf";
import type { RiskAttempt } from "./risk-attempts";

const GradeDistributionChart = dynamic(() => import("./grade-distribution-chart"), {
  ssr: false,
  loading: () => <div className="grade-distribution-chart" />,
});
const ExamAccessSheet = dynamic(() => import("./exam-access-sheet").then(({ ExamAccessSheet }) => ExamAccessSheet), { ssr: false });
const RiskAttempts = dynamic(() => import("./risk-attempts").then(({ RiskAttempts }) => RiskAttempts), {
  ssr: false,
  loading: () => <p className="empty-state" role="status">Oturumlar yükleniyor…</p>,
});

type StaffProps = {
  role: "admin" | "instructor";
  section: string;
  currentUserId: string;
};

const numberFormat = new Intl.NumberFormat("tr-TR", {
  maximumFractionDigits: 1,
});

function Stat({ label, value, icon: Icon }: { label: string; value: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="stat-card">
      {Icon && <Icon aria-hidden="true" />}
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

const modeLabels = { fixed: "Sabit", adaptive: "Adaptif" };
const availabilityLabels = { draft: "Taslak", upcoming: "Planlandı", open: "Katılıma açık", closed: "Kapandı" };
const liveReportStatus = {
  connecting: "Canlı güncellemeler bağlanıyor…",
  live: "Canlı güncellemeler açık",
  polling: "Canlı bağlantı kesildi. Rapor 15 saniyede bir yenilenir.",
};

type TopicQuota = { topic: string; count: number };

type Exam = {
  id: string;
  title: string;
  mode: keyof typeof modeLabels;
  durationMinutes: number;
  questionCount: number;
  topicQuotas: TopicQuota[];
  published: boolean;
  opensAt: string | null;
  closesAt: string | null;
  studentEmails: string[];
  hasAttempts: boolean;
  resultsPublishedAt: string | null;
  availability: keyof typeof availabilityLabels;
};

type ExamReport = ReportStatistics & { attempts?: RiskAttempt[] };

function showNumber(value: number | null) {
  return value === null ? "—" : numberFormat.format(value);
}

const scheduleInputFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

type GroupOptions = ReturnType<typeof useRequest<StudentGroup[]>>;

function scheduleInputValue(instant: string | null | undefined) {
  if (!instant) return "";
  const parts = Object.fromEntries(scheduleInputFormat.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function readAccess(fields: FormData, required: boolean, groups: StudentGroup[] = []) {
  const opensAt = String(fields.get("opensAt") ?? "");
  const closesAt = String(fields.get("closesAt") ?? "");
  const studentEmails = [...normalizeStudentEmails([
    ...fields.getAll("selectedStudentEmails").map(String),
    ...studentEmailAddresses(fields.get("studentEmails")),
  ])];
  const groupIds = fields.getAll("groupIds").map(String);
  const hasAssignments = studentEmails.length > 0 || groupIds.length > 0;
  if (!required && !opensAt && !closesAt && !hasAssignments) return {};
  if (!opensAt || !closesAt || !hasAssignments) {
    throw new Error("Açılış ve kapanış zamanlarını girin. En az bir öğrenci veya grup seçin.");
  }
  const assignedEmails = new Set([...studentEmails, ...groupStudentEmails(groups, groupIds)]);
  if (assignedEmails.size > maximumExamStudents) {
    throw new Error(`Bir sınava en fazla ${maximumExamStudents} öğrenci atayabilirsiniz.`);
  }
  if (groupIds.length > 100) throw new Error("Bir sınav için en fazla 100 öğrenci grubu seçebilirsiniz.");

  const opens = new Date(`${opensAt}:00+03:00`);
  const closes = new Date(`${closesAt}:00+03:00`);
  if (!Number.isFinite(opens.getTime()) || !Number.isFinite(closes.getTime()) || opens >= closes) {
    throw new Error("Kapanış zamanı açılış zamanından sonra olmalıdır.");
  }
  return { opensAt: opens.toISOString(), closesAt: closes.toISOString(), studentEmails, groupIds };
}

function ExamAccessFields({ exam, groups, required = false }: { exam?: Exam; groups: GroupOptions; required?: boolean }) {
  return (
    <div className="form-grid exam-access">
      <fieldset className="form-grid exam-calendar">
        <legend><CalendarClock size={17} aria-hidden="true" />Katılım ve takvim</legend>
        <p className="muted">Zamanları Türkiye saatiyle (UTC+03) girin.</p>
        <div className="exam-time-fields">
          <label className="field">
            <span>Açılış zamanı</span>
            <input name="opensAt" type="datetime-local" defaultValue={scheduleInputValue(exam?.opensAt)} required={required} />
          </label>
          <label className="field">
            <span>Kapanış zamanı</span>
            <input name="closesAt" type="datetime-local" defaultValue={scheduleInputValue(exam?.closesAt)} required={required} />
          </label>
        </div>
      </fieldset>
      <StudentPicker groups={groups} initialEmails={exam?.studentEmails} />
    </div>
  );
}

function ExamForm({ courses, questions, groups, onCreated }: {
  courses: Course[];
  questions: Question[];
  groups: GroupOptions;
  onCreated: () => void;
}) {
  const [quotas, setQuotas] = useState([{ id: 0, topicId: "" }]);
  const [accessVersion, setAccessVersion] = useState(0);
  const [mode, setMode] = useState<Exam["mode"]>("fixed");
  const [formState, setFormState] = useState<FormState>({});
  const questionCounts = new Map<string, number>();
  for (const { topicId, archived } of questions) {
    if (topicId && !archived) questionCounts.set(topicId, (questionCounts.get(topicId) ?? 0) + 1);
  }
  const topics = catalogTopics(courses).filter(({ id }) => questionCounts.has(id));

  async function createExam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);

    setFormState({ pending: true });
    try {
      const published = fields.has("published");
      await api<Exam>("/exams", {
        method: "POST",
        body: JSON.stringify({
          title: String(fields.get("title")).trim(),
          mode: fields.get("mode"),
          durationMinutes: Number(fields.get("durationMinutes")),
          topicQuotas: quotas.map(({ id, topicId }) => ({
            topicId,
            count: Number(fields.get(`quota-${id}`)),
          })),
          published,
          ...readAccess(fields, published, groups.data),
        }),
      });
      form.reset();
      setMode("fixed");
      setAccessVersion((version) => version + 1);
      setQuotas([{ id: 0, topicId: "" }]);
      onCreated();
      setFormState({ success: "Sınav oluşturuldu." });
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  if (!topics.length) return (
    <div className="empty-state exam-empty">
      <BookOpen aria-hidden="true" />
      <p>Bir sınav oluşturmak için soru bankasında en az bir etkin soru olmalı.</p>
    </div>
  );

  return (
    <form className="form-grid exam-builder" onSubmit={createExam}>
      <label className="field">
        <span>Sınav adı</span>
        <input name="title" minLength={3} maxLength={120} required />
      </label>
      <div className="exam-settings">
        <label className="field">
          <span>Sınav türü</span>
          <select name="mode" value={mode} onChange={event => setMode(event.target.value as Exam["mode"])} aria-describedby="exam-mode-hint">
            {Object.entries(modeLabels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Süre (dakika)</span>
          <input name="durationMinutes" type="number" min={1} max={180} defaultValue={15} required />
        </label>
      </div>
      <p className="muted" id="exam-mode-hint">
        {mode === "adaptive"
          ? "Önceki yanıta göre bir sonraki sorunun zorluğu değişir."
          : "Soruların sırası öğrencinin yanıtlarına göre değişmez."}
      </p>
      {quotas.map(({ id, topicId }, index) => {
        const availableQuestions = questionCounts.get(topicId);
        return (
          <fieldset key={id} className="form-grid exam-quota">
            <legend>Konu {index + 1}</legend>
            <label className="field">
              <span>Konu seçimi</span>
              <select
                required
                value={topicId}
                onChange={(event) => {
                  const nextTopic = event.currentTarget.value;
                  setQuotas((current) => current.map((quota) =>
                    quota.id === id ? { id, topicId: nextTopic } : quota,
                  ));
                }}
              >
                <option value="">Konu seçin</option>
                {topics
                  .filter((item) => !quotas.some((quota) => quota.id !== id && quota.topicId === item.id))
                  .map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Soru sayısı{availableQuestions ? ` / ${availableQuestions} mevcut` : ""}</span>
              <input
                key={topicId}
                name={`quota-${id}`}
                type="number"
                min={1}
                max={availableQuestions ? Math.min(availableQuestions, 30) : undefined}
                defaultValue={1}
                required
              />
            </label>
            {quotas.length > 1 && (
              <button
                className="button button-secondary"
                type="button"
                onClick={() => setQuotas((current) => current.filter((quota) => quota.id !== id))}
              >
                Bu konuyu kaldır
              </button>
            )}
          </fieldset>
        );
      })}
      {quotas.length < Math.min(topics.length, 12) && (
        <button
          className="button button-secondary"
          type="button"
          onClick={() => setQuotas((current) => [
            ...current,
            { id: Math.max(...current.map((quota) => quota.id)) + 1, topicId: "" },
          ])}
        >
          <Plus size={16} aria-hidden="true" />Konu ekle
        </button>
      )}
      <ExamAccessFields key={accessVersion} groups={groups} />
      <label className="exam-release">
        <input name="published" type="checkbox" /> Atanan öğrencilere yayımla
      </label>
      <MutationFeedback state={formState} />
      <Button type="submit" disabled={formState.pending}>
        <Plus size={17} aria-hidden="true" />{formState.pending ? "Kaydediliyor…" : "Sınav oluştur"}
      </Button>
    </form>
  );
}

function EditExamAccess({ exam, groups, onSaved, onCancel, restoreFocus }: {
  exam: Exam;
  groups: GroupOptions;
  onSaved: () => void;
  onCancel: () => void;
  restoreFocus: () => void;
}) {
  const [formState, setFormState] = useState<FormState>({});

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormState({ pending: true });
    try {
      await api<Exam>(`/exams/${encodeURIComponent(exam.id)}/access`, {
        method: "PATCH",
        body: JSON.stringify(readAccess(new FormData(event.currentTarget), true, groups.data)),
      });
      onSaved();
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  return (
    <ExamAccessSheet examTitle={exam.title} busy={Boolean(formState.pending)} onClose={onCancel} restoreFocus={restoreFocus}>
      <form className="exam-editor-form" onSubmit={save}>
        <div className="exam-editor-body form-grid">
          <ExamAccessFields exam={exam} groups={groups} required />
        </div>
        <div className="exam-editor-footer">
          <MutationFeedback state={formState} />
          <div className="button-row">
            <Button type="submit" disabled={formState.pending}>{formState.pending ? "Kaydediliyor…" : "Katılımı kaydet"}</Button>
            <Button variant="outline" onClick={onCancel} disabled={formState.pending}>Vazgeç</Button>
          </div>
        </div>
      </form>
    </ExamAccessSheet>
  );
}

function ExamDetails({ exam }: { exam: Exam }) {
  return (
    <div className="exam-facts">
      <span><Files size={15} aria-hidden="true" />{modeLabels[exam.mode]}</span>
      <span><ListChecks size={15} aria-hidden="true" />{exam.questionCount} soru</span>
      <span><Clock3 size={15} aria-hidden="true" />{exam.durationMinutes} dk</span>
    </div>
  );
}

function Exams() {
  const exams = useRequest<Exam[]>("/exams");
  const questions = useRequest<Question[]>("/questions");
  const courses = useRequest<Course[]>("/courses");
  const groups = useRequest<StudentGroup[]>("/groups");
  const [formState, setFormState] = useState<FormState>({});
  const [editingExam, setEditingExam] = useState<Exam | null>(null);
  const [query, setQuery] = useState("");
  const [availability, setAvailability] = useState<Exam["availability"] | "all">("all");
  const createHeading = useRef<HTMLHeadingElement>(null);
  const examsHeading = useRef<HTMLHeadingElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const search = searchText(query.trim());
  const shownExams = exams.data?.filter((exam) => (
    (availability === "all" || exam.availability === availability) && searchText(exam.title).includes(search)
  )) ?? [];

  function showAllExams() {
    setQuery("");
    setAvailability("all");
  }

  function closeEditor() {
    setEditingExam(null);
  }

  function restoreEditorFocus() {
    const trigger = editTrigger.current;
    if (trigger?.isConnected && !trigger.disabled) trigger.focus();
    else examsHeading.current?.focus();
  }

  async function togglePublication(exam: Exam) {
    setFormState({ pending: true });
    try {
      await api<Exam>(`/exams/${encodeURIComponent(exam.id)}/publication`, {
        method: "PATCH",
        body: JSON.stringify({ published: !exam.published }),
      });
      setEditingExam((current) => current?.id === exam.id ? null : current);
      exams.reload();
      setFormState({ success: exam.published ? "Sınav taslağa alındı." : "Sınav yayımlandı." });
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  return (
    <div className="form-grid exam-workspace">
      <header className="section-heading-row">
        <div className="page-heading"><h1>Sınav yönetimi</h1></div>
        <Button disabled={Boolean(editingExam)} onClick={() => {
          createHeading.current?.focus({ preventScroll: true });
          createHeading.current?.scrollIntoView({ block: "start" });
        }}>
          <Plus size={18} aria-hidden="true" /> Yeni sınav
        </Button>
      </header>
      {exams.data && (
        <div className="stat-grid exam-management-stats" role="group" aria-label="Sınav durumu özeti">
          <Stat icon={ClipboardList} label="Toplam sınav" value={exams.data.length} />
          <Stat icon={CircleDot} label="Katılıma açık" value={exams.data.filter((exam) => exam.availability === "open").length} />
          <Stat icon={CalendarClock} label="Planlandı" value={exams.data.filter((exam) => exam.availability === "upcoming").length} />
          <Stat icon={FilePenLine} label="Taslak" value={exams.data.filter((exam) => exam.availability === "draft").length} />
        </div>
      )}
      <div className="section-grid exam-management">
        <Panel title="Sınavlar" titleId="managed-exams" headingRef={examsHeading}>
          <MutationFeedback state={formState} />
          {exams.data ? (
            exams.data.length ? (
              <div className="form-grid">
                <div className="exam-filters">
                  <label className="field exam-search">
                    <span>Sınav ara</span>
                    <span>
                      <Search size={16} aria-hidden="true" />
                      <Input type="search" ref={searchField} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Sınav adı" />
                    </span>
                  </label>
                  <label className="field">
                    <span>Durum</span>
                    <select value={availability} onChange={(event) => setAvailability(event.target.value as typeof availability)}>
                      <option value="all">Tüm durumlar</option>
                      {Object.entries(availabilityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                </div>
                <div className="exam-results-summary">
                  <p className="muted exam-list-count" role="status">{shownExams.length} sınav</p>
                  {(query || availability !== "all") && (
                    <button type="button" onClick={() => {
                      showAllExams();
                      searchField.current?.focus();
                    }}>Filtreleri temizle</button>
                  )}
                </div>
                {shownExams.length === 0 ? (
                  <div className="empty-state exam-empty">
                    <Search aria-hidden="true" />
                    <p>Bu aramaya uyan sınav bulunamadı.</p>
                  </div>
                ) : (
                  <div className="exam-management-list">
                    {shownExams.map((exam) => (
                      <article className="managed-exam" key={exam.id} data-editing={editingExam?.id === exam.id}>
                        <header>
                          <h3>{exam.title}</h3>
                          <Badge variant={exam.availability === "open" ? "success" : exam.availability === "upcoming" ? "info" : "secondary"}>
                            {exam.availability === "open" && <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
                            {availabilityLabels[exam.availability]}
                          </Badge>
                        </header>
                        <ExamDetails exam={exam} />
                        {exam.opensAt && exam.closesAt && (
                          <dl className="exam-schedule">
                            <div><dt>Açılış</dt><dd><time dateTime={exam.opensAt}>{formatDate(exam.opensAt)}</time></dd></div>
                            <div><dt>Kapanış</dt><dd><time dateTime={exam.closesAt}>{formatDate(exam.closesAt)}</time></dd></div>
                          </dl>
                        )}
                        {exam.studentEmails.length > 0 ? (
                          <details>
                            <summary><UsersRound size={15} aria-hidden="true" />{exam.studentEmails.length} öğrenci atandı</summary>
                            <ul>{exam.studentEmails.map((email) => <li key={email}>{email}</li>)}</ul>
                          </details>
                        ) : <small className="muted">Öğrenci atanmadı</small>}
                        {exam.hasAttempts ? (
                          <small className="muted exam-access-lock"><LockKeyhole size={14} aria-hidden="true" />Oturum açıldığı için katılım değiştirilemez.</small>
                        ) : (
                          <div className="button-row">
                            {!exam.published && (
                              <Button variant="outline"
                                disabled={formState.pending || Boolean(editingExam)}
                                aria-label={`${exam.title}: Katılımı düzenle`} onClick={(event) => {
                                  editTrigger.current = event.currentTarget;
                                  setEditingExam(exam);
                                }}>
                                <PencilLine size={15} aria-hidden="true" />Katılımı düzenle
                              </Button>
                            )}
                            <Button variant="outline"
                              disabled={formState.pending || editingExam?.id === exam.id}
                              aria-label={`${exam.title} sınavını ${exam.published ? "taslağa al" : "yayımla"}`}
                              onClick={() => void togglePublication(exam)}>
                              {exam.published ? <FilePenLine size={15} aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                              {exam.published ? "Taslağa al" : "Yayımla"}
                            </Button>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="empty-state exam-empty">
                <ClipboardList aria-hidden="true" />
                <p>Henüz bir sınav oluşturulmadı.</p>
              </div>
            )
          ) : <RequestFeedback {...exams} />}
        </Panel>
        {editingExam && (
          <EditExamAccess
            key={editingExam.id}
            exam={editingExam}
            groups={groups}
            onCancel={closeEditor}
            restoreFocus={restoreEditorFocus}
            onSaved={() => {
              closeEditor();
              setFormState({ success: "Katılım bilgileri kaydedildi." });
              exams.reload();
            }}
          />
        )}
        <Panel title="Yeni sınav" titleId="new-exam" headingRef={createHeading}
          description="Katılım bilgilerini daha sonra girmek için sınavı taslak olarak oluşturun.">
          {questions.data && courses.data
            ? <ExamForm courses={courses.data} questions={questions.data} groups={groups} onCreated={() => {
              showAllExams();
              exams.reload();
            }} />
            : <RequestFeedback {...(questions.data ? courses : questions)} />}
        </Panel>
      </div>
    </div>
  );
}

type ReportQuestion = ReportStatistics["questions"][number];

const questionNumberFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 3 });
const questionColumns: { label: string; value: (question: ReportQuestion) => string | number }[] = [
  { label: "Yanıt sayısı", value: question => question.answeredCount },
  { label: "Doğru yanıt", value: question => question.correctRate === null ? "—" : `%${questionNumberFormat.format(question.correctRate * 100)}` },
  { label: "Ort. süre", value: question => question.averageSeconds === null ? "—" : `${showNumber(question.averageSeconds)} sn` },
];
const fixedQuestionColumns = [
  ...questionColumns,
  { label: "Ayırt edicilik", value: (question: ReportQuestion) => question.discrimination === null ? "—" : questionNumberFormat.format(question.discrimination) },
  { label: "Örneklem", value: (question: ReportQuestion) => question.discriminationSampleSize ?? "—" },
];

function QuestionStatistics({ questions, fixed }: { questions: ReportQuestion[]; fixed: boolean }) {
  const columns = fixed ? fixedQuestionColumns : questionColumns;
  const [prioritized, setPrioritized] = useState(true);
  const ordered = prioritized ? [...questions].sort((a, b) => reviewPriority(a) - reviewPriority(b)) : questions;
  const shared = commonGuidance(questions);
  return (
    <div className="report-questions">
      <QualitySummary questions={questions} fixed={fixed} prioritized={prioritized} onChange={setPrioritized} />
      <table className="data-table report-question-table" data-fixed={fixed} role="table" aria-labelledby="report-question-title">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Soru</th>
            {columns.map(({ label }, index) => (
              <th role="columnheader" scope="col" id={`report-stat-${index}`} key={label}>{label}</th>
            ))}
            <th role="columnheader" scope="col" id="report-quality">Değerlendirme</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {ordered.map(question => {
            const rowId = `report-question-${question.id}`;
            return (
              <tr role="row" key={question.id}>
                <th role="rowheader" scope="row" id={rowId}>{question.prompt}</th>
                {columns.map(({ label, value }, index) => (
                  <td role="cell" headers={`${rowId} report-stat-${index}`} key={label}>
                    <span aria-hidden="true" className="report-question-label">{label}</span>
                    {value(question)}
                  </td>
                ))}
                <td role="cell" className="quality-cell" headers={`${rowId} report-quality`}>
                  <span aria-hidden="true" className="report-question-label">Değerlendirme</span>
                  <span className="status-pill" data-quality={question.quality.code}>{question.quality.label}</span>
                  {!shared && <p>{question.quality.guidance}</p>}
                  {question.quality.difficultyNote && <p className="quality-difficulty">{question.quality.difficultyNote}</p>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ReportSummary({ report, fixed }: { report: ExamReport; fixed: boolean }) {
  return (
    <>
      <div className="stat-grid report-metrics">
        <Stat label="Atanan öğrenci" value={report.assignedCount} />
        <Stat label="Katılım oranı" value={report.participationRate === null ? "—" : "%" + showNumber(100 * report.participationRate)} />
        <Stat label="Katılmayan öğrenci" value={report.absentCount ?? "—"} />
        <Stat label="Başlatılan oturum" value={report.attemptCount} />
        <Stat label="Tamamlanan oturum" value={report.completedCount} />
        <Stat label="Ortalama puan" value={showNumber(report.mean)} />
        <Stat label="Medyan puan" value={showNumber(report.median)} />
        <Stat label="Standart sapma" value={showNumber(report.stdDev)} />
      </div>
      <Panel title="Puan dağılımı" titleId="report-distribution-title">
        {report.completedCount ? (
          <div className="report-distribution">
            <GradeDistributionChart distribution={report.distribution} />
            <Table headings={["Puan aralığı", "Öğrenci"]}>
              {report.distribution.map(({ label, count }) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{count}</td>
                </tr>
              ))}
            </Table>
          </div>
        ) : <p className="empty-state">Puan dağılımı ilk tamamlanan oturumla birlikte görünür.</p>}
      </Panel>
      <Panel title="Soru istatistikleri" titleId="report-question-title">
        {report.questions.length ? (
          <QuestionStatistics questions={report.questions} fixed={fixed} />
        ) : <p className="empty-state">Soru istatistikleri yanıtlar kaydedildikçe görünür.</p>}
      </Panel>
    </>
  );
}

function ReportView({ exam, risk }: { exam: Exam; risk: boolean }) {
  const report = useLiveExamReport<ExamReport>(exam.id, risk ? "full" : "summary");
  const [publishedNow, setPublishedNow] = useState<string | null>(null);
  const [formState, setFormState] = useState<FormState>({});
  const resultsPublishedAt = publishedNow ?? report.data?.resultsPublishedAt ?? exam.resultsPublishedAt;
  const liveStatus = (
    <div className="report-live-status">
      <p role="status" className={`status-pill${report.status === "live" ? " status-open" : ""}`}>{liveReportStatus[report.status]}</p>
      {report.data && report.error && <RequestFeedback error={report.error} reload={report.reload} />}
    </div>
  );

  async function publishResults() {
    setFormState({ pending: true });
    try {
      const updated = await api<Exam>(`/exams/${encodeURIComponent(exam.id)}/results-publication`, { method: "PATCH" });
      setPublishedNow(updated.resultsPublishedAt);
      setFormState({ success: "Sonuçlar öğrencilere yayımlandı." });
      report.reload();
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  if (risk) {
    return (
      <>
        {liveStatus}
        <Panel
          title="Oturum olayları"
          description="Öğrencileri oturum durumuna göre filtreleyin. Devam eden bir oturumu buradan iptal edebilirsiniz. Risk puanı sınav notunu etkilemez."
        >
          {report.data?.attempts
            ? <RiskAttempts attempts={report.data.attempts} reload={report.reload} />
            : <RequestFeedback {...report} />}
        </Panel>
      </>
    );
  }

  if (!report.data) return <>{liveStatus}<Panel title="Sınav istatistikleri"><RequestFeedback {...report} /></Panel></>;

  return (
    <>
      <div className="report-toolbar">
        {liveStatus}
        <ReportExport examId={exam.id} title={exam.title} fixed={exam.mode === "fixed"} />
      </div>
      <div className="report-publication">
        <Panel title="Sonuç yayını">
          {resultsPublishedAt ? (
            <p className="muted">Yayın tarihi <time dateTime={resultsPublishedAt}>{formatDate(resultsPublishedAt)}</time></p>
          ) : (
            <div className="publication-action">
              <p className="muted">Sonuçları yayımlamak için katılım penceresi kapanmalı ve açılan tüm oturumlar sona ermeli. İptal edilen oturumlar puanlanmaz.</p>
              <button className="button button-primary" type="button" disabled={formState.pending} onClick={() => void publishResults()}>
                <Send size={16} aria-hidden="true" />{formState.pending ? "Yayımlanıyor…" : "Sonuçları yayımla"}
              </button>
            </div>
          )}
          <MutationFeedback state={formState} />
        </Panel>
      </div>
      <div className="form-grid report-print-content">
        <h1 className="report-print-title">{exam.title} · Sınav raporu</h1>
        {exam.mode === "adaptive" && (
          <p className="inline-alert" role="note">
            Adaptif sınavda öğrenciler farklı sorular görebilir. Puanları yorumlarken soru dağılımını dikkate alın.
          </p>
        )}
        <ReportSummary report={report.data} fixed={exam.mode === "fixed"} />
      </div>
    </>
  );
}

function Reports({ risk }: { risk: boolean }) {
  const exams = useRequest<Exam[]>("/exams");
  const [selectedExamId, setSelectedExamId] = useState("");
  const selectedExam = exams.data?.find(({ id }) => id === selectedExamId) ?? exams.data?.[0];

  return (
    <div className="form-grid report-workspace">
      <header className="report-selector">
        <h1>{risk ? "Oturum inceleme" : "Sınav raporları"}</h1>
        <div className="content-panel">
          {exams.data ? (
            selectedExam ? (
              <>
                <label className="field">
                  <span>Sınav</span>
                  <select value={selectedExam.id} onChange={(event) => setSelectedExamId(event.currentTarget.value)}>
                    {exams.data.map((exam) => (
                      <option key={exam.id} value={exam.id}>{exam.title}</option>
                    ))}
                  </select>
                </label>
                <ExamDetails exam={selectedExam} />
              </>
            ) : <p className="empty-state">Raporları görüntülemek için bir sınav oluşturun.</p>
          ) : <RequestFeedback {...exams} />}
        </div>
      </header>
      {selectedExam && <ReportView key={`${selectedExam.id}/${risk ? "risk" : "summary"}`} exam={selectedExam} risk={risk} />}
    </div>
  );
}

export function Staff({ role, section, currentUserId }: StaffProps) {
  if (role === "admin") return <Admin section={section} currentUserId={currentUserId} />;
  if (section === "exams") return <Exams />;
  if (section === "courses") return <Courses />;
  if (section === "groups") return <Groups />;
  if (section === "reports" || section === "risk") {
    return <Reports risk={section === "risk"} />;
  }
  return <Questions currentUserId={currentUserId} />;
}
