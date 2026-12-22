"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ClipboardList, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { api, errorMessage } from "./api";
import { MutationFeedback, Panel, type FormState } from "./staff-ui";
import "./bulk-student-import.css";

type StudentFields = { name: string; email: string; password: string };
type StudentRow = StudentFields & { id: number };

const maximumRows = 100;
const emptyFields: StudentFields = { name: "", email: "", password: "" };
const columns = [
  { key: "name", label: "Ad soyad", type: "text", min: 2, max: 120 },
  { key: "email", label: "E-posta", type: "email", min: 1, max: 254 },
  { key: "password", label: "Parola", type: "password", min: 14, max: 256 },
] as const;
const headerAliases = {
  name: ["adsoyad", "adisoyadi", "advesoyad", "adivesoyadi", "fullname", "name"],
  email: ["eposta", "epostaadresi", "email", "emailaddress", "mail"],
  password: ["parola", "sifre", "ilkparola", "password", "initialpassword"],
};

function headerName(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ı", "i").replace(/[^a-z]/g, "");
}

function readSpreadsheet(text: string): StudentFields[] {
  if (text.length > 100_000) throw new Error("Bir defada en fazla 100 öğrencinin üç sütununu yapıştırın.");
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
      throw new Error("Hücre biçimi okunamadı. Excel’den üç sütunu tekrar kopyalayın.");
    } else if (character === '"' && value.length === 0) {
      inQuotes = true;
    } else {
      value += character;
    }
  }
  if (inQuotes) throw new Error("Kapanmamış bir tırnak var. Excel’den üç sütunu tekrar kopyalayın.");
  finishRow();

  const header = (records[0] ?? []).map(headerName);
  const positions = columns.map(({ key }) => header.findIndex(value => headerAliases[key].includes(value)));
  const hasHeader = header.length === columns.length && positions.every(index => index >= 0);
  if (hasHeader) {
    records.shift();
  } else if (positions.filter(index => index >= 0).length >= 2) {
    throw new Error("Başlıkta Ad soyad, E-posta ve Parola sütunlarını birer kez kullanın.");
  }
  if (records.length < 1 || records.length > maximumRows) {
    throw new Error("Önizleme için 1 ile 100 öğrenci satırı yapıştırın.");
  }

  return records.map((cells, index) => {
    if (cells.length !== columns.length) {
      throw new Error((index + 1) + ". satırda Excel’den Ad soyad, E-posta ve Parola sütunlarını birlikte kopyalayın.");
    }
    const [name, email, password] = hasHeader ? positions.map(position => cells[position]) : cells;
    if (!hasHeader && !email.includes("@") && password.includes("@")) {
      throw new Error((index + 1) + ". satırda sütun sırasını kontrol edin. Başlıksız listede e-posta ikinci sütunda olmalı.");
    }
    if (/[\r\n]/.test(password)) {
      throw new Error((index + 1) + ". satırdaki parola tek satır olmalıdır.");
    }
    return { name: name.trim(), email: email.trim(), password };
  });
}

