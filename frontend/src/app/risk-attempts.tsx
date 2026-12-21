import { useEffect, useRef, useState } from "react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { api, errorMessage } from "./api";
import { MutationFeedback, searchText, type FormState } from "./staff-ui";

const statusLabels = { active: "Sürüyor", submitted: "Teslim edildi", expired: "Süre doldu", cancelled: "İptal edildi" };
const reviewLabels = { pending: "Bekliyor", reviewed: "İncelendi" };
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
  const search = useRef<HTMLInputElement>(null);
  const count = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const nextEntryIndex = useRef<number | null>(null);
  const term = searchText(query.trim());
  const filtered = Boolean(term || status !== "all" || review !== "all" || scoredOnly);
  const matches = attempts
    .filter(attempt => searchText(attempt.studentName).includes(term)
      && (status === "all" || attempt.status === status)
      && (review === "all" || attempt.reviewStatus === review)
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

  async function changeReview(attempt: RiskAttempt, trigger: HTMLButtonElement) {
    if (formState.pending) return;
    const status = attempt.reviewStatus === "reviewed" ? "pending" : "reviewed";
    setFormState({ pending: true });
    try {
      await api<void>(`/sessions/${encodeURIComponent(attempt.id)}/review`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      if (document.activeElement === trigger) count.current?.focus();
      setFormState({ success: status === "reviewed" ? "İnceleme tamamlandı." : "İnceleme yeniden açıldı." });
      reload();
    } catch (error) {
      setFormState({ error: errorMessage(error) });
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
              <p className="muted">{statusLabels[attempt.status]} · {reviewLabels[attempt.reviewStatus]}</p>
              {attempt.events.length ? <RiskDetails attempt={attempt} /> : <p className="muted">Olay kaydı yok</p>}
              {attempt.selectionSteps.length > 0 && <SelectionDetails attempt={attempt} />}
              <div className="button-row">
                <Button
                  variant="outline"
                  aria-disabled={formState.pending}
                  className="aria-disabled:opacity-60"
                  onClick={event => void changeReview(attempt, event.currentTarget)}
                >
                  {attempt.reviewStatus === "reviewed" ? "Yeniden aç" : "İncelemeyi tamamla"}
                  <span className="sr-only"> · {attempt.studentName}</span>
                </Button>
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
    </div>
  );
}
