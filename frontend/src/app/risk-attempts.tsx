import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { api, errorMessage } from "./api";
import { MutationFeedback, searchText, type FormState } from "./staff-ui";

const statusLabels = { active: "Sürüyor", submitted: "Teslim edildi", expired: "Süre doldu", cancelled: "İptal edildi" };
const reviewLabels = { pending: "Bekliyor", reviewed: "İncelendi" };
const outcomeLabels = {
  no_action: "İşlem gerekmiyor",
  technical_issue: "Teknik sorun",
  follow_up: "Ek inceleme gerekli",
};
const eventLabels: Record<string, { name: string; description: string }> = {
  tab_hidden: { name: "Sekmenin gizlenmesi", description: "Sekme görünürlüğü kayboldu" },
  fullscreen_exit: { name: "Tam ekrandan çıkış", description: "Tam ekrandan çıkıldı" },
  connection_restored: { name: "Bağlantı (teknik olay)", description: "Bağlantı yeniden kuruldu" },
  parallel_login: { name: "Eşzamanlı giriş", description: "İki etkin giriş oturumu" },
};
const eventTime = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "Europe/Istanbul",
});
const levels = { easy: "Kolay", medium: "Orta", hard: "Zor" };
const batchSize = 20;

export type RiskAttempt = {
  id: string;
  studentName: string;
  status: keyof typeof statusLabels;
  riskScore: number;
  reviewStatus: keyof typeof reviewLabels;
  reviewOutcome?: keyof typeof outcomeLabels | null;
  reviewReason?: string | null;
  reviewedAt?: string | null;
  events: { id: string; type: string; at: string }[];
  riskFactors: { type: string; count: number; weight: number }[];
  selectionSteps: {
    position: number;
    topic: string;
    targetDifficulty: keyof typeof levels;
    selectedDifficulty: keyof typeof levels;
    correct: boolean | null;
  }[];
};

