"use client";

import { useRef, useState, type ClipboardEvent } from "react";
import { ClipboardList, FileSpreadsheet, Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "./api";
import { headerName, spreadsheetCells, readExcel } from "./spreadsheet";
import { MutationFeedback, type FormState } from "./staff-ui";

type Kind = "students" | "teachers";
type Row = { name: string; email: string; password: string; className: string; course: string };
type Key = keyof Row;
type Props = {
  institution: string;
  term: string;
  defaultClass: string;
  classes: { name: string }[];
  onSaved: (message: string) => void;
  onCancel: () => void;
};

export type ImportSummary = {
  created: number; linked: number; skipped: number;
  rows: { status: "new" | "link" | "skip" | "error"; message: string; field?: Key }[];
};

const emptyRow: Row = { name: "", email: "", password: "", className: "", course: "" };
const labels = { name: "Ad soyad", email: "E-posta", password: "İlk parola", className: "Sınıf", course: "Ders" };
const aliases: Record<Key, string[]> = {
  name: ["adsoyad", "isimsoyisim", "adisoyadi", "advesoyad", "name", "fullname"],
  email: ["mail", "email", "eposta", "epostaadresi", "egitmenepostasi", "ogretmenepostasi", "ogrenciepostasi", "emailaddress"],
  password: ["sifre", "ilksifre", "girissifresi", "ilkgirissifresi", "ilkgirisparolasi", "parola", "ilkparola", "password"],
  className: ["sinif", "sinifadi", "sube", "class", "classname"],
  course: ["ders", "dersadi", "course"],
};

function mapCells(cells: string[][], kind: Kind, common: string): Row[] {
  const fields: Key[] = kind === "students" ? ["name", "email", "className", "password"] : ["email", "course", "className"];
  const header = (cells[0] ?? []).map(value => fields.find(key => aliases[key].includes(headerName(value))));
  const hasHeader = header.includes("email") && !cells[0].some(value => value.includes("@"));
  if (hasHeader && (header.some(key => !key) || new Set(header).size !== header.length))
    throw new Error("Sütun başlıklarını kontrol edin. Aynı başlığı iki kez kullanmayın.");
  const data = hasHeader ? cells.slice(1) : cells;
  if (!data.length || data.length > 100) throw new Error("Bir defada 1–100 kayıt ekleyin.");
  return data.map((values, index) => {
    const row = { ...emptyRow, className: common };
    let order = header;
    if (!hasHeader) {
      order = fields;
      if (kind === "students" && values[0]?.includes("@") && values.length <= 2) order = ["email", "className"];
      else if (common && values.length < fields.length) order = fields.filter(key => key !== "className");
    }
    if (values.length > order.length) throw new Error((index + 1) + ". satırdaki fazla sütunları düzeltin.");
    values.forEach((value, i) => {
      const key = order[i];
      if (key && (key !== "className" || value.trim())) row[key] = key === "password" ? value : value.trim();
    });
    return row;
  });
}

export function RosterImport({ institution, term, defaultClass, classes, onSaved, onCancel }: Props) {
  const [kind, setKind] = useState<Kind>("students");
  const [startEmpty, setStartEmpty] = useState(false);
  const [common, setCommon] = useState(defaultClass);
  const [rows, setRows] = useState<Row[]>([]);
  const [preview, setPreview] = useState<ImportSummary>();
  const [state, setState] = useState<FormState>({});
  const file = useRef<HTMLInputElement>(null);
  const [templateNotice, setTemplateNotice] = useState("");
  const students = kind === "students";
  const columns: Key[] = students ? ["name", "email", "className", "password"] : ["email", "course", "className"];
  const invalid = preview?.rows.filter(r => r.status === "error").length ?? 0;

  function change(list: Row[]) {
    setRows(list);
    setPreview(undefined);
    setState({});
  }

  function append(cells: string[][]) {
    const list = mapCells(cells, kind, common);
    const current = rows.filter(r => r.email || r.name || r.password || r.course);
    if (current.length + list.length > 100) throw new Error("Tek seferde en fazla 100 satır ekleyin.");
    change([...current, ...list]);
  }

  function paste(event: ClipboardEvent) {
    event.preventDefault();
    try { append(spreadsheetCells(event.clipboardData.getData("text/plain"))); }
    catch (error) { setState({ error: errorMessage(error) }); }
  }

  async function upload(selected: File) {
    setState({ pending: true });
    try {
      append(await readExcel(selected));
    } catch (error) { setState({error: errorMessage(error)}); }
  }

  async function copyHeaders() {
    const columnsForSheet = columns.filter(key => key !== "className" || !common);
    try {
      await navigator.clipboard.writeText(columnsForSheet.map(key => labels[key]).join("\t"));
      setTemplateNotice("Başlıklar kopyalandı. Excel’de A1 hücresine yapıştırın.");
    } catch {
      setTemplateNotice("Başlıklar: " + columnsForSheet.map(key => labels[key]).join(" · "));
    }
  }

  async function submit() {
    setState({ pending: true });
    try {
      const result = await api<ImportSummary>(preview ? "/roster/import" : "/roster/preview", {
        method: "POST", body: JSON.stringify({
          institution, term, kind, rows: !students && startEmpty ? rows.map(row => ({ ...row, studentIds: [] })) : rows,
        }),
      });
      if (preview) {
        onSaved(`${result.created} yeni hesap · ${result.linked} bağlantı eklendi · ${result.skipped} satır atlandı.`);
      } else {
        setPreview(result);
        setState({});
      }
    } catch (error) {
      setPreview(undefined);
      setState({error: errorMessage(error)});
    }
  }

  return (
    <div className="form-grid">
      <div className="roster-pair">
        <label className="field"><span>Liste türü</span>
          <select disabled={state.pending || !!rows.length} value={kind} onChange={e => { setTemplateNotice(""); change([]); setKind(e.target.value as Kind); }}>
            <option value="students">Öğrencileri sınıflara ekle</option>
            <option value="teachers">Eğitmenleri sınıflara bağla</option>
          </select>
        </label>
        <label className="field"><span>Ortak sınıf</span>
          <select disabled={state.pending} value={common} onChange={e => {
            const name = e.target.value;
            setTemplateNotice(""); setCommon(name);
            change(rows.map(row => ({ ...row, className: name || row.className })));
          }}>
            <option value="">Sınıfı listeden al</option>
            {classes.map(c => <option key={c.name}>{c.name}</option>)}
          </select>
        </label>
      </div>
      {!students && <label className="roster-import-choice">
        <input type="checkbox" checked={startEmpty} disabled={state.pending} onChange={event => {
          setStartEmpty(event.target.checked);
          change(rows);
        }} />
        Yeni dersleri boş listeyle başlat. Öğrencileri bağlantı kurulduktan sonra seçeceğim.
      </label>}
      <div className="roster-tools">
        <button type="button" className="button button-secondary" onClick={copyHeaders} disabled={state.pending}>
          Excel başlıklarını kopyala
        </button>
        <small className="muted">{templateNotice || columns.filter(key => key !== "className" || !common).map(key => labels[key]).join("  /  ")}</small>
      </div>
      <div className="roster-sheet">
        <label className="field"><span><ClipboardList size={16} aria-hidden="true" /> Excel’den yapıştır</span>
          <textarea readOnly aria-label="Excel’den liste yapıştır" disabled={state.pending} rows={2} value=""
            placeholder={(common ? columns.filter(c => c !== "className") : columns).map(c => labels[c]).join("   •   ")}
            onPaste={paste} />
        </label>
        <input ref={file} type="file" hidden accept=".xlsx" disabled={state.pending} aria-label="Excel dosyası" onChange={e => {
          const selected = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (selected) void upload(selected);
        }} />
        <button className="button button-secondary" disabled={state.pending} onClick={() => file.current?.click()}>
          <FileSpreadsheet size={17} /> .xlsx yükle
        </button>
      </div>
      <small className="muted">İlk sayfa · 100 satır · 1 MB. {students
        ? "Kayıtlı öğrenci için e-posta yeterli. Yeni hesapta ad soyad ve 14–256 karakterlik ilk parola gerekir. Yeni sınıf adları otomatik eklenir."
        : "Kayıtlı eğitmen e-postası, ders ve sınıf girin. " + (startEmpty
          ? "Öğrenci seçene kadar yeni derslerin öğrenci listesi boş kalır."
          : "Yeni ders bağlantıları tüm sınıfı kapsar.")}</small>
      {rows.length > 0 && <div className="roster-table" role="region" aria-label="Aktarım satırları" tabIndex={0}>
        <table className="data-table">
          <thead><tr><th>#</th>{columns.map(key => <th key={key}>{labels[key]}</th>)}<th>Durum</th><th>Sil</th></tr></thead>
          <tbody>{rows.map((row, index) => {
            const line = preview?.rows[index];
            return <tr key={index} data-check={line?.status}>
              <td>{index + 1}</td>
              {columns.map(key => <td key={key}><input aria-label={`${index + 1}. satır ${labels[key]}`}
                type={key === "password" ? "password" : key === "email" ? "email" : "text"}
                autoComplete={key === "password" ? "new-password" : "off"}
                aria-invalid={line?.field === key} value={row[key]} disabled={state.pending}
                onChange={e => change(rows.map((current, i) => i === index ? { ...row, [key]: e.target.value } : current))} /></td>)}
              <td>{line?.message ?? "Bekliyor"}</td>
              <td><button className="icon-button" aria-label={`${index+1}. satırı sil`} disabled={state.pending}
                onClick={() => change(rows.filter((_, i) => i !== index))}><Trash2 size={16} /></button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <div className="roster-tools">
        <button className="button button-secondary" disabled={state.pending || rows.length >= 100}
          onClick={() => change([...rows, {...emptyRow, className: common}])}><Plus size={16} />Satır ekle</button>
        {rows.length > 0 && <button className="button button-secondary" disabled={state.pending} onClick={() => change([])}>Listeyi temizle</button>}
        <small className="muted">{rows.length} / 100 satır</small>
      </div>
      <MutationFeedback state={state} />
      {preview && <p role="status" className="roster-summary">{preview.created} yeni hesap · {preview.linked} yeni bağlantı · {preview.skipped} atlanacak · {invalid} hata</p>}
      <div className="roster-tools">
        <button className="button button-primary" onClick={submit}
          disabled={state.pending || !rows.length || !!invalid || preview?.linked === 0}>
          {state.pending ? "İşleniyor…" : preview ? "Listeyi kaydet" : "Listeyi önizle"}
        </button>
        <button className="button button-secondary" disabled={state.pending} onClick={onCancel}>Vazgeç</button>
      </div>
    </div>
  );
}
