import { api } from "./api";

export function headerName(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ı", "i").replace(/[^a-z]/g, "");
}

export function spreadsheetCells(text: string): string[][] {
  if (text.length > 100_000) throw new Error("Bir defada en fazla 100 satır yapıştırın.");
  const records: string[][] = [];
  let row: string[] = [];
  let value = "";
  let inQuotes = false;
  let afterQuote = false;

  function finishCell() {
    row.push(value);
    value = "";
    afterQuote = false;
  }

  function finishRow() {
    finishCell();
    if (row.some(cell => cell.trim() !== "")) records.push(row);
    row = [];
  }

  const source = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (inQuotes) {
      if (character === '"' && source[index + 1] === '"') {
        value += '"';
        index++;
      } else if (character === '"') {
        inQuotes = false;
        afterQuote = true;
      } else {
        value += character;
      }
      continue;
    }

    if (character === "\t") {
      finishCell();
    } else if (character === "\n" || character === "\r") {
      finishRow();
      if (character === "\r" && source[index + 1] === "\n") index++;
    } else if (afterQuote) {
      throw new Error("Hücre biçimi okunamadı. Excel satırlarını tekrar kopyalayın.");
    } else if (character === '"' && value.length === 0) {
      inQuotes = true;
    } else {
      value += character;
    }
  }
  if (inQuotes) throw new Error("Kapanmamış bir tırnak var. Excel satırlarını tekrar kopyalayın.");
  finishRow();

  return records;
}

function excelData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Dosya açılamadı."));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}

export async function readExcel(selected: File): Promise<string[][]> {
  if (!/\.xlsx$/i.test(selected.name) || selected.size > 1024 * 1024)
    throw new Error("En fazla 1 MB boyutunda bir .xlsx dosyası seçin.");
  const sheet = await api<{rows: string[][]}>("/roster/read-xlsx", {
    method: "POST", body: JSON.stringify({ data: await excelData(selected) }),
  });
  return sheet.rows;
}
