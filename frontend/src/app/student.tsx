"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight, BarChart3, BookOpen, CalendarDays, CircleCheck, ClipboardList, Clock3,
  Hourglass, Info, Layers3, RefreshCw, Route, SlidersHorizontal,
} from "lucide-react";
import { ApiError, api, errorMessage } from "./api";
import { ExamSession, type Session } from "./exam-session";
import { discardDraft, draftKey, readDraft, readTab, writeTab } from "./draft-storage";
import { CampusScene } from "./campus-scene";

type Exam = {
  id: string;
  title: string;
  mode: "fixed" | "adaptive";
  durationMinutes: number;
  questionCount: number;
  topicQuotas: { topic: string; count: number }[];
  opensAt: string | null;
  closesAt: string | null;
  availability: "upcoming" | "open" | "closed" | "in_progress" | "completed" | "cancelled";
};

type Result = {
  examId: string;
  sessionId: string;
  title: string;
  mode: Exam["mode"];
  score: number | null;
  correctCount: number | null;
  questionCount: number;
  completedAt: string;
  resultsPublishedAt: string | null;
};

const gradeFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
const dayFormat = new Intl.DateTimeFormat("tr-TR", { dateStyle: "full", timeZone: "Europe/Istanbul" });
const dateFormat = new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

const availabilityLabel = {
  upcoming: "Henüz başlamadı",
  open: "Katılıma açık",
  closed: "Katılım kapandı",
  in_progress: "Devam ediyor",
  completed: "Tamamlandı",
  cancelled: "İptal edildi",
};

const examStatusOrder: Record<Exam["availability"], number> = {
  in_progress: 0, open: 1, upcoming: 2, completed: 3, cancelled: 4, closed: 5,
};
type ExamFilter = "all" | "joinable" | "upcoming" | "completed" | "closed";

function isJoinable(exam: Exam) {
  return exam.availability === "open" || exam.availability === "in_progress";
}

async function requestExamFullscreen() {
  if (!document.fullscreenEnabled || document.fullscreenElement) return false;
  try {
    await document.documentElement.requestFullscreen();
    return true;
  } catch {
    return false;
  }
}

async function exitExamFullscreen() {
  if (document.fullscreenElement === document.documentElement) {
    await document.exitFullscreen().catch(() => {});
  }
}

function ResultRow({ result }: { result: Result }) {
  const published = Boolean(result.resultsPublishedAt && result.score !== null);
  return (
    <tr>
      <th scope="row">
        {result.title}
        <span className="student-result-type">{result.mode === "adaptive" ? "Adaptif sınav" : "Sabit sınav"}</span>
      </th>
      <td>
        <span className="student-result-label" aria-hidden="true">Puan</span>
        {published && result.score !== null ? (
          <div className="student-score">
            <strong>{gradeFormat.format(result.score)}</strong> / 100
            <meter aria-hidden="true" value={result.score} max={100} />
          </div>
        ) : "—"}
      </td>
      <td>
        <span className="student-result-label" aria-hidden="true">Doğru</span>
        {published && result.correctCount !== null ? `${result.correctCount} / ${result.questionCount}` : "—"}
      </td>
      <td>
        <span className="student-result-label" aria-hidden="true">Tamamlanma</span>
        <time dateTime={result.completedAt}>{dateFormat.format(new Date(result.completedAt))}</time>
      </td>
      <td>
        {published
          ? <span className="status-pill student-published"><CircleCheck size={14} aria-hidden="true" />Yayımlandı</span>
          : <span className="status-pill student-pending"><Hourglass size={14} aria-hidden="true" />Yayın bekleniyor</span>}
      </td>
    </tr>
  );
}

