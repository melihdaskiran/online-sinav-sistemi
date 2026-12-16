import { useEffect, useRef, useState } from "react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { api, errorMessage } from "./api";
import { formatDate, MutationFeedback, searchText, type FormState } from "./staff-ui";

const statusLabels = { active: "Sürüyor", submitted: "Teslim edildi", expired: "Süre doldu" };
const reviewLabels = { pending: "Bekliyor", reviewed: "İncelendi" };
const eventLabels: Record<string, string> = {
  tab_hidden: "Sekme görünürlüğü kayboldu",
  fullscreen_exit: "Tam ekrandan çıkıldı",
  connection_restored: "Bağlantı yeniden kuruldu",
  parallel_login: "İki etkin giriş oturumu",
};
const batchSize = 20;

export type RiskAttempt = {
  id: string;
  studentName: string;
  status: keyof typeof statusLabels;
  riskScore: number;
  reviewStatus: keyof typeof reviewLabels;
  events: { id: string; type: string; at: string }[];
};

export function RiskAttempts({ attempts, reload }: { attempts: RiskAttempt[]; reload: () => void }) {
  const [query, setQuery] = useState("");
  const [review, setReview] = useState("all");
  const [scoredOnly, setScoredOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(batchSize);
  const [formState, setFormState] = useState<FormState>({});
  const search = useRef<HTMLInputElement>(null);
  const count = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const nextEntryIndex = useRef<number | null>(null);
  const term = searchText(query.trim());
  const filtered = Boolean(term || review !== "all" || scoredOnly);
  const matches = attempts
    .filter(attempt => searchText(attempt.studentName).includes(term)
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
              {attempt.events.length ? (
                <details>
                  <summary>{attempt.events.length} olay<span className="sr-only"> · {attempt.studentName}</span></summary>
                  <ul>
                    {attempt.events.map(event => (
                      <li key={event.id}>
                        {eventLabels[event.type] ?? event.type} · <time dateTime={event.at}>{formatDate(event.at)}</time>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : <p className="muted">Olay kaydı yok</p>}
              <Button
                variant="outline"
                aria-disabled={formState.pending}
                className="aria-disabled:opacity-60"
                onClick={event => void changeReview(attempt, event.currentTarget)}
              >
                {attempt.reviewStatus === "reviewed" ? "Yeniden aç" : "İncelemeyi tamamla"}
                <span className="sr-only"> · {attempt.studentName}</span>
              </Button>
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