function RiskDetails({ attempt }: { attempt: RiskAttempt }) {
  const total = attempt.riskFactors.reduce((sum, factor) => sum + factor.count * factor.weight, 0);
  return (
    <details>
      <summary>{attempt.events.length} olay · Risk hesabı<span className="sr-only"> · {attempt.studentName}</span></summary>
      <div className="mb-3 rounded-lg bg-secondary p-3">
        <dl className="grid gap-2">
          {attempt.riskFactors.map(({ type, count, weight }) => (
            <div className="flex flex-wrap justify-between gap-x-3" key={type}>
              <dt>{eventLabels[type]?.name ?? type}</dt>
              <dd className="font-semibold tabular-nums">{count} × {weight} = {count * weight} puan</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 border-t border-input pt-2">
          {total > attempt.riskScore
            ? `Toplam ${total} puan. Üst sınır uygulandığında risk puanı ${attempt.riskScore}.`
            : `Toplam ${attempt.riskScore} / 100`}
        </p>
      </div>
      <h4 className="font-semibold">Olay zaman çizelgesi</h4>
      <ul>
        {attempt.events.map(event => (
          <li key={event.id}>
            {eventLabels[event.type]?.description ?? event.type} ·{" "}
            <time className="muted" dateTime={event.at}>{eventTime.format(new Date(event.at))}</time>
          </li>
        ))}
      </ul>
    </details>
  );
}

function SelectionDetails({ attempt }: { attempt: RiskAttempt }) {
  return (
    <details>
      <summary>
        Adaptif soru seçimi · {attempt.selectionSteps.length} soru
        <span className="sr-only"> · {attempt.studentName}</span>
      </summary>
      <p className="muted">İlk hedef orta düzeydir. Sonraki hedef, seçilen sorunun zorluğuna ve verilen cevaba göre belirlenir.</p>
      <ol className="divide-y divide-border marker:font-semibold">
        {attempt.selectionSteps.map(step => (
          <li key={step.position} value={step.position} className="py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <strong>{step.topic}</strong>
              <Badge variant={step.correct ? "success" : "secondary"}>
                {step.correct === null ? "Yanıtsız" : step.correct ? "Doğru" : "Yanlış"}
              </Badge>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3">
              <span>Hedef {levels[step.targetDifficulty]}</span>
              <span className="font-semibold">Seçilen {levels[step.selectedDifficulty]}</span>
            </div>
            {step.targetDifficulty !== step.selectedDifficulty && (
              <p className="mt-1 text-accent-foreground">Bu konuda hedef düzeyde soru kalmadığı için en yakın düzey seçildi.</p>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function RiskAttempts({ attempts, reload }: { attempts: RiskAttempt[]; reload: () => void }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [review, setReview] = useState("all");
  const [scoredOnly, setScoredOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(batchSize);
  const [formState, setFormState] = useState<FormState>({});
  const [reviewing, setReviewing] = useState<RiskAttempt | null>(null);
  const [reviewForm, setReviewForm] = useState<FormState>({});
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const count = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const nextEntryIndex = useRef<number | null>(null);
  const term = searchText(query.trim());
  const filtered = Boolean(term || status !== "all" || review !== "all" || scoredOnly);
  const matches = attempts
    .filter(attempt => searchText(attempt.studentName).includes(term)
      && (status === "all" || attempt.status === status)
      && (review === "all" || attempt.reviewStatus === review || attempt.reviewOutcome === review)
      && (!scoredOnly || attempt.riskScore > 0))
    .sort((first, second) => Number(first.reviewStatus === "reviewed") - Number(second.reviewStatus === "reviewed")
      || second.riskScore - first.riskScore);

  useEffect(() => {
    if (nextEntryIndex.current === null) return;
    list.current?.children.item(nextEntryIndex.current)?.querySelector("h3")?.focus();
    nextEntryIndex.current = null;
  }, [visibleCount]);

  function clearFilters() {
    setQuery("");
    setStatus("all");
    setReview("all");
    setScoredOnly(false);
    setVisibleCount(batchSize);
    search.current?.focus();
  }

  async function reopenReview(attempt: RiskAttempt, trigger: HTMLButtonElement) {
    if (formState.pending) return;
    if (attempt.reviewOutcome && !window.confirm("İnceleme yeniden açılsın mı? Önceki karar ve gerekçe temizlenecek.")) return;
    setFormState({ pending: true });
    try {
      await api<void>(`/sessions/${encodeURIComponent(attempt.id)}/review`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "pending", expectedStatus: attempt.reviewStatus, expectedReviewedAt: attempt.reviewedAt ?? null,
        }),
      });
      if (document.activeElement === trigger) count.current?.focus();
      setFormState({ success: "İnceleme yeniden açıldı." });
      reload();
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  function openReview(attempt: RiskAttempt, trigger: HTMLButtonElement) {
    if (formState.pending) return;
    reviewTrigger.current = trigger;
    setReviewForm({});
    setFormState({});
    setReviewing(attempt);
  }

  async function saveReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewing || reviewForm.pending) return;
    const fields = new FormData(event.currentTarget);
    const outcome = String(fields.get("outcome") ?? "");
    const reason = String(fields.get("reason") ?? "").trim();
    if (reason.length < 3) {
      setReviewForm({ error: "Gerekçe en az 3 karakter olmalıdır." });
      return;
    }
    setReviewForm({ pending: true });
    try {
      await api<void>(`/sessions/${encodeURIComponent(reviewing.id)}/review`, {
        method: "PATCH",
        body: JSON.stringify({
          status: "reviewed", outcome, reason,
          expectedStatus: reviewing.reviewStatus, expectedReviewedAt: reviewing.reviewedAt ?? null,
        }),
      });
      reviewTrigger.current = null;
      setReviewing(null);
      setFormState({ success: "İnceleme tamamlandı." });
      reload();
    } catch (error) {
      setReviewForm({ error: errorMessage(error) });
      reload();
    }
  }

  async function cancelAttempt(attempt: RiskAttempt) {
    if (formState.pending || attempt.status !== "active") return;
    if (!window.confirm(`${attempt.studentName} adlı öğrencinin oturumu iptal edilsin mi? Bu oturum kapatılır ve puanlanmaz.`)) return;
    setFormState({ pending: true });
    try {
      await api<void>(`/sessions/${encodeURIComponent(attempt.id)}/cancel`, { method: "POST" });
      count.current?.focus();
      setFormState({ success: "Öğrencinin sınav oturumu iptal edildi." });
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    } finally {
      reload();
    }
  }

  if (!attempts.length) return <p className="empty-state">Bu sınav için henüz oturum bulunmuyor.</p>;

  return (
    <div className="risk-review">
      <div className="risk-filters">
        <label className="field">
          <span>Öğrenci ara</span>
          <Input ref={search} type="search" value={query} onChange={event => {
            setQuery(event.currentTarget.value);
            setVisibleCount(batchSize);
          }} />
        </label>
        <label className="field">
          <span>Oturum durumu</span>
          <select value={status} onChange={event => {
            setStatus(event.currentTarget.value);
            setVisibleCount(batchSize);
          }}>
            <option value="all">Tüm oturum durumları</option>
            {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="field">
          <span>İnceleme durumu</span>
          <select value={review} onChange={event => {
            setReview(event.currentTarget.value);
            setVisibleCount(batchSize);
          }}>
            <option value="all">Tüm durumlar</option>
            <option value="pending">Bekliyor</option>
            <option value="reviewed">İncelendi</option>
            {Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="risk-scored-filter">
          <input type="checkbox" checked={scoredOnly} onChange={event => {
            setScoredOnly(event.currentTarget.checked);
            setVisibleCount(batchSize);
          }} />
          Risk puanı olanlar
        </label>
      </div>
      <div className="risk-results">
        <p ref={count} tabIndex={-1} className="muted exam-list-count" role="status">
          {attempts.length} oturumdan {matches.length} eşleşme · {Math.min(visibleCount, matches.length)} gösteriliyor
        </p>
        {filtered && <Button variant="ghost" size="compact" onClick={clearFilters}>Filtreleri temizle</Button>}
      </div>
      <MutationFeedback state={formState} />
      {matches.length ? (
        <ul ref={list} className="risk-attempt-list" role="list" aria-label="Sınav oturumları">
          {matches.slice(0, visibleCount).map(attempt => (
            <li className="risk-attempt" key={attempt.id}>
              <header>
                <h3 tabIndex={-1}>{attempt.studentName}</h3>
                <Badge>Risk {attempt.riskScore} / 100</Badge>
              </header>
              <p className="muted">
                {statusLabels[attempt.status]} · {attempt.reviewOutcome ? outcomeLabels[attempt.reviewOutcome] : reviewLabels[attempt.reviewStatus]}
              </p>
              {attempt.reviewReason && (
                <div className="risk-private-review">
                  <p className="break-words whitespace-pre-wrap">{attempt.reviewReason}</p>
                  {attempt.reviewedAt && <time className="muted" dateTime={attempt.reviewedAt}>{eventTime.format(new Date(attempt.reviewedAt))}</time>}
                </div>
              )}
              {attempt.events.length ? <RiskDetails attempt={attempt} /> : <p className="muted">Olay kaydı yok</p>}
              {attempt.selectionSteps.length > 0 && <SelectionDetails attempt={attempt} />}
              <div className="button-row">
                <Button
                  variant="outline"
                  aria-disabled={formState.pending}
                  className="aria-disabled:opacity-60"
                  onClick={event => openReview(attempt, event.currentTarget)}
                >
                  {attempt.reviewStatus === "reviewed" ? "Kararı düzenle" : "İncelemeyi tamamla"}
                  <span className="sr-only"> · {attempt.studentName}</span>
                </Button>
                {attempt.reviewStatus === "reviewed" && (
                  <Button variant="ghost" aria-disabled={formState.pending}
                    onClick={event => void reopenReview(attempt, event.currentTarget)}>
                    Yeniden aç<span className="sr-only"> · {attempt.studentName}</span>
                  </Button>
                )}
                {attempt.status === "active" && (
                  <Button variant="outline" disabled={formState.pending} onClick={() => void cancelAttempt(attempt)}>
                    Oturumu iptal et<span className="sr-only"> · {attempt.studentName}</span>
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="empty-state">Filtrelere uyan oturum bulunamadı.</p>}
      {matches.length > visibleCount && (
        <Button className="justify-self-start" variant="outline" onClick={() => {
          nextEntryIndex.current = visibleCount;
          setVisibleCount(visibleCount + batchSize);
        }}>
          {Math.min(batchSize, matches.length - visibleCount)} oturum daha göster
        </Button>
      )}
      <Dialog.Root open={Boolean(reviewing)} onOpenChange={(open) => {
        if (!open && !reviewForm.pending) setReviewing(null);
      }}>
        <Dialog.Portal>
          <Dialog.Overlay className="admin-backdrop risk-private-review" />
          <Dialog.Content className="content-panel admin-dialog risk-private-review"
            onPointerDownOutside={event => event.preventDefault()}
            onCloseAutoFocus={event => {
              event.preventDefault();
              if (reviewTrigger.current?.isConnected) reviewTrigger.current.focus();
              else count.current?.focus();
            }}>
            {reviewing && (
              <>
                <Dialog.Title>İnceleme sonucu</Dialog.Title>
                <Dialog.Description>{reviewing.studentName} · Risk {reviewing.riskScore} / 100</Dialog.Description>
                <form className="form-grid" onSubmit={saveReview}>
                  <label className="field">
                    <span>Karar</span>
                    <select name="outcome" defaultValue={reviewing.reviewOutcome ?? ""} required disabled={reviewForm.pending}>
                      <option value="">Karar seç</option>
                      {Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <label className="field">
                    <span>Gerekçe</span>
                    <textarea name="reason" defaultValue={reviewing.reviewReason ?? ""} minLength={3} maxLength={1000}
                      rows={4} required disabled={reviewForm.pending} />
                  </label>
                  <MutationFeedback state={reviewForm} />
                  <div className="button-row">
                    <Dialog.Close asChild><Button variant="outline" disabled={reviewForm.pending}>Vazgeç</Button></Dialog.Close>
                    <Button type="submit" disabled={reviewForm.pending}>Kararı kaydet</Button>
                  </div>
                </form>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
