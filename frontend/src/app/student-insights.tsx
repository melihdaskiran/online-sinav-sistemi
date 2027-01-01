"use client";

import { useMemo, useState } from "react";
import { ChartNoAxesCombined, ChevronLeft, ChevronRight, Info, Layers3 } from "lucide-react";
import { formatDate } from "./staff-ui";

type TopicScore = {
  topic: string;
  topicId: string | null;
  questionCount: number;
  answeredCount: number;
  correctCount: number;
};

export type StudentResult = {
  examId: string;
  sessionId: string;
  title: string;
  mode: "fixed" | "adaptive";
  score: number | null;
  correctCount: number | null;
  questionCount: number;
  completedAt: string;
  resultsPublishedAt: string | null;
  topics: TopicScore[] | null;
};

type PublishedResult = StudentResult & { score: number };
type TopicTotal = TopicScore & { key: string; lastExam: string };
const scoreFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
const dayFormat = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", timeZone: "Europe/Istanbul" });

function topicTotals(exams: PublishedResult[]) {
  const totals = new Map<string, TopicTotal>();
  for (const exam of exams) {
    for (const topic of exam.topics ?? []) {
      // Legacy exams have no catalog ID. Matching names may belong to different courses.
      const key = topic.topicId ?? JSON.stringify([exam.examId, topic.topic]);
      const prior = totals.get(key);
      totals.set(key, {
        key, topic: topic.topic, topicId: topic.topicId, lastExam: exam.title,
        questionCount: (prior?.questionCount ?? 0) + topic.questionCount,
        answeredCount: (prior?.answeredCount ?? 0) + topic.answeredCount,
        correctCount: (prior?.correctCount ?? 0) + topic.correctCount,
      });
    }
  }
  return [...totals.values()].filter(topic => topic.questionCount > 0)
    .sort((a, b) => a.correctCount / a.questionCount - b.correctCount / b.questionCount ||
      a.topic.localeCompare(b.topic, "tr"));
}

function ScoreChart({ exams, selected, onSelect }: {
  exams: PublishedResult[];
  selected?: PublishedResult;
  onSelect: (id: string) => void;
}) {
  const index = selected ? exams.indexOf(selected) : exams.length - 1;
  const current = exams[index];
  const start = Math.max(0, Math.min(index - 2, exams.length - 5));
  const visible = exams.slice(start, start + 5);
  const dates = visible.map(exam => dayFormat.format(new Date(exam.completedAt)));
  const useNumbers = new Set(dates).size < dates.length;
  return (
    <section className="content-panel score-history" aria-labelledby="score-history-title">
      <header className="insight-heading">
        <h2 id="score-history-title"><ChartNoAxesCombined size={20} aria-hidden="true" />Puan gelişimi</h2>
        {exams.length > 5 && (
          <div className="score-navigation">
            <button type="button" className="icon-button" aria-label="Önceki sınav" disabled={index === 0}
              onClick={() => onSelect(exams[index - 1].sessionId)}><ChevronLeft size={18} aria-hidden="true" /></button>
            <span>{index + 1} / {exams.length}</span>
            <button type="button" className="icon-button" aria-label="Sonraki sınav" disabled={index === exams.length - 1}
              onClick={() => onSelect(exams[index + 1].sessionId)}><ChevronRight size={18} aria-hidden="true" /></button>
          </div>
        )}
      </header>
      <div className="score-readout" aria-live="polite" aria-atomic="true">
        <div>
          <h3>{current.title}</h3>
          <time dateTime={current.completedAt}>{formatDate(current.completedAt)}</time>
        </div>
        <span><strong>{scoreFormat.format(current.score)}</strong> / 100</span>
      </div>
      <div className="score-plot" role="group" aria-label="Tamamlanma sırasına göre sınav puanları">
        {[100, 75, 50, 25, 0].map(tick => (
          <span key={tick} className="score-gridline" aria-hidden="true" style={{ bottom: tick + "%" }}>{tick}</span>
        ))}
        {visible.map((exam, offset) => {
          const label = `${exam.title}, ${formatDate(exam.completedAt)}, ${scoreFormat.format(exam.score)} puan`;
          return (
            <button key={exam.sessionId} type="button" title={label}
              aria-pressed={exam === selected} data-current={exam === current} onClick={() => onSelect(exam.sessionId)}>
              <span className="sr-only">{exam.title}, {formatDate(exam.completedAt)}, </span>
              <span className="score-column" style={{ height: exam.score + "%" }}>
                <strong>{scoreFormat.format(exam.score)}<span className="sr-only"> puan</span></strong>
              </span>
              <span className="score-caption">{useNumbers ? `${start + offset + 1}. sınav` : dates[offset]}</span>
            </button>
          );
        })}
      </div>
      <p className="insight-hint">{exams.length === 1
        ? "İkinci sonucun yayımlandığında puanlarını karşılaştırabilirsin."
        : "Konu dağılımını görmek için bir sınav seç."}</p>
    </section>
  );
}

