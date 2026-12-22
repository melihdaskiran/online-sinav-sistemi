"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowLeft, ArrowRight, CheckCircle2, Clock3, CloudUpload, FileCheck2, Flag,
  Hourglass, Maximize, ShieldCheck, TimerOff, TriangleAlert,
} from "lucide-react";
import { api, ApiError, errorMessage } from "./api";
import { cleanDrafts, discardDraft, draftKey, isAhead, readDraft, readTab, writeDraft, writeTab } from "./draft-storage";

type Question = { id: string; prompt: string; topic: string; options: string[] };
type AnswerChoice = { questionId: string; optionIndex: number };
type AnswerDraft = AnswerChoice & { version: number };
type PendingAnswer = { questionId: string; expectedVersion: number; requestId: string };
type DraftStatus = "idle" | "waiting" | "saving" | "retrying" | "saved" | "conflict" | "failed";
type DraftQueue = {
  questionId: string;
  local?: string;
  saved: AnswerDraft | null;
  desired: AnswerChoice | null;
  uncertain: AnswerChoice | null;
  refresh: boolean;
  controller: AbortController | null;
  writing?: Promise<boolean>;
  retryTimer?: number;
  retries: number;
};
type EventType = "tab_hidden" | "fullscreen_exit" | "connection_restored";

export type Session = {
  id: string;
  examId: string;
  title: string;
  mode: "fixed" | "adaptive";
  status: "active" | "submitted" | "expired" | "cancelled";
  deadline: string;
  answeredCount: number;
  questionCount: number;
  currentQuestion: Question | null;
  answerDraft?: AnswerDraft | null;
  result: { score: number; correctCount: number; questionCount: number } | null;
};

const gradeFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });

function requestId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const value = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function pendingAnswer(key: string): PendingAnswer | null {
  try {
    return JSON.parse(readTab(key) ?? "null") as PendingAnswer | null;
  } catch {
    return null;
  }
}

function timer(seconds: number) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  return `${minutes}:${(seconds % 60).toString().padStart(2, "0")}`;
}

