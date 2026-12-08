"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRight, BarChart3, BookOpen, ClipboardList, Clock3, Layers3, Route } from "lucide-react";
import { ApiError, api, errorMessage } from "./api";
import { ExamSession, type Session } from "./exam-session";
import { PaperIllustration } from "./paper-illustration";

type Exam = {
  id: string;
  title: string;
  mode: "fixed" | "adaptive";
  durationMinutes: number;
  questionCount: number;
  topicQuotas: { topic: string; count: number }[];
};

type Result = {
  examId: string;
  sessionId: string;
  title: string;
  mode: Exam["mode"];
  score: number;
  correctCount: number;
  questionCount: number;
  completedAt: string;
};

const gradeFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" });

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
  const [startingId, setStartingId] = useState("");
  const [issue, setIssue] = useState("");

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const [nextExams, nextResults] = await Promise.all([
      api<Exam[]>("/exams", { signal }),
      api<Result[]>("/results", { signal }),
    ]);
    if (signal?.aborted) return;
    setExams(nextExams);
    setResults(nextResults);
  }, []);

  const displaySession = useCallback((next: Session) => {
    setSession(next);
    if (next.status === "active") sessionStorage.setItem(cacheKey, next.id);
    else sessionStorage.removeItem(cacheKey);
  }, [cacheKey]);

  useEffect(() => {
    const controller = new AbortController();
    async function restore() {
      try {
        const remembered = sessionStorage.getItem(cacheKey);
        if (remembered) {
          try {
            const next = await api<Session>(`/sessions/${remembered}`, { signal: controller.signal });
            if (!controller.signal.aborted) displaySession(next);
          } catch (error) {
            if (error instanceof ApiError && [403, 404].includes(error.status)) sessionStorage.removeItem(cacheKey);
            else throw error;
          }
        }
        await refresh(controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) setIssue(errorMessage(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void restore();
    return () => controller.abort();
  }, [cacheKey, displaySession, refresh]);

  async function reload() {
    setLoading(true);
    setIssue("");
    try {
      await refresh();
    } catch (error) {
      setIssue(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  async function start(examId: string) {
    setStartingId(examId);
    setIssue("");
    try {
      displaySession(await api<Session>(`/exams/${examId}/sessions`, { method: "POST" }));
    } catch (error) {
      setIssue(errorMessage(error));
    } finally {
      setStartingId("");
    }
  }

  function leave(showResults = false) {
    sessionStorage.removeItem(cacheKey);
    setSession(null);
    setIssue("");
    if (showResults) onSection("results");
    void refresh().catch((error) => setIssue(errorMessage(error)));
  }

  if (section !== "results" && session) {
    return <ExamSession key={session.id} session={session} onSession={displaySession} onLeave={leave} />;
  }

  const errorNotice = issue && (
    <div className="inline-alert" role="alert"><span>{issue}</span><button className="button button-secondary" type="button" onClick={reload}>Tekrar dene</button></div>
  );

  if (section === "results") {
    return (
      <>
        <div className="page-heading"><h1>Sonuçlarım</h1><p>Tamamladığın sınavların puanlarını ve doğru cevap sayılarını incele.</p></div>
        {errorNotice}
        <section className="content-panel" aria-label="Sınav sonuçları">
          {loading && <p className="empty-state" role="status">Sonuçlar yükleniyor…</p>}
          {!loading && !issue && results.length === 0 && <p className="empty-state">Henüz tamamlanmış sınavın yok.</p>}
          {results.length > 0 && (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th scope="col">Sınav</th><th scope="col">Tür</th><th scope="col">Puan</th><th scope="col">Doğru</th><th scope="col">Tamamlanma</th></tr></thead>
                <tbody>{results.map((result) => (
                  <tr key={result.sessionId}>
                    <th scope="row">{result.title}</th><td>{result.mode === "adaptive" ? "Adaptif" : "Sabit"}</td>
                    <td><strong>{gradeFormat.format(result.score)}</strong> / 100</td><td>{result.correctCount} / {result.questionCount}</td>
                    <td>{dateFormat.format(new Date(result.completedAt))}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {results.some((result) => result.mode === "adaptive") && <p className="table-note">Adaptif sınavda soru seti öğrenciye göre değişir. Ham puanları doğrudan karşılaştırırken bu farkı dikkate al.</p>}
        </section>
      </>
    );
  }

  const completedIds = new Set(results.map((result) => result.examId));
  const openCount = exams.filter((exam) => !completedIds.has(exam.id)).length;
  const firstName = name.trim().split(/\s+/)[0];

  return (
    <>
      <section className="student-hero">
        <div className="student-hero-copy">
          <h1>Merhaba, {firstName}!</h1>
          <p>Yayımlanan sınavlara katıl, tamamladığın sınavların sonuçlarını takip et.</p>
        </div>
        <PaperIllustration />
      </section>

      {errorNotice}
      <div className="student-metrics stat-grid" aria-label="Sınav özeti">
        <div className="stat-card"><span className="metric-icon metric-blue"><ClipboardList size={20} aria-hidden="true" /></span><div><span>Katılabileceğin sınav</span><strong>{loading ? "—" : openCount}</strong></div></div>
        <div className="stat-card"><span className="metric-icon metric-teal"><BarChart3 size={20} aria-hidden="true" /></span><div><span>Tamamlanan sınav</span><strong>{loading ? "—" : results.length}</strong></div></div>
      </div>

      <section className="exam-list" aria-labelledby="exam-list-title">
        <header className="page-heading">
          <h2 id="exam-list-title">Sınavlarım</h2>
          <p>Yayımlanan sınavları ve katılım durumunu görüntüle.</p>
        </header>
        {loading && <p className="content-panel empty-state" role="status">Sınavlar yükleniyor…</p>}
        {!loading && !issue && exams.length === 0 && <p className="content-panel empty-state">Şu anda yayımlanmış sınav bulunmuyor.</p>}
        <div className="exam-grid">
          {exams.map((exam) => {
            const complete = completedIds.has(exam.id);
            const adaptive = exam.mode === "adaptive";
            const Icon = adaptive ? Route : BookOpen;
            return (
              <article key={exam.id} className="exam-card">
                <div className="exam-card-top">
                  <span className={`exam-icon ${adaptive ? "exam-icon-adaptive" : ""}`}><Icon size={23} aria-hidden="true" /></span>
                  <span className={`status-pill ${complete ? "status-complete" : "status-open"}`}>{complete ? "Tamamlandı" : "Katılıma açık"}</span>
                </div>
                <p className="exam-mode">{adaptive ? "Adaptif sınav" : "Sabit sınav"}</p>
                <h3>{exam.title}</h3>
                <p className="exam-topics">{exam.topicQuotas.map((quota) => quota.topic).join(" · ")}</p>
                <div className="exam-meta">
                  <span><Clock3 size={16} aria-hidden="true" />{exam.durationMinutes} dakika</span>
                  <span><Layers3 size={16} aria-hidden="true" />{exam.questionCount} soru</span>
                </div>
                <button
                  type="button"
                  className={`button ${complete ? "button-secondary" : "button-primary"} exam-action`}
                  onClick={() => complete ? onSection("results") : void start(exam.id)}
                  disabled={Boolean(startingId)}
                  aria-label={complete ? `${exam.title} sonucunu gör` : `${exam.title}: Sınava gir`}
                >
                  {startingId === exam.id ? "Oturum açılıyor…" : complete ? "Sonucu gör" : "Sınava gir"}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}