export function StudentInsights({ results }: { results: StudentResult[] }) {
  const [sessionId, setSessionId] = useState("");
  const exams = useMemo(() => results
    .filter((result): result is PublishedResult => Boolean(result.resultsPublishedAt) && result.score !== null)
    .sort((a, b) => Date.parse(a.completedAt) - Date.parse(b.completedAt)), [results]);
  const selected = exams.find(exam => exam.sessionId === sessionId);
  const topics = useMemo(() => topicTotals(selected ? [selected] : exams), [selected, exams]);

  if (!exams.length) {
    return <p className="insights-pending"><Info size={17} aria-hidden="true" />Sonuçların yayımlandığında puan gelişimini ve konu performansını burada görebilirsin.</p>;
  }

  return (
    <>
      <div className="student-insights">
        <ScoreChart exams={exams} selected={selected} onSelect={setSessionId} />
        <section className="content-panel topic-performance" aria-labelledby="topic-performance-title">
          <header className="insight-heading">
            <h2 id="topic-performance-title"><Layers3 size={20} aria-hidden="true" />Konu performansı</h2>
          </header>
          <label className="field">
            <span className="sr-only">Konu performansı için sınav</span>
            <select value={selected?.sessionId ?? ""} onChange={event => setSessionId(event.target.value)}>
              <option value="">Tüm yayımlanan sınavlar</option>
              {[...exams].reverse().map(exam => (
                <option key={exam.sessionId} value={exam.sessionId}>{exam.title} · {formatDate(exam.completedAt)}</option>
              ))}
            </select>
          </label>
          {topics.length > 0 ? (
            <>
              <p className="insight-hint">Başarı, doğru sayısının tüm sorulara oranıdır. {topics.length > 1 && "Düşük oranlar önce gösterilir."}</p>
              <ul className="topic-scores" aria-label="Konu başarı oranları" tabIndex={0}>
                {topics.map(topic => (
                  <li key={topic.key}>
                    <div>
                      <strong>{topic.topic}</strong>
                      <b>%{scoreFormat.format(100 * topic.correctCount / topic.questionCount)}</b>
                    </div>
                    {!selected && exams.length > 1 && <small>Son sınav · {topic.lastExam}</small>}
                    <meter min={0} max={topic.questionCount} value={topic.correctCount} aria-label={`${topic.topic} doğru sayısı`} />
                    <p>{topic.questionCount} soru · {topic.correctCount} doğru · {topic.answeredCount - topic.correctCount} yanlış · {topic.questionCount - topic.answeredCount} boş</p>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="insight-hint">Bu sonuçlar için konu bilgisi bulunmuyor.</p>}
        </section>
      </div>
      {exams.some(exam => exam.mode === "adaptive") && (
        <p className="insights-pending"><Info size={17} aria-hidden="true" />Adaptif sınavlarda soru setleri ve zorluk düzeyleri değişebilir. Puan farkı tek başına gelişimi göstermez.</p>
      )}
    </>
  );
}
