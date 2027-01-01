import type { ContentTable, TableCell, TDocumentDefinitions } from "pdfmake/interfaces";
import { formatDate } from "./staff-ui";
import { commonGuidance } from "./question-quality";

export type ReportStatistics = {
  resultsPublishedAt: string | null;
  assignedCount: number;
  absentCount: number | null;
  participationRate: number | null;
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
    discrimination: number | null;
    discriminationSampleSize: number | null;
    quality: {
      code: "negative" | "weak" | "fair" | "good" | "strong" | "insufficient" | "no_variance" | "single" | "adaptive";
      label: string;
      guidance: string;
      difficultyNote: string | null;
    };
  }[];
};

const formatNumber = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 3 });

function number(value: number | null, suffix = "") {
  return value === null ? "—" : `${formatNumber.format(value)}${suffix}`;
}

function reportTable(headings: string[], rows: TableCell[][], widths: (string | number)[], keepRowsTogether = true): ContentTable {
  return {
    layout: "lightHorizontalLines",
    table: {
      headerRows: 1,
      dontBreakRows: keepRowsTogether,
      widths,
      body: [headings.map(text => ({ text, bold: true, color: "#233d69", fillColor: "#eef3fa" })), ...rows],
    },
  };
}

function documentDefinition(title: string, fixed: boolean, report: ReportStatistics): TDocumentDefinitions {
  const shared = commonGuidance(report.questions);
  // A very tall multiline prompt can exceed the printable height of one page.
  const keepRowsTogether = report.questions.every(({ prompt }) => prompt.split(/\r\n?|\n/).length <= 10);
  const questionHeadings = ["Soru ve değerlendirme", "Yanıt", "Doğru yanıt", "Ort. süre"];
  if (fixed) questionHeadings.push("Ayırt edicilik", "Örneklem");
  const questions = report.questions.map(question => {
    const { label, guidance, difficultyNote } = question.quality;
    const row: TableCell[] = [{
      stack: [
        { text: question.prompt },
        { text: label, bold: true, fontSize: 9, color: "#494092", margin: [0, 4, 0, 1] },
        ...(!shared ? [{ text: guidance, fontSize: 9, color: "#424e63" }] : []),
        ...(difficultyNote ? [{ text: difficultyNote, fontSize: 9, color: "#804800" }] : []),
      ],
    }, number(question.answeredCount),
      question.correctRate === null ? "—" : `%${number(question.correctRate * 100)}`, number(question.averageSeconds, " sn")];
    if (fixed) row.push(number(question.discrimination), number(question.discriminationSampleSize));
    return row;
  });

  return {
    language: "tr-TR",
    info: { title: `${title} – Sınav raporu` },
    pageSize: "A4",
    pageMargins: [42, 44, 42, 42],
    defaultStyle: { font: "Roboto", fontSize: 10, color: "#172640", lineHeight: 1.2 },
    styles: {
      title: { fontSize: 23, bold: true, margin: [0, 0, 0, 6] },
      section: { fontSize: 13, bold: true, margin: [0, 16, 0, 6] },
      note: { color: "#424e63", fontSize: 9, margin: [0, 6, 0, 0] },
    },
    footer: (page, pages) => ({ text: `${page} / ${pages}`, alignment: "right", margin: [42, 8, 42, 0], fontSize: 9 }),
    content: [
      { text: "Sınav raporu", style: "title" },
      { text: title, bold: true, fontSize: 14 },
      { text: `${fixed ? "Sabit sınav" : "Adaptif sınav"} · ${report.resultsPublishedAt ? `Sonuç yayımı ${formatDate(report.resultsPublishedAt)}` : "Sonuçlar henüz yayımlanmadı"}`, style: "note" },
      { text: "Sınav özeti", style: "section" },
      reportTable(["Gösterge", "Değer"], [
        ["Atanan öğrenci", number(report.assignedCount)],
        ["Katılmayan öğrenci", number(report.absentCount)],
        ["Katılım oranı", report.participationRate === null ? "—" : `%${number(report.participationRate * 100)}`],
        ["Başlatılan oturum", number(report.attemptCount)],
        ["Tamamlanan oturum", number(report.completedCount)],
        ["Ortalama puan", number(report.mean)],
        ["Medyan puan", number(report.median)],
        ["Standart sapma", number(report.stdDev)],
      ], ["*", 110]),
      { text: "Puan dağılımı", style: "section" },
      report.completedCount
        ? reportTable(["Puan aralığı", "Öğrenci"], report.distribution.map(bucket => [bucket.label, number(bucket.count)]), ["*", 110])
        : { text: "Tamamlanan oturum yok.", style: "note" },
      { text: "Soru istatistikleri", style: "section" },
      ...(shared ? [{ text: shared, style: "note" }] : []),
      questions.length
        ? reportTable(questionHeadings, questions, fixed ? ["*", 42, 58, 53, 62, 50] : ["*", 48, 66, 59], keepRowsTogether)
        : { text: "Soru istatistiği yok.", style: "note" },
      { text: fixed
          ? "Ayırt edicilik için en az iki soru, 20 tam oturum ve yeterli puan değişkenliği gerekir. Öneriler öğrenci notunu değiştirmez."
          : "Adaptif sınavda öğrenciler farklı sorular görebilir. Puanları yorumlarken soru dağılımını dikkate alın.", style: "note" },
    ],
  };
}

export async function renderReportPdf(title: string, fixed: boolean, report: ReportStatistics): Promise<Blob> {
  const [{ default: pdfMake }, { default: files }] = await Promise.all([
    import("pdfmake/build/pdfmake.min"), import("pdfmake/build/vfs_fonts"),
  ]);
  const stream = pdfMake.createPdf(documentDefinition(title, fixed, report), {}, {
    Roboto: { normal: "Roboto-Regular.ttf", bold: "Roboto-Medium.ttf" },
  }, files).getStream();

  return new Promise((resolve, reject) => {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    stream.on("data", (chunk: Uint8Array) => { chunks.push(new Uint8Array(chunk)); });
    stream.once("error", reject);
    stream.once("end", () => resolve(new Blob(chunks, { type: "application/pdf" })));
    stream.end();
  });
}
