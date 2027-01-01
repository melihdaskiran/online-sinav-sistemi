import { ClipboardCheck } from "lucide-react";
import type { ReportStatistics } from "./report-pdf";

type Question = ReportStatistics["questions"][number];
const ordinary = 4;

export function reviewPriority({ quality }: Question) {
  if (quality.code === "negative") return 0;
  if (quality.code === "weak") return 1;
  if (quality.code === "fair") return 2;
  return quality.difficultyNote ? 3 : ordinary;
}

export function commonGuidance(questions: Question[]) {
  const first = questions[0]?.quality;
  return (questions.length > 1 || first?.code === "adaptive") && questions.every(({ quality }) => quality.guidance === first.guidance)
    ? first.guidance : null;
}

export function QualitySummary({ questions, fixed, prioritized, onChange }: {
  questions: Question[];
  fixed: boolean;
  prioritized: boolean;
  onChange: (prioritized: boolean) => void;
}) {
  const assessed = questions.filter(question => question.discrimination !== null).length;
  const marked = questions.filter(question => reviewPriority(question) < ordinary).length;
  const guidance = commonGuidance(questions);
  return (
    <section className="quality-overview" aria-labelledby="quality-title">
      <div className="quality-heading">
        <h3 id="quality-title"><ClipboardCheck size={18} aria-hidden="true" />Soru kalitesi</h3>
        {marked > 0 && questions.some(question => reviewPriority(question) !== reviewPriority(questions[0])) && (
          <label>
            <input type="checkbox" checked={prioritized} onChange={event => onChange(event.target.checked)} />
            Öncelikli sorular başta
          </label>
        )}
      </div>
      {fixed && (
        <p>
          {marked > 0 && <strong>{marked} soru için inceleme önerildi. </strong>}
          {assessed > 0 ? `${assessed} sorunun ayırt ediciliği hesaplandı.`
            : "Bu sınavda ayırt edicilik hesaplanamadı."}
        </p>
      )}
      {guidance && <p>{guidance}</p>}
      {fixed && (
        <details>
          <summary>Ayırt edicilik nasıl yorumlanır?</summary>
          <p>Katsayı, bir sorudan alınan puanla diğer soruların toplam puanı arasındaki ilişkiyi gösterir. Hesaplama için en az iki soru, o soruyu içeren en az 20 tam oturum ve her iki puanda da değişkenlik gerekir.</p>
          <p>Katsayı negatifse önce cevap anahtarını kontrol edin. Pozitif bir katsayı yükseldikçe sorunun bu gruptaki ayırt ediciliği artar.</p>
          <p>Katsayı 0,30’dan düşükse soruyu incelemenizi öneririz. En az 20 yanıt varsa doğru yanıt oranı %10 veya daha düşük ya da %90 veya daha yüksek olan sorular da işaretlenir. Öneriler öğrenci notunu değiştirmez.</p>
        </details>
      )}
    </section>
  );
}
