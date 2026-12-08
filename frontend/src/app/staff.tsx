"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, errorMessage } from "./api";

type StaffProps = {
  role: "admin" | "instructor";
  section: string;
};

type RequestState<T> = { data?: T; error?: string };

const dateFormat = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Istanbul",
});

const numberFormat = new Intl.NumberFormat("tr-TR", {
  maximumFractionDigits: 1,
});

function formatDate(value: string) {
  return dateFormat.format(new Date(value));
}

function useRequest<T>(path: string) {
  const [state, setState] = useState<RequestState<T>>({});
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [path, revision]);

  return {
    ...state,
    reload() {
      setState({});
      setRevision((current) => current + 1);
    },
  };
}

function Panel({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="content-panel">
      <header className="panel-title">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      {children}
    </section>
  );
}

function RequestFeedback({
  error,
  reload,
}: {
  error?: string;
  reload: () => void;
}) {
  if (!error) return <p className="empty-state" role="status">Yükleniyor…</p>;
  return (
    <div className="inline-alert" role="alert">
      <p>{error}</p>
      <button type="button" className="button button-secondary" onClick={reload}>
        Tekrar dene
      </button>
    </div>
  );
}

function Table({ headings, children }: { headings: string[]; children: ReactNode }) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>{headings.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="stat-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

type FormState = { pending?: boolean; success?: string; error?: string };

function MutationFeedback({ state }: { state: FormState }) {
  if (state.error) {
    return <p className="inline-alert" role="alert">{state.error}</p>;
  }

  if (state.success) {
    return <p className="inline-alert" role="status">{state.success}</p>;
  }

  return null;
}

const difficultyLabels = { easy: "Kolay", medium: "Orta", hard: "Zor" };
const modeLabels = { fixed: "Sabit", adaptive: "Adaptif" };
const roleLabels = { admin: "Yönetici", instructor: "Eğitmen", student: "Öğrenci" };
const statusLabels = { active: "Sürüyor", submitted: "Teslim edildi", expired: "Süre doldu" };
const availabilityLabels = { draft: "Taslak", upcoming: "Planlandı", open: "Katılıma açık", closed: "Kapandı" };
const eventLabels: Record<string, string> = {
  tab_hidden: "Sekme görünürlüğü kayboldu",
  fullscreen_exit: "Tam ekrandan çıkıldı",
  connection_restored: "Bağlantı yeniden kuruldu",
};
const optionLetters = ["A", "B", "C", "D", "E", "F"];

type User = { id: string; email: string; name: string; role: keyof typeof roleLabels };

type Question = {
  id: string;
  prompt: string;
  topic: string;
  difficulty: keyof typeof difficultyLabels;
  options: string[];
  correctIndex: number;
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

type ExamReport = {
  attemptCount: number;
  completedCount: number;
  mean: number | null;
  median: number | null;
  stdDev: number | null;
  distribution: { label: string; count: number }[];
  questions: {
    id: string;
    prompt: string;
    answeredCount: number;
    correctRate: number | null;
    averageSeconds: number | null;
  }[];
  attempts: Attempt[];
};

type Attempt = {
  id: string;
  studentName: string;
  status: keyof typeof statusLabels;
  score: number | null;
  riskScore: number;
  reviewStatus: "pending" | "reviewed";
  events: { id: string; type: string; at: string }[];
};

function showNumber(value: number | null) {
  return value === null ? "—" : numberFormat.format(value);
}

function Users() {
  const users = useRequest<User[]>("/users");
  const [formState, setFormState] = useState<FormState>({});

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const passwordInput = form.elements.namedItem("password") as HTMLInputElement;
    setFormState({ pending: true });
    try {
      await api<User>("/users", {
        method: "POST",
        body: JSON.stringify({
          email: fields.get("email"),
          name: fields.get("name"),
          role: fields.get("role"),
          password: fields.get("password"),
        }),
      });
      form.reset();
      users.reload();
      setFormState({ success: "Kullanıcı oluşturuldu." });
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    } finally {
      passwordInput.value = "";
    }
  }

  return (
    <div className="section-grid">
      <Panel title="Kullanıcı oluştur">
        <form className="form-grid" onSubmit={createUser}>
          <label className="field"><span>Ad soyad</span><input name="name" required minLength={2} maxLength={120} /></label>
          <label className="field"><span>E-posta</span><input name="email" type="email" required maxLength={254} autoComplete="off" /></label>
          <label className="field">
            <span>Rol</span>
            <select name="role" defaultValue="student">
              <option value="student">Öğrenci</option>
              <option value="instructor">Eğitmen</option>
              <option value="admin">Yönetici</option>
            </select>
          </label>
          <label className="field"><span>İlk parola</span><input name="password" type="password" autoComplete="new-password" required minLength={14} maxLength={256} /></label>
          <MutationFeedback state={formState} />
          <button className="button button-primary" type="submit" disabled={formState.pending}>Kullanıcıyı oluştur</button>
        </form>
      </Panel>
      <Panel title="Kullanıcılar">
        {users.data ? (
          <Table headings={["Ad", "E-posta", "Rol"]}>
            {users.data.map((user) => (
              <tr key={user.id}>
                <th scope="row">{user.name}</th>
                <td>{user.email}</td>
                <td><span className="status-pill">{roleLabels[user.role]}</span></td>
              </tr>
            ))}
          </Table>
        ) : <RequestFeedback {...users} />}
      </Panel>
    </div>
  );
}

function Questions() {
  const questions = useRequest<Question[]>("/questions");
  const [formState, setFormState] = useState<FormState>({});
  const [optionCount, setOptionCount] = useState(4);
  const [correctIndex, setCorrectIndex] = useState(0);

  async function createQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);

    setFormState({ pending: true });
    try {
      await api<Question>("/questions", {
        method: "POST",
        body: JSON.stringify({
          prompt: String(fields.get("prompt")).trim(),
          topic: String(fields.get("topic")).trim(),
          difficulty: fields.get("difficulty"),
          options: fields.getAll("options").map((option) => String(option).trim()),
          correctIndex,
        }),
      });
      form.reset();
      setOptionCount(4);
      setCorrectIndex(0);
      questions.reload();
      setFormState({ success: "Soru havuza eklendi." });
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  return (
    <div className="section-grid">
      <Panel title="Yeni soru" description="İki ila altı seçenek girin ve doğru cevabı işaretleyin.">
        <form className="form-grid" onSubmit={createQuestion}>
          <label className="field">
            <span>Soru metni</span>
            <textarea rows={3} name="prompt" minLength={3} maxLength={500} required />
          </label>
          <label className="field">
            <span>Konu</span>
            <input name="topic" list="question-topics" maxLength={80} required />
            <datalist id="question-topics">
              {[...new Set(questions.data?.map((question) => question.topic))].map((topic) => (
                <option key={topic} value={topic} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>Zorluk</span>
            <select name="difficulty" defaultValue="medium">
              {Object.entries(difficultyLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Seçenek sayısı</span>
            <select value={optionCount} onChange={(event) => {
              const count = Number(event.currentTarget.value);
              setOptionCount(count);
              if (correctIndex >= count) setCorrectIndex(0);
            }}>
              {[2, 3, 4, 5, 6].map((count) => <option key={count}>{count}</option>)}
            </select>
          </label>
          {optionLetters.slice(0, optionCount).map((letter) => (
            <label key={letter} className="field">
              <span>{letter} seçeneği</span>
              <input name="options" maxLength={200} required />
            </label>
          ))}
          <label className="field">
            <span>Doğru seçenek</span>
            <select value={correctIndex} onChange={(event) => setCorrectIndex(Number(event.currentTarget.value))}>
              {optionLetters.slice(0, optionCount).map((letter, index) => (
                <option key={letter} value={index}>{letter}</option>
              ))}
            </select>
          </label>
          <MutationFeedback state={formState} />
          <button className="button button-primary" type="submit" disabled={formState.pending}>
            {formState.pending ? "Kaydediliyor…" : "Soruyu ekle"}
          </button>
        </form>
      </Panel>
      <Panel title="Soru bankası" description={questions.data ? `${questions.data.length} soru` : undefined}>
        {questions.data ? (
          questions.data.length ? (
            <Table headings={["Soru", "Konu", "Zorluk"]}>
              {questions.data.map((question) => (
                <tr key={question.id}>
                  <th scope="row">
                    <details>
                      <summary>{question.prompt}</summary>
                      <ol type="A">
                        {question.options.map((option, index) => (
                          <li key={index}>
                            {option}{index === question.correctIndex ? " (doğru)" : ""}
                          </li>
                        ))}
                      </ol>
                    </details>
                  </th>
                  <td>{question.topic}</td>
                  <td><span className="status-pill">{difficultyLabels[question.difficulty]}</span></td>
                </tr>
              ))}
            </Table>
          ) : <p className="empty-state">Soru bankası boş.</p>
        ) : <RequestFeedback {...questions} />}
      </Panel>
    </div>
  );
}

const scheduleInputFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function scheduleInputValue(instant: string | null | undefined) {
  if (!instant) return "";
  const parts = Object.fromEntries(scheduleInputFormat.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function readAccess(fields: FormData, required: boolean) {
  const opensAt = String(fields.get("opensAt") ?? "");
  const closesAt = String(fields.get("closesAt") ?? "");
  const studentEmails = String(fields.get("studentEmails") ?? "").split(/[,\n]/).map((email) => email.trim()).filter(Boolean);
  if (!required && !opensAt && !closesAt && studentEmails.length === 0) return {};
  if (!opensAt || !closesAt || studentEmails.length === 0) {
    throw new Error("Açılış ve kapanış zamanlarını girin ve en az bir öğrenci atayın.");
  }
  if (studentEmails.length > 100) throw new Error("Bir sınava en fazla 100 öğrenci atayabilirsiniz.");

  const opens = new Date(`${opensAt}:00+03:00`);
  const closes = new Date(`${closesAt}:00+03:00`);
  if (!Number.isFinite(opens.getTime()) || !Number.isFinite(closes.getTime()) || opens >= closes) {
    throw new Error("Kapanış zamanı açılış zamanından sonra olmalıdır.");
  }
  return { opensAt: opens.toISOString(), closesAt: closes.toISOString(), studentEmails };
}

function ExamAccessFields({ exam, required = false }: { exam?: Exam; required?: boolean }) {
  return (
    <fieldset className="form-grid">
      <legend>Katılım ve takvim</legend>
      <p className="muted">Zamanları Türkiye saatiyle (UTC+03) girin.</p>
      <label className="field">
        <span>Açılış zamanı</span>
        <input name="opensAt" type="datetime-local" defaultValue={scheduleInputValue(exam?.opensAt)} required={required} />
      </label>
      <label className="field">
        <span>Kapanış zamanı</span>
        <input name="closesAt" type="datetime-local" defaultValue={scheduleInputValue(exam?.closesAt)} required={required} />
      </label>
      <label className="field">
        <span>Öğrenci e-posta adresleri</span>
        <textarea name="studentEmails" rows={4} maxLength={26_000} defaultValue={exam?.studentEmails.join("\n")} required={required} />
        <small className="muted">Kayıtlı öğrenci adreslerini virgülle veya alt alta yazın. En fazla 100 öğrenci atayabilirsiniz.</small>
      </label>
    </fieldset>
  );
}

function ExamForm({ questions, onCreated }: { questions: Question[]; onCreated: () => void }) {
  const [quotas, setQuotas] = useState([{ id: 0, topic: "" }]);
  const [formState, setFormState] = useState<FormState>({});
  const topics = [...new Set(questions.map((question) => question.topic))].sort((first, second) =>
    first.localeCompare(second, "tr"),
  );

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
          topicQuotas: quotas.map(({ id, topic }) => ({
            topic,
            count: Number(fields.get(`quota-${id}`)),
          })),
          published,
          ...readAccess(fields, published),
        }),
      });
      form.reset();
      setQuotas([{ id: 0, topic: "" }]);
      onCreated();
      setFormState({ success: "Sınav oluşturuldu." });
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  if (!topics.length) return <p className="empty-state">Bir sınav oluşturmak için soru bankasına soru ekleyin.</p>;

  return (
    <form className="form-grid" onSubmit={createExam}>
      <label className="field">
        <span>Sınav adı</span>
        <input name="title" minLength={3} maxLength={120} required />
      </label>
      <label className="field">
        <span>Sınav türü</span>
        <select name="mode" defaultValue="fixed">
          {Object.entries(modeLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Süre (dakika)</span>
        <input name="durationMinutes" type="number" min={1} max={180} defaultValue={15} required />
      </label>
      {quotas.map(({ id, topic }, index) => {
        const availableQuestions = questions.filter((question) => question.topic === topic).length;
        return (
          <fieldset key={id} className="form-grid">
            <legend>Konu {index + 1}</legend>
            <label className="field">
              <span>Konu seçimi</span>
              <select
                required
                value={topic}
                onChange={(event) => {
                  const nextTopic = event.currentTarget.value;
                  setQuotas((current) => current.map((quota) =>
                    quota.id === id ? { id, topic: nextTopic } : quota,
                  ));
                }}
              >
                <option value="">Konu seçin</option>
                {topics
                  .filter((item) => !quotas.some((quota) => quota.id !== id && quota.topic === item))
                  .map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Soru sayısı{availableQuestions ? ` / ${availableQuestions} mevcut` : ""}</span>
              <input
                key={topic}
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
            { id: Math.max(...current.map((quota) => quota.id)) + 1, topic: "" },
          ])}
        >
          Konu ekle
        </button>
      )}
      <ExamAccessFields />
      <label>
        <input name="published" type="checkbox" /> Atanan öğrencilere yayımla
      </label>
      <MutationFeedback state={formState} />
      <button className="button button-primary" type="submit" disabled={formState.pending}>
        {formState.pending ? "Kaydediliyor…" : "Sınav oluştur"}
      </button>
    </form>
  );
}

function EditExamAccess({ exam, onSaved, onCancel }: { exam: Exam; onSaved: () => void; onCancel: () => void }) {
  const [formState, setFormState] = useState<FormState>({});

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormState({ pending: true });
    try {
      await api<Exam>(`/exams/${encodeURIComponent(exam.id)}/access`, {
        method: "PATCH",
        body: JSON.stringify(readAccess(new FormData(event.currentTarget), true)),
      });
      onSaved();
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  return (
    <Panel title="Katılımı düzenle" description={exam.title}>
      <form className="form-grid" onSubmit={save}>
        <ExamAccessFields exam={exam} required />
        <MutationFeedback state={formState} />
        <button className="button button-primary" type="submit" disabled={formState.pending}>Katılımı kaydet</button>
        <button className="button button-secondary" type="button" onClick={onCancel} disabled={formState.pending}>Vazgeç</button>
      </form>
    </Panel>
  );
}

function Exams() {
  const exams = useRequest<Exam[]>("/exams");
  const questions = useRequest<Question[]>("/questions");
  const [formState, setFormState] = useState<FormState>({});
  const [editingExam, setEditingExam] = useState<Exam | null>(null);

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
    <div className="section-grid">
      <Panel title="Yeni sınav" description="Sınavı hazırlayın ve öğrenci atayın. Katılım bilgilerini daha sonra girmek için taslak oluşturun.">
        {questions.data
          ? <ExamForm questions={questions.data} onCreated={exams.reload} />
          : <RequestFeedback {...questions} />}
      </Panel>
      <div className="form-grid">
        {editingExam && (
          <EditExamAccess
            key={editingExam.id}
            exam={editingExam}
            onCancel={() => setEditingExam(null)}
            onSaved={() => {
              setEditingExam(null);
              setFormState({ success: "Katılım bilgileri kaydedildi." });
              exams.reload();
            }}
          />
        )}
        <Panel title="Sınavlar" description="Sınav takvimini, katılımı ve yayın durumunu yönetin.">
          <MutationFeedback state={formState} />
          {exams.data ? (
            exams.data.length ? (
              <Table headings={["Sınav", "Tür", "Yayın", "İşlem"]}>
                {exams.data.map((exam) => (
                  <tr key={exam.id}>
                    <th scope="row">
                      {exam.title}
                      <div>{exam.questionCount} soru · {exam.durationMinutes} dk</div>
                      {exam.opensAt && <div>Açılış <time dateTime={exam.opensAt}>{formatDate(exam.opensAt)}</time></div>}
                      {exam.closesAt && <div>Kapanış <time dateTime={exam.closesAt}>{formatDate(exam.closesAt)}</time></div>}
                      {exam.studentEmails.length > 0 && (
                        <details>
                          <summary>{exam.studentEmails.length} öğrenci atandı</summary>
                          <ul>{exam.studentEmails.map((email) => <li key={email}>{email}</li>)}</ul>
                        </details>
                      )}
                    </th>
                    <td>{modeLabels[exam.mode]}</td>
                    <td><span className="status-pill">{availabilityLabels[exam.availability]}</span></td>
                    <td>
                      {exam.hasAttempts ? <small className="muted">Oturum açıldı</small> : (
                        <div className="form-grid">
                          <button
                            className="button button-secondary"
                            type="button"
                            disabled={formState.pending || editingExam?.id === exam.id}
                            aria-label={`${exam.title} sınavını ${exam.published ? "taslağa al" : "yayımla"}`}
                            onClick={() => void togglePublication(exam)}
                          >
                            {exam.published ? "Taslağa al" : "Yayımla"}
                          </button>
                          {!exam.published && (
                            <button
                              className="button button-secondary"
                              type="button"
                              disabled={formState.pending || Boolean(editingExam)}
                              aria-label={`${exam.title}: Katılımı düzenle`}
                              onClick={() => setEditingExam(exam)}
                            >
                              Katılımı düzenle
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            ) : <p className="empty-state">Henüz bir sınav oluşturulmadı.</p>
          ) : <RequestFeedback {...exams} />}
        </Panel>
      </div>
    </div>
  );
}

function ReportSummary({ report }: { report: ExamReport }) {
  const largestBucket = Math.max(1, ...report.distribution.map(({ count }) => count));

  return (
    <>
      <div className="stat-grid">
        <Stat label="Başlatılan oturum" value={report.attemptCount} />
        <Stat label="Tamamlanan oturum" value={report.completedCount} />
        <Stat label="Ortalama puan" value={showNumber(report.mean)} />
        <Stat label="Medyan puan" value={showNumber(report.median)} />
        <Stat label="Standart sapma" value={showNumber(report.stdDev)} />
      </div>
      <Panel title="Puan dağılımı">
        {report.completedCount ? (
          <Table headings={["Puan aralığı", "Dağılım", "Öğrenci"]}>
            {report.distribution.map(({ label, count }) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td><meter aria-label={`${label} aralığındaki öğrenci sayısı`} min={0} max={largestBucket} value={count} /></td>
                <td>{count}</td>
              </tr>
            ))}
          </Table>
        ) : <p className="empty-state">Puan dağılımı ilk tamamlanan oturumla birlikte görünür.</p>}
      </Panel>
      <Panel title="Soru istatistikleri">
        {report.questions.length ? (
          <Table headings={["Soru", "Yanıt sayısı", "Doğru yanıt", "Ort. süre"]}>
            {report.questions.map((question) => (
              <tr key={question.id}>
                <th scope="row">{question.prompt}</th>
                <td>{question.answeredCount}</td>
                <td>{question.correctRate === null ? "—" : `%${showNumber(question.correctRate * 100)}`}</td>
                <td>{question.averageSeconds === null ? "—" : `${showNumber(question.averageSeconds)} sn`}</td>
              </tr>
            ))}
          </Table>
        ) : <p className="empty-state">Soru istatistikleri yanıtlar kaydedildikçe görünür.</p>}
      </Panel>
    </>
  );
}

function RiskAttempts({ attempts, reload }: { attempts: Attempt[]; reload: () => void }) {
  const [formState, setFormState] = useState<FormState>({});
  const orderedAttempts = [...attempts].sort((first, second) =>
    Number(first.reviewStatus === "reviewed") - Number(second.reviewStatus === "reviewed")
      || second.riskScore - first.riskScore,
  );

  async function changeReview(attempt: Attempt) {
    const status = attempt.reviewStatus === "reviewed" ? "pending" : "reviewed";
    setFormState({ pending: true });
    try {
      await api<void>(`/sessions/${encodeURIComponent(attempt.id)}/review`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      reload();
      setFormState({});
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  if (!attempts.length) return <p className="empty-state">Bu sınav için henüz oturum bulunmuyor.</p>;

  return (
    <>
      <MutationFeedback state={formState} />
      <Table headings={["Öğrenci", "Oturum", "Risk puanı", "Olaylar", "İnceleme"]}>
        {orderedAttempts.map((attempt) => (
          <tr key={attempt.id}>
            <th scope="row">{attempt.studentName}</th>
            <td>{statusLabels[attempt.status]}</td>
            <td><span className="status-pill">{attempt.riskScore} / 100</span></td>
            <td>
              {attempt.events.length > 0 ? (
                <details>
                  <summary>{attempt.events.length} olay</summary>
                  <ul>
                    {attempt.events.map((event) => (
                      <li key={event.id}>
                        {eventLabels[event.type] ?? event.type}
                        {" · "}
                        <time dateTime={event.at}>{formatDate(event.at)}</time>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : "—"}
            </td>
            <td>
              <p>{attempt.reviewStatus === "reviewed" ? "İncelendi" : "Bekliyor"}</p>
              <button
                type="button"
                className="button button-secondary"
                disabled={formState.pending}
                onClick={() => void changeReview(attempt)}
              >
                {attempt.reviewStatus === "reviewed" ? "Yeniden aç" : "İncelemeyi tamamla"}
              </button>
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function ReportView({ exam, risk }: { exam: Exam; risk: boolean }) {
  const report = useRequest<ExamReport>(`/exams/${encodeURIComponent(exam.id)}/report`);
  const [resultsPublishedAt, setResultsPublishedAt] = useState(exam.resultsPublishedAt);
  const [formState, setFormState] = useState<FormState>({});

  async function publishResults() {
    setFormState({ pending: true });
    try {
      const updated = await api<Exam>(`/exams/${encodeURIComponent(exam.id)}/results-publication`, { method: "PATCH" });
      setResultsPublishedAt(updated.resultsPublishedAt);
      setFormState({ success: "Sonuçlar öğrencilere yayımlandı." });
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  if (risk) {
    return (
      <Panel
        title="Oturum olayları"
        description="Sekme görünürlüğü kaybı 5, tam ekrandan çıkış 10 puan ekler. Bağlantı olayları 0 puandır."
      >
        {report.data
          ? <RiskAttempts attempts={report.data.attempts} reload={report.reload} />
          : <RequestFeedback {...report} />}
      </Panel>
    );
  }

  if (!report.data) return <Panel title="Sınav istatistikleri"><RequestFeedback {...report} /></Panel>;

  return (
    <>
      <Panel title="Sonuç yayını">
        {resultsPublishedAt ? (
          <p className="muted">Yayın tarihi <time dateTime={resultsPublishedAt}>{formatDate(resultsPublishedAt)}</time></p>
        ) : (
          <div className="form-grid">
            <p className="muted">Sonuçları yayımlamak için katılım penceresinin kapanması ve başlatılan oturumların tamamlanması gerekir.</p>
            <div>
              <button className="button button-primary" type="button" disabled={formState.pending} onClick={() => void publishResults()}>
                {formState.pending ? "Yayımlanıyor…" : "Sonuçları yayımla"}
              </button>
            </div>
          </div>
        )}
        <MutationFeedback state={formState} />
      </Panel>
      {exam.mode === "adaptive" && (
        <p className="inline-alert" role="note">
          Adaptif sınavda öğrenciler farklı sorular görebilir. Puanları yorumlarken soru dağılımını dikkate alın.
        </p>
      )}
      <ReportSummary report={report.data} />
    </>
  );
}

function Reports({ risk }: { risk: boolean }) {
  const exams = useRequest<Exam[]>("/exams");
  const [selectedExamId, setSelectedExamId] = useState("");
  const selectedExam = exams.data?.find(({ id }) => id === selectedExamId) ?? exams.data?.[0];

  return (
    <div className="form-grid">
      <Panel title="Sınav seçimi">
        {exams.data ? (
          selectedExam ? (
            <label className="field">
              <span>Sınav</span>
              <select value={selectedExam.id} onChange={(event) => setSelectedExamId(event.currentTarget.value)}>
                {exams.data.map((exam) => (
                  <option key={exam.id} value={exam.id}>{exam.title}</option>
                ))}
              </select>
            </label>
          ) : <p className="empty-state">Raporları görüntülemek için bir sınav oluşturun.</p>
        ) : <RequestFeedback {...exams} />}
      </Panel>
      {selectedExam && <ReportView key={selectedExam.id} exam={selectedExam} risk={risk} />}
    </div>
  );
}

export function Staff({ role, section }: StaffProps) {
  if (role === "admin") return <Users />;
  if (section === "exams") return <Exams />;
  if (section === "reports" || section === "risk") {
    return <Reports risk={section === "risk"} />;
  }
  return <Questions />;
}