function useAnswerDraft(path: string, cacheKey: string, localKey: string, session: Session,
  onSession: (session: Session) => void) {
  const question = session.status === "active" ? session.currentQuestion : null;
  const questionId = question?.id;
  const optionCount = question?.options.length ?? 0;
  const deadline = Date.parse(session.deadline);
  const { answeredCount } = session;
  const answerDraft = session.answerDraft;
  const [choice, setChoice] = useState<AnswerChoice | null>(null);
  const [status, setStatus] = useState<DraftStatus>("idle");
  const [backedUp, setBackedUp] = useState(false);
  const [restored, setRestored] = useState(false);
  const [conflictingOption, setConflictingOption] = useState<number>();
  const queue = useRef<DraftQueue | null>(null);
  const savedQuestionId = answerDraft?.questionId;
  const savedOption = answerDraft?.optionIndex;
  const savedVersion = answerDraft?.version;

  const persist = useCallback(async function persist(run: DraftQueue): Promise<boolean> {
    window.clearTimeout(run.retryTimer);
    if (!navigator.onLine) {
      setStatus("waiting");
      return false;
    }
    const controller = new AbortController();
    run.controller = controller;
    const current = () => queue.current === run && run.controller === controller;
    async function request(url: string, options: RequestInit = {}) {
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      try {
        return await api<Session>(url, { ...options, signal: controller.signal });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    setStatus("saving");
    try {
      while (run.desired || run.refresh) {
        if (run.refresh) {
          const next = await request(path);
          if (!current()) return false;
          run.refresh = false;
          run.desired = null;
          run.uncertain = null;
          run.saved = next.answerDraft ?? null;
          writeTab(cacheKey, null);
          if (run.local) discardDraft(localKey, run.local);
          setRestored(false);
          setChoice(run.saved);
          setStatus("conflict");
          if (next.status !== "active" || next.currentQuestion?.id !== run.questionId) onSession(next);
          return false;
        }

        // Retry a request whose response was lost before sending a newer local choice.
        const outgoing = run.uncertain ?? run.desired;
        if (!outgoing) break;
        const expectedVersion = run.saved?.version ?? 0;
        run.uncertain = outgoing;
        let next: Session;
        try {
          next = await request(`${path}/answer-draft`, {
            method: "PUT", body: JSON.stringify({ ...outgoing, expectedVersion }),
          });
        } catch (error) {
          if (!current()) return false;
          if (error instanceof ApiError && error.status === 409) {
            run.refresh = true;
            continue;
          }
          throw error;
        }

        if (!current()) return false;
        if (next.status !== "active" || next.currentQuestion?.id !== run.questionId) {
          onSession(next);
          return false;
        }
        if (!next.answerDraft) throw new Error("Taslak kaydı doğrulanamadı.");
        if (next.answerDraft.version > expectedVersion + 1) {
          run.refresh = true;
          continue;
        }
        run.saved = next.answerDraft;
        run.uncertain = null;
        if (run.desired?.optionIndex === run.saved.optionIndex) run.desired = null;
        // A newer selection may have arrived while the previous PUT was in flight.
        if (run.desired && run.local) {
          run.local = writeDraft(localKey, { ...run.desired, expectedVersion: run.saved.version, deadline, answeredCount }, run.local);
          setBackedUp(Boolean(run.local));
        }
      }
      if (run.local) discardDraft(localKey, run.local);
      run.local = undefined;
      run.retries = 0;
      setStatus("saved");
      return true;
    } catch (error) {
      if (!current()) return false;
      if (!navigator.onLine) {
        setStatus("waiting");
      } else if (run.retries < 3 && (!(error instanceof ApiError) || error.status >= 500)) {
        // A dropped response may leave the browser online, with no reconnect event.
        setStatus("retrying");
        run.retryTimer = window.setTimeout(() => {
          if (queue.current === run && !run.controller) run.writing = persist(run);
        }, 1000 * 2 ** run.retries++);
      } else {
        setStatus("failed");
      }
      return false;
    } finally {
      if (run.controller === controller) run.controller = null;
    }
  }, [answeredCount, cacheKey, deadline, localKey, onSession, path]);

  const flush = useCallback(() => {
    const run = queue.current;
    if (!run || run.controller || (!run.desired && !run.refresh)) return;
    run.retries = 0;
    run.writing = persist(run);
  }, [persist]);

  useEffect(() => {
    const pending = pendingAnswer(cacheKey);
    if (pending && (pending.questionId !== questionId || pending.expectedVersion !== savedVersion)) {
      writeTab(cacheKey, null);
    }
    const local = readDraft(localKey);
    const draft = local?.draft;
    const matches = draft && draft.answeredCount === answeredCount && draft.questionId === questionId &&
      draft.deadline === deadline && draft.optionIndex < optionCount;
    const conflict = matches && draft.expectedVersion !== (savedVersion ?? 0) && draft.optionIndex !== savedOption;
    const recover = matches && !conflict && draft.optionIndex !== savedOption;
    if (local && !recover && (!questionId || !isAhead(local.draft, answeredCount, savedVersion ?? 0))) {
      discardDraft(localKey, local.raw);
    }
    if (!questionId) return;

    const saved = savedQuestionId === questionId && savedOption !== undefined && savedVersion !== undefined
      ? { questionId, optionIndex: savedOption, version: savedVersion } : null;
    const desired = recover ? { questionId, optionIndex: draft.optionIndex } : null;
    const run: DraftQueue = { questionId, saved, desired, local: recover ? local?.raw : undefined,
      uncertain: null, refresh: false, controller: null, retries: 0 };
    queue.current = run;
    setChoice(desired ?? saved);
    setBackedUp(Boolean(desired));
    setRestored(Boolean(desired));
    setConflictingOption(conflict ? draft.optionIndex : undefined);
    setStatus(conflict ? "conflict" : saved ? "saved" : "idle");
    if (desired) flush();
    window.addEventListener("online", flush);
    return () => {
      window.removeEventListener("online", flush);
      window.clearTimeout(run.retryTimer);
      run.controller?.abort();
      queue.current = null;
    };
  }, [answeredCount, cacheKey, deadline, flush, localKey, optionCount, questionId, savedQuestionId, savedOption, savedVersion]);

  function choose(optionIndex: number) {
    const run = queue.current;
    if (!run || run.questionId !== questionId) return;
    writeTab(cacheKey, null);
    const next = { questionId: run.questionId, optionIndex };
    const previous = run.local;
    run.local = writeDraft(localKey, { ...next, expectedVersion: run.saved?.version ?? 0, deadline, answeredCount });
    if (!run.local && previous) discardDraft(localKey, previous);
    setBackedUp(Boolean(run.local));
    setRestored(false);
    setConflictingOption(undefined);
    setChoice(next);
    run.desired = next;
    flush();
  }

  async function confirmationVersion() {
    const run = queue.current;
    if (!run || !choice || run.questionId !== choice.questionId) return;
    // A quick Enter can arrive before the PUT response. Never confirm a replacement
    // choice loaded after a conflict without a new action by the student.
    if (run.controller && !(await run.writing)) return;
    if (queue.current !== run || run.controller || run.refresh || run.desired ||
        run.saved?.optionIndex !== choice.optionIndex) return;
    return run.saved.version;
  }

  function refreshDraft() {
    const run = queue.current;
    if (!run) return;
    run.refresh = true;
    flush();
  }

  return { choice: choice?.questionId === questionId ? choice : null, status, backedUp, restored, conflictingOption,
    choose, confirmationVersion, refreshDraft, retry: flush };
}

export function ExamSession({ userId, session, visible, onSession, onLeave }: {
  userId: string;
  session: Session;
  visible: boolean;
  onSession: (session: Session) => void;
  onLeave: (showResults?: boolean) => void;
}) {
  const { id, currentQuestion: question } = session;
  const path = `/sessions/${id}`;
  const cacheKey = `exam:pending-answer:${id}`;
  const active = session.status === "active";
  const [now, setNow] = useState(Date.now);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const questionPrompt = useRef<HTMLLegendElement>(null);
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const seconds = Math.max(0, Math.ceil((Date.parse(session.deadline) - now) / 1000));
  const localDeadlineReached = seconds === 0;
  const draft = useAnswerDraft(path, cacheKey, draftKey(userId, id), session, onSession);
  const unsaved = active && ["waiting", "saving", "retrying", "failed"].includes(draft.status);

  useEffect(() => {
    if (!unsaved) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  useEffect(() => {
    if (!visible) return;
    const target = active && question?.id && !confirmed ? questionPrompt.current : statusHeading.current;
    target?.focus();
  }, [active, confirmed, question?.id, visible]);

  useEffect(() => {
    if (!active && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [active]);

  useEffect(() => {
    if (!active || !visible) return;
    let pending: AbortController | undefined;
    let requestTimeout: number | undefined;

    async function sendHeartbeat() {
      if (pending) return;
      const controller = new AbortController();
      pending = controller;
      requestTimeout = window.setTimeout(() => controller.abort(), 10_000);
      try {
        await api<void>(`${path}/heartbeat`, { method: "POST", signal: controller.signal });
      } catch (error) {
        if (error instanceof ApiError && error.status === 410 && !controller.signal.aborted) {
          try {
            const next = await api<Session>(path, { signal: controller.signal });
            if (!controller.signal.aborted) onSession(next);
          } catch {
            // The next heartbeat retries if connectivity is interrupted.
          }
        }
      } finally {
        window.clearTimeout(requestTimeout);
        pending = undefined;
      }
    }

    function sendWhenVisible() {
      if (document.visibilityState === "visible") void sendHeartbeat();
    }

    void sendHeartbeat();
    const interval = window.setInterval(sendWhenVisible, 12_000);
    document.addEventListener("visibilitychange", sendWhenVisible);
    window.addEventListener("online", sendWhenVisible);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(requestTimeout);
      document.removeEventListener("visibilitychange", sendWhenVisible);
      window.removeEventListener("online", sendWhenVisible);
      pending?.abort();
    };
  }, [active, onSession, path, visible]);

  useEffect(() => {
    if (!active || !localDeadlineReached || busy) return;
    cleanDrafts();
    let stopped = false;
    let timeout: number;
    const controller = new AbortController();
    async function verifyTime() {
      try {
        const next = await api<Session>(path, { signal: controller.signal });
        if (stopped) return;
        onSession(next);
        if (next.status !== "active") return;
      } catch (error) {
        if (stopped) return;
        setIssue(errorMessage(error));
      }
      timeout = window.setTimeout(verifyTime, 3000);
    }
    void verifyTime();
    return () => {
      stopped = true;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [active, busy, localDeadlineReached, onSession, path]);

  useEffect(() => {
    if (!active || !visible) return;
    let previouslyFullscreen = Boolean(document.fullscreenElement);
    setFullscreen(previouslyFullscreen);
    function report(type: EventType) {
      void api<void>(`${path}/events`, {
        method: "POST",
        keepalive: true,
        body: JSON.stringify({ type, eventId: requestId() }),
      }).catch(() => { /* Browser signals are best-effort telemetry. */ });
    }
    function visibilityChanged() {
      if (document.visibilityState === "hidden") report("tab_hidden");
    }
    function fullscreenChanged() {
      const next = Boolean(document.fullscreenElement);
      if (previouslyFullscreen && !next) report("fullscreen_exit");
      previouslyFullscreen = next;
      setFullscreen(next);
    }
    function connectionLost() { setOffline(true); }
    function connectionRestored() {
      setOffline(false);
      report("connection_restored");
    }
    setOffline(!navigator.onLine);
    document.addEventListener("visibilitychange", visibilityChanged);
    document.addEventListener("fullscreenchange", fullscreenChanged);
    window.addEventListener("offline", connectionLost);
    window.addEventListener("online", connectionRestored);
    return () => {
      document.removeEventListener("visibilitychange", visibilityChanged);
      document.removeEventListener("fullscreenchange", fullscreenChanged);
      window.removeEventListener("offline", connectionLost);
      window.removeEventListener("online", connectionRestored);
    };
  }, [active, path, visible]);

  async function enterFullscreen() {
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      setIssue("Tarayıcı bu oturumda tam ekrana geçemedi. Sınava devam edebilirsin.");
    }
  }

  async function saveAnswer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { choice } = draft;
    if (!question || !choice || choice.questionId !== question.id || busy || !navigator.onLine) return;
    setBusy(true);
    setIssue("");
    try {
      const expectedVersion = await draft.confirmationVersion();
      if (expectedVersion === undefined || !navigator.onLine) return;
      const remembered = pendingAnswer(cacheKey);
      const pending = remembered?.questionId === choice.questionId && remembered.expectedVersion === expectedVersion
        ? remembered
        : { questionId: choice.questionId, expectedVersion, requestId: requestId() };
      writeTab(cacheKey, JSON.stringify(pending));
      const outgoing = { ...pending, optionIndex: choice.optionIndex };
      const next = await api<Session>(`${path}/answers`, { method: "POST", body: JSON.stringify(outgoing) });
      writeTab(cacheKey, null);
      onSession(next);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        writeTab(cacheKey, null);
        draft.refreshDraft();
        return;
      }
      setIssue(errorMessage(error));
      try {
        const next = await api<Session>(path);
        if (next.currentQuestion?.id !== question.id) {
          writeTab(cacheKey, null);
          setIssue("");
        }
        onSession(next);
      } catch { /* Retrying the same option retains its original request ID. */ }
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (busy || !navigator.onLine) return;
    setBusy(true);
    setIssue("");
    try {
      onSession(await api<Session>(`${path}/submit`, { method: "POST" }));
    } catch (error) {
      setIssue(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  if (!active) {
    const expired = session.status === "expired";
    const cancelled = session.status === "cancelled";
    return (
      <section className="content-panel result-panel" aria-labelledby="exam-result-title">
        <span className={`session-symbol${expired || cancelled ? " is-warning" : ""}`} aria-hidden="true">
          {cancelled ? <TriangleAlert /> : expired ? <TimerOff /> : <CheckCircle2 />}
        </span>
        <h1 id="exam-result-title" ref={statusHeading} tabIndex={-1}>
          {cancelled ? "Sınav oturumu iptal edildi" : expired ? "Sınav süresi doldu" : "Sınav tamamlandı"}
        </h1>
        <p className="result-title">{session.title}</p>
        {cancelled ? <p className="muted">Eğitmen bu oturumu kapattı. Oturum için puan hesaplanmadı.</p> : session.result ? (
          <div className="result-grade"><strong>{gradeFormat.format(session.result.score)}</strong><span>/ 100 puan</span><small>{session.result.correctCount} / {session.result.questionCount} doğru yanıt</small></div>
        ) : (
          <div className="result-pending">
            <strong>{session.answeredCount} / {session.questionCount} yanıt kaydedildi</strong>
            <p>Puanın yayımlandığında Sonuçlarım bölümünde görünecek.</p>
          </div>
        )}
        {session.result && session.mode === "adaptive" && <p className="table-note">Adaptif sınavda her öğrenci farklı bir soru seti görebilir.</p>}
        <button type="button" className="button button-primary" onClick={() => onLeave(Boolean(session.result))}>{session.result ? "Sonuçlarıma git" : "Sınavlarıma dön"} <ArrowRight size={16} aria-hidden="true" /></button>
      </section>
    );
  }

  const canSubmit = session.answeredCount === session.questionCount || confirmed;
  const chosenOption = draft.choice?.optionIndex;
  const canConfirm = chosenOption !== undefined && ["saving", "saved", "conflict"].includes(draft.status);

  return (
    <div className="session-layout">
      <header className="session-heading">
        <button className="session-back" type="button" disabled={busy} onClick={() => {
          if (!unsaved || window.confirm(draft.backedUp
            ? "Seçimin bu tarayıcıda bekliyor. Süre dolmadan aynı tarayıcıda sınava dönüp yanıtını onaylamalısın. Listeye dönülsün mü?"
            : "Son seçimin sunucuda doğrulanmadı. Sınav listesine dönersen bu seçimi kaybedebilirsin. Devam edilsin mi?")) onLeave();
        }}><ArrowLeft size={16} aria-hidden="true" /> Sınav listesine dön</button>
        <span className="status-pill">{session.mode === "adaptive" ? "Adaptif sınav" : "Sabit sınav"}</span>
        <h1>{session.title}</h1>
      </header>
      <div className="session-progress">
        <div className="session-count">
          <span><strong>{session.answeredCount} / {session.questionCount}</strong> yanıt kaydedildi</span>
          <progress className="exam-progress" value={session.answeredCount} max={session.questionCount} aria-label="Sınav ilerlemesi" />
        </div>
        <div className={`timer${seconds <= 60 ? " timer-warning" : ""}`} role="timer" aria-label={`Kalan süre ${Math.floor(seconds / 60)} dakika ${seconds % 60} saniye`}>
          <Clock3 size={18} aria-hidden="true" /><small>Kalan süre</small><strong>{timer(seconds)}</strong>
        </div>
      </div>
      {issue && <p className="inline-alert" role="alert">{issue}</p>}
      {offline && <p className="inline-alert" role="status">Bağlantı kesildi. Süre işlemeye devam ediyor. Bu sayfayı açık tut ve bağlantı gelince yanıtını onayla.</p>}
      {localDeadlineReached && <p className="inline-alert" role="status">Sınavın bitiş durumu sunucudan kontrol ediliyor.</p>}
      <div className="session-columns">
        {question && !confirmed ? (
          <form className="content-panel question-panel" onSubmit={saveAnswer}>
            <div className="question-meta"><strong>Soru {session.answeredCount + 1} / {session.questionCount}</strong><span>{question.topic}</span></div>
            <fieldset className="question-options" disabled={busy}>
              <legend ref={questionPrompt} tabIndex={-1}>{question.prompt}</legend>
              {question.options.map((option, index) => (
                <label key={index} className="question-option">
                  <input type="radio" name="answer" checked={chosenOption === index} onChange={() => draft.choose(index)} />
                  <span className="option-letter" aria-hidden="true">{String.fromCharCode(65 + index)}</span><span>{option}</span>
                </label>
              ))}
            </fieldset>
            <div className="question-actions">
              <p className="answer-draft-status" role="status" data-state={draft.status}>
                {draft.status === "idle" && "Yanıtlamak için bir seçenek işaretle."}
                {draft.status === "waiting" && (draft.backedUp
                  ? "Seçimin bu tarayıcıda bekliyor. Bağlantı gelince taslak kaydı yeniden denenecek."
                  : "Seçimin yalnızca bu sekmede bekliyor. Kapatırsan seçimin kaybolur.")}
                {draft.status === "saving" && <><CloudUpload size={18} aria-hidden="true" />Taslak kaydediliyor…</>}
                {draft.status === "retrying" && "Taslak kaydı doğrulanamadı. Otomatik olarak yeniden deneniyor…"}
                {draft.status === "saved" && <><FileCheck2 size={18} aria-hidden="true" />{draft.restored
                  ? "Bu tarayıcıdaki seçimin geri yüklendi ve taslak olarak kaydedildi. Kontrol edip onayla."
                  : "Taslak kaydedildi. Yanıtını kesinleştirmek için onayla."}</>}
                {draft.status === "conflict" && (draft.conflictingOption === undefined
                  ? "Taslak başka bir oturumda güncellendi. Güncel seçim gösteriliyor. Kontrol edip yeniden onayla."
                  : `Bu tarayıcıda ${String.fromCharCode(65 + draft.conflictingOption)} seçeneği bekliyordu. Sunucudaki taslak değişti. Seçimini kontrol edip onayla.`)}
                {draft.status === "failed" && (draft.backedUp
                  ? "Seçimin bu tarayıcıda bekliyor. Sunucuya kaydetmek için tekrar dene."
                  : "Taslak kaydedilemedi. Bu sekmeyi kapatmadan tekrar dene.")}
              </p>
              {draft.status === "failed" && <button className="button button-secondary" type="button" disabled={busy || offline} onClick={draft.retry}>Tekrar dene</button>}
              <button className="button button-primary" disabled={!canConfirm || offline || busy}>{busy ? "Kaydediliyor…" : session.answeredCount + 1 === session.questionCount ? "Kaydet ve teslim et" : "Kaydet ve ilerle"}<ArrowRight size={16} aria-hidden="true" /></button>
            </div>
          </form>
        ) : (
          <section className="content-panel question-panel finish-panel" aria-labelledby="finish-heading">
            <span className={`session-symbol${question ? " is-warning" : ""}`} aria-hidden="true">
              {question ? <TriangleAlert /> : <CheckCircle2 />}
            </span>
            <h2 id="finish-heading" ref={statusHeading} tabIndex={-1}>{question ? "Sınavı erken bitir?" : "Yanıtların kaydedildi"}</h2>
            <p className="muted">{question ? `${session.questionCount - session.answeredCount} sorunun yanıtını henüz onaylamadın. Sınavı gönderirsen bu sorular boş sayılır ve oturum kapanır.` : "Oturumu tamamlamak için sınavı gönder."}</p>
            <div className="question-actions">
              {question && <button className="button button-secondary" type="button" disabled={busy} onClick={() => setConfirmed(false)}>Sınava dön</button>}
              <button className="button button-primary" type="button" disabled={busy || offline || !canSubmit} onClick={submit}>{busy ? "Gönderiliyor…" : "Sınavı gönder"}<ArrowRight size={16} aria-hidden="true" /></button>
            </div>
          </section>
        )}

        <aside className="content-panel exam-guidance" aria-label="Sınav oturumu bilgisi">
          <h2>Oturum bilgisi</h2>
          <p><FileCheck2 size={17} aria-hidden="true" />Seçimin taslak olarak kaydedilir. Bir sonraki soruya geçtiğinde yanıtını değiştiremezsin.</p>
          <p><Hourglass size={17} aria-hidden="true" />Sınav listesine dönsen de süre işlemeye devam eder.</p>
          <p><ShieldCheck size={17} aria-hidden="true" />Sekmeyi gizlemen veya tam ekrandan çıkman eğitmenin incelemesi için kaydedilebilir.</p>
          {!fullscreen && typeof document !== "undefined" && document.fullscreenEnabled && <button className="button button-secondary" type="button" onClick={enterFullscreen}><Maximize size={16} aria-hidden="true" /> Tam ekran</button>}
          {question && !confirmed && (
            <button className="button finish-early" type="button" disabled={busy || offline} onClick={() => setConfirmed(true)}><Flag size={16} aria-hidden="true" />Sınavı bitir…</button>
          )}
        </aside>
      </div>
    </div>
  );
}