export function Student({ userId, name, section, onSection }: {
  userId: string;
  name: string;
  section: string;
  onSection: (section: string) => void;
}) {
  const cacheKey = `exam:session:${userId}`;
  const [exams, setExams] = useState<Exam[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [startingId, setStartingId] = useState("");
  const [issue, setIssue] = useState("");
  const [examFilter, setExamFilter] = useState<ExamFilter>("all");
  const displayedSessionId = useRef<string | null>(null);
  const endedSessions = useRef(new Set<string>());
  const fullscreenRequest = useRef<Promise<boolean> | null>(null);

  useEffect(() => () => {
    if (fullscreenRequest.current) void fullscreenRequest.current.then(exitExamFullscreen);
    else if (displayedSessionId.current) void exitExamFullscreen();
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const [nextExams, nextResults] = await Promise.all([
      api<Exam[]>("/exams", { signal }),
      api<Result[]>("/results", { signal }),
    ]);
    if (signal?.aborted) return;
    for (const { sessionId } of nextResults) {
      const key = draftKey(userId, sessionId);
      const saved = readDraft(key);
      if (saved) discardDraft(key, saved.raw);
    }
    setExams(nextExams);
    setResults(nextResults);
  }, [userId]);

  const displaySession = useCallback((next: Session) => {
    if (endedSessions.current.has(next.id)) return;
    if (next.status !== "active") endedSessions.current.add(next.id);
    displayedSessionId.current = next.id;
    setSession(next);
    writeTab(cacheKey, next.status === "active" ? next.id : null);
  }, [cacheKey]);

  const updateSession = useCallback((next: Session) => {
    // A pending answer can arrive after a newer status or a return to the exam list.
    if (displayedSessionId.current === next.id) displaySession(next);
  }, [displaySession]);

  useEffect(() => {
    const controller = new AbortController();
    async function restore() {
      try {
        const remembered = readTab(cacheKey);
        if (remembered) {
          try {
            const next = await api<Session>(`/sessions/${remembered}`, { signal: controller.signal });
            if (!controller.signal.aborted) displaySession(next);
          } catch (error) {
            if (error instanceof ApiError && [403, 404].includes(error.status)) writeTab(cacheKey, null);
            else throw error;
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) setIssue(errorMessage(error));
      }
    }
    void restore();
    return () => controller.abort();
  }, [cacheKey, displaySession]);

  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal)
      .catch((error) => { if (!controller.signal.aborted) setIssue(errorMessage(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh, revision, section]);

  useEffect(() => {
    if (section !== "overview" || session) return;
    const now = Date.now();
    const nextChange = Math.min(...exams.flatMap((exam) => [exam.opensAt, exam.closesAt])
      .filter((value): value is string => value !== null)
      .map((value) => Date.parse(value))
      .filter((timestamp) => timestamp > now));
    if (!Number.isFinite(nextChange)) return;
    const timeout = window.setTimeout(() => setRevision((current) => current + 1), Math.min(nextChange - now + 1000, 2_147_483_647));
    return () => window.clearTimeout(timeout);
  }, [exams, section, session]);

  function reload() {
    setIssue("");
    setLoading(true);
    setRevision((current) => current + 1);
  }

  async function start(examId: string) {
    // Request fullscreen in the click handler, before waiting for the API.
    const fullscreen = requestExamFullscreen();
    fullscreenRequest.current = fullscreen;
    let examActive = false;
    setStartingId(examId);
    setIssue("");
    try {
      const next = await api<Session>(`/exams/${examId}/sessions`, { method: "POST" });
      examActive = next.status === "active";
      displaySession(next);
    } catch (error) {
      setIssue(errorMessage(error));
    } finally {
      if (!examActive && await fullscreen) await exitExamFullscreen();
      setStartingId("");
    }
  }

  function leave(showResults = false) {
    writeTab(cacheKey, null);
    displayedSessionId.current = null;
    setSession(null);
    void exitExamFullscreen();
    reload();
    if (showResults) onSection("results");
  }

  // Keep the live queue and its latest server version while viewing results.
  const examView = session && (
    <div hidden={section === "results"}>
      <ExamSession key={session.id} userId={userId} session={session} visible={section !== "results"}
        onSession={updateSession} onLeave={leave} />
    </div>
  );
  if (section !== "results" && examView) return <>{examView}</>;

  const errorNotice = issue && (
    <div className="inline-alert" role="alert"><span>{issue}</span><button className="button button-secondary" type="button" onClick={reload}>Tekrar dene</button></div>
  );

  if (section === "results") {
    return (
      <>
        {examView}
        <div className="section-heading-row">
          <div className="page-heading"><h1>Sonuçlarım</h1><p>Tamamladığın sınavları ve eğitmenin yayımladığı puanları gör.</p></div>
          <button type="button" className="button button-secondary" onClick={reload} disabled={loading}><RefreshCw size={16} aria-hidden="true" /> Sonuçları güncelle</button>
        </div>
        {errorNotice}
        <section className="student-results" aria-label="Sınav sonuçları">
          {loading && <p className="empty-state" role="status">Sonuçlar yükleniyor…</p>}
          {!loading && !issue && results.length === 0 && (
            <div className="content-panel student-empty">
              <BarChart3 size={30} aria-hidden="true" />
              <p>Henüz tamamlanmış sınavın yok.</p>
              <button className="button button-secondary" type="button" onClick={() => onSection("overview")}>Sınavlarıma dön</button>
            </div>
          )}
          {results.length > 0 && (
            <table className="data-table student-result-table">
              <thead>
                <tr>
                  <th scope="col">Sınav</th><th scope="col">Puan</th><th scope="col">Doğru</th>
                  <th scope="col">Tamamlanma</th><th scope="col">Sonuç durumu</th>
                </tr>
              </thead>
              <tbody>{results.map((result) => <ResultRow key={result.sessionId} result={result} />)}</tbody>
            </table>
          )}
          {results.some((result) => result.mode === "adaptive" && result.resultsPublishedAt) && (
            <p className="table-note"><Info size={16} aria-hidden="true" />Adaptif sınavda soru seti öğrenciye göre değişir. Ham puanları doğrudan karşılaştırırken bu farkı dikkate al.</p>
          )}
        </section>
      </>
    );
  }

  const resultsByExam = new Map(results.map((result) => [result.examId, result]));
  const openCount = exams.filter(isJoinable).length;
  const upcomingCount = exams.filter((exam) => exam.availability === "upcoming").length;
  const completedCount = exams.filter((exam) => exam.availability === "completed").length;
  const visibleExams = exams
    .filter((exam) => examFilter === "all" || (examFilter === "joinable" ? isJoinable(exam) : exam.availability === examFilter))
    .sort((first, second) => {
      const statusOrder = examStatusOrder[first.availability] - examStatusOrder[second.availability];
      if (statusOrder !== 0) return statusOrder;
      if (first.availability === "upcoming") return (first.opensAt ?? "").localeCompare(second.opensAt ?? "");
      if (isJoinable(first)) return (first.closesAt ?? "").localeCompare(second.closesAt ?? "");
      return (second.closesAt ?? "").localeCompare(first.closesAt ?? "");
    });
  const firstName = name.trim().split(/\s+/)[0];

  return (
    <>
      <section className="student-hero">
        <div className="student-hero-scene" aria-hidden="true"><CampusScene /></div>
        <div className="student-hero-copy">
          <p><CalendarDays size={16} aria-hidden="true" />{dayFormat.format(new Date())}</p>
          <h1>Merhaba, <span>{firstName}!</span></h1>
        </div>
        <ul className="student-metrics" aria-label="Sınav özeti">
          <li><strong>{loading ? "—" : openCount}</strong> Açık</li>
          <li><strong>{loading ? "—" : upcomingCount}</strong> Yaklaşan</li>
          <li><strong>{loading ? "—" : completedCount}</strong> Tamamlanan</li>
        </ul>
      </section>

      {errorNotice}
      <section className="student-exams" aria-labelledby="exam-list-title">
        <header className="section-heading-row">
          <div className="page-heading">
            <h2 id="exam-list-title">Sınavlarım</h2>
            <p>Sınav takvimi Türkiye saatine göre gösterilir.</p>
          </div>
          <div className="student-exam-tools">
            {exams.length > 0 && (
              <label className="field student-exam-filter">
                <SlidersHorizontal size={16} aria-hidden="true" />
                <span className="sr-only">Sınavları filtrele</span>
                <select value={examFilter} onChange={(event) => setExamFilter(event.target.value as ExamFilter)}>
                  <option value="all">Tüm sınavlar</option>
                  <option value="joinable">Katılabileceklerim</option>
                  <option value="upcoming">Yaklaşan</option>
                  <option value="completed">Tamamlanan</option>
                  <option value="closed">Katılımı kapanan</option>
                </select>
              </label>
            )}
            <button type="button" className="button button-secondary" onClick={reload} disabled={loading} aria-label="Sınavları güncelle" title="Sınavları güncelle">
              <RefreshCw size={17} aria-hidden="true" />
            </button>
          </div>
        </header>
        {loading && <p className="empty-state" role="status">Sınavlar yükleniyor…</p>}
        {!loading && !issue && exams.length === 0 && (
          <div className="content-panel student-empty">
            <ClipboardList size={30} aria-hidden="true" />
            <p>Henüz sana atanmış ve yayımlanmış bir sınav yok.</p>
          </div>
        )}
        {!loading && !issue && exams.length > 0 && visibleExams.length === 0 && (
          <div className="content-panel student-empty">
            <p role="status">Bu durumda bir sınavın yok.</p>
            <button type="button" className="button button-secondary" onClick={() => setExamFilter("all")}>Tüm sınavları göster</button>
          </div>
        )}
        <div className="student-exam-list">
          {visibleExams.map((exam) => {
            const complete = exam.availability === "completed";
            const joinable = isJoinable(exam);
            const ongoing = exam.availability === "in_progress";
            const result = resultsByExam.get(exam.id);
            const resultPublished = Boolean(result?.resultsPublishedAt && result.score !== null);
            const actionLabel = complete
              ? resultPublished ? "Sonucu gör" : "Sonuç durumunu gör"
              : ongoing ? "Sınava devam et" : "Sınava gir";
            const adaptive = exam.mode === "adaptive";
            const Icon = adaptive ? Route : BookOpen;
            return (
              <article key={exam.id} className="student-exam" data-status={exam.availability}>
                <span className={`student-exam-icon${adaptive ? " student-adaptive" : ""}`}><Icon size={22} aria-hidden="true" /></span>
                <div className="student-exam-info">
                  <div className="student-exam-type">
                    <span className={`status-pill ${complete ? "status-complete" : joinable ? "status-open" : ""}`}>{availabilityLabel[exam.availability]}</span>
                    {adaptive ? "Adaptif sınav" : "Sabit sınav"}
                  </div>
                  <h3>{exam.title}</h3>
                  <p className="exam-topics">{exam.topicQuotas.map((quota) => quota.topic).join(" · ")}</p>
                </div>
                <div className="student-exam-timing">
                  <div className="student-exam-meta">
                    <span><Clock3 size={16} aria-hidden="true" />{exam.durationMinutes} dakika</span>
                    <span><Layers3 size={16} aria-hidden="true" />{exam.questionCount} soru</span>
                  </div>
                  {exam.opensAt && exam.closesAt && (
                    <dl className="exam-schedule">
                      <div><dt>Açılış</dt><dd><time dateTime={exam.opensAt}>{dateFormat.format(new Date(exam.opensAt))}</time></dd></div>
                      <div><dt>Kapanış</dt><dd><time dateTime={exam.closesAt}>{dateFormat.format(new Date(exam.closesAt))}</time></dd></div>
                    </dl>
                  )}
                </div>
                {(complete || joinable) && <button
                  type="button"
                  className={`button ${complete ? "button-secondary" : "button-primary"} student-exam-action`}
                  onClick={() => complete ? onSection("results") : void start(exam.id)}
                  disabled={Boolean(startingId)}
                  aria-label={`${exam.title}: ${actionLabel}`}
                >
                  {startingId === exam.id ? "Oturum açılıyor…" : actionLabel}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>}
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}