export function BulkStudentImport({ onImported }: { onImported: () => void }) {
  const nextId = useRef(1);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<StudentRow[]>([]);
  const [form, setForm] = useState<FormState>({});
  const [notice, setNotice] = useState<FormState>({});
  const [preview, setPreview] = useState("");

  function createRow(fields = emptyFields): StudentRow {
    return { ...fields, id: nextId.current++ };
  }

  function close() {
    setOpen(false);
    setRows([]);
    setForm({});
    setPreview("");
  }

  function changeOpen(next: boolean) {
    if (form.pending) return;
    if (next) {
      setNotice({});
      setRows([createRow()]);
      setOpen(true);
    } else {
      close();
    }
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    event.preventDefault();
    if (form.pending) return;
    try {
      const pasted = readSpreadsheet(event.clipboardData.getData("text/plain"));
      const filled = rows.filter(row => row.name || row.email || row.password);
      if (filled.length + pasted.length > maximumRows) {
        throw new Error("Tablo en fazla 100 öğrenci alır. Yeni satırlar için önce tablodaki satırları azaltın.");
      }
      setRows([...filled, ...pasted.map(fields => createRow(fields))]);
      setForm({});
      setPreview(pasted.length + " satır önizlemeye alındı.");
    } catch (error) {
      setForm({ error: errorMessage(error) });
    }
  }

  function changeCell(id: number, key: keyof StudentFields, value: string) {
    setRows(current => current.map(row => row.id === id ? { ...row, [key]: value } : row));
    setForm({});
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.pending || rows.length === 0) return;
    const students = rows.map(({ name, email, password }) => ({ name: name.trim(), email: email.trim(), password }));
    const emails = new Map<string, number>();
    for (const [index, student] of students.entries()) {
      const rowNumber = index + 1;
      if (student.name.length < 2) {
        setForm({ error: rowNumber + ". satırda ad soyad en az iki karakter olmalıdır." });
        return;
      }
      if (student.password.trim() === "") {
        setForm({ error: rowNumber + ". satırdaki parola boşluklardan oluşamaz." });
        return;
      }
      const email = student.email.toLowerCase();
      const firstRow = emails.get(email);
      if (firstRow !== undefined) {
        setForm({ error: rowNumber + ". satırdaki e-posta " + firstRow + ". satırda da bulunuyor." });
        return;
      }
      emails.set(email, rowNumber);
    }

    setForm({ pending: true });
    try {
      const response = await api<{ createdCount: number }>("/users/students/bulk", {
        method: "POST",
        body: JSON.stringify({ students }),
      });
      close();
      setNotice({ success: response.createdCount + " öğrenci hesabı oluşturuldu." });
      onImported();
    } catch (error) {
      setForm({ error: errorMessage(error) });
    }
  }

  return (
    <Panel title="Toplu öğrenci ekle" titleId="bulk-student-heading">
      <div className="form-grid">
        <p className="muted">Excel’den öğrenci listesini yapıştırın veya satırları elle girin.</p>
        <MutationFeedback state={notice} />
        <Dialog.Root open={open} onOpenChange={changeOpen}>
          <Dialog.Trigger asChild>
            <button className="button button-secondary" type="button">
              <ClipboardList size={17} aria-hidden="true" /> Öğrenci tablosunu aç
            </button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="admin-backdrop" />
            <Dialog.Content className="content-panel admin-dialog bulk-student-dialog"
              onPointerDownOutside={event => event.preventDefault()}>
              <header className="panel-title">
                <Dialog.Title>Toplu öğrenci ekle</Dialog.Title>
                <Dialog.Description>
                  Excel’de Ad soyad, E-posta ve Parola sütunlarını kopyalayın. Kaydetmeden önce en fazla 100 satırı düzenleyebilirsiniz.
                </Dialog.Description>
              </header>
              <label className="field bulk-student-paste">
                <span>Excel satırlarını yapıştır</span>
                <textarea rows={2} value="" onChange={() => {}} onPaste={paste} disabled={form.pending}
                  autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Ctrl+V ile yapıştır" />
              </label>
              <form className="form-grid" onSubmit={submit}>
                <div className="bulk-student-toolbar">
                  <p className="muted" role="status">{rows.length} / {maximumRows} satır{preview ? " · " + preview : ""}</p>
                  <button type="button" className="button button-secondary"
                    disabled={form.pending || rows.length >= maximumRows} onClick={() => {
                      const next = createRow();
                      setRows(current => [...current, next]);
                      setPreview("");
                      setForm({});
                    }}>
                    <Plus size={16} aria-hidden="true" /> Satır ekle
                  </button>
                </div>
                {rows.length > 0 && (
                  <div className="bulk-student-table-wrap">
                    <table className="bulk-student-table" aria-label="Öğrenci hesapları">
                      <thead>
                        <tr>
                          <th scope="col">Satır</th>
                          {columns.map(column => <th scope="col" key={column.key}>{column.label}</th>)}
                          <th scope="col"><span className="sr-only">İşlem</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row, index) => (
                          <tr key={row.id}>
                            <th scope="row">{index + 1}</th>
                            {columns.map(column => (
                              <td key={column.key}>
                                <label className="field">
                                  <span className="bulk-student-cell-label">{column.label}</span>
                                  <input type={column.type} value={row[column.key]} onChange={event =>
                                    changeCell(row.id, column.key, event.currentTarget.value)}
                                    aria-label={String(index + 1) + ". satır " + column.label}
                                    required minLength={column.min} maxLength={column.max} disabled={form.pending}
                                    autoComplete={column.type === "password" ? "new-password" : "off"} spellCheck={false} />
                                </label>
                              </td>
                            ))}
                            <td>
                              <button type="button" className="button button-secondary bulk-student-remove"
                                aria-label={String(index + 1) + ". satırı kaldır"} disabled={form.pending}
                                onClick={() => {
                                  setRows(current => current.filter(item => item.id !== row.id));
                                  setPreview("");
                                  setForm({});
                                }}>
                                <Trash2 size={16} aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="muted bulk-student-note">Parolalar en az 14 karakter olmalıdır. Bir satırda hata varsa liste kaydedilmez.</p>
                <MutationFeedback state={form} />
                <div className="button-row bulk-student-actions">
                  <Dialog.Close asChild>
                    <button type="button" className="button button-secondary" disabled={form.pending}>Vazgeç</button>
                  </Dialog.Close>
                  <button type="submit" className="button button-primary" disabled={form.pending || rows.length === 0}>
                    {form.pending ? "Hesaplar oluşturuluyor…" : "Öğrencileri oluştur"}
                  </button>
                </div>
              </form>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </Panel>
  );
}
