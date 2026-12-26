"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Network } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiError, api, errorMessage } from "./api";
import { MutationFeedback, RequestFeedback, searchText, useRequest, type FormState } from "./staff-ui";
import "./instructor-directory.css";

type Instructor = { id: string; name: string };
type StudentLink = {
  id: string;
  name: string;
  email: string;
  disabled: boolean;
  viaGroup: boolean;
  viaExam: boolean;
  classLinks?: string[];
};
type Links = { institutions: string[]; students: StudentLink[]; assignments?: string[] };
const studentPageSize = 20;

export function InstructorDirectory({ instructor }: { instructor: Instructor }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = `/users/${encodeURIComponent(instructor.id)}/instructor-links`;

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <Dialog.Trigger asChild>
        <button type="button" className="button button-secondary"
          aria-label={`Bağlantıları görüntüle · ${instructor.name}`} title="Bağlantıları görüntüle">
          <Network size={17} aria-hidden="true" /><span>Bağlantıları görüntüle</span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="admin-backdrop" />
        <Dialog.Content className="content-panel admin-dialog instructor-links-dialog"
          onPointerDownOutside={(event) => event.preventDefault()}>
          <header>
            <Dialog.Title>Eğitmen bağlantıları</Dialog.Title>
            <Dialog.Description className="muted">{instructor.name}</Dialog.Description>
          </header>
          <DirectoryContent path={path} busy={busy} setBusy={setBusy} />
          <Dialog.Close asChild>
            <button type="button" className="button button-secondary justify-self-start" disabled={busy}>Kapat</button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DirectoryContent({ path, busy, setBusy }: {
  path: string; busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const request = useRequest<Links>(path);
  const [updated, setUpdated] = useState<Links | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<FormState>({});
  const [conflict, setConflict] = useState(false);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(studentPageSize);
  const links = updated ?? request.data;
  if (!links) return <RequestFeedback {...request} />;

  const term = searchText(query.trim());
  const matchingStudents = links.students.filter((student) => searchText(student.name + " " + student.email).includes(term));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!links || busy || draft === null) return;
    setBusy(true);
    setStatus({});
    setConflict(false);
    try {
      const institutions = draft.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const result = await api<Links>(path + "/institutions", {
        method: "PUT",
        body: JSON.stringify({ institutions, expectedInstitutions: links.institutions }),
      });
      setUpdated(result);
      setDraft(null);
      setStatus({ success: "Kurumlar kaydedildi." });
    } catch (error) {
      setStatus({ error: errorMessage(error) });
      setConflict(error instanceof ApiError && error.status === 409);
    } finally {
      setBusy(false);
    }
  }

  function refresh() {
    setConflict(false);
    setStatus({});
    setDraft(null);
    setUpdated(null);
    request.reload();
  }

  return (
    <>
      <section className="form-grid" aria-label="Kurumlar">
        <h3>Kurumlar</h3>
        {draft === null ? (
          <>
            {links.institutions.length ? (
              <ul aria-label="Bağlı kurumlar">{links.institutions.map((institution) => <li key={institution}>{institution}</li>)}</ul>
            ) : !links.assignments?.length && <p className="muted">Bu eğitmene kurum eklenmemiş.</p>}
            {links.assignments?.length && <div className="form-grid">
              <h4>Kurumlardaki dersler</h4>
              <ul>{links.assignments.map(label => <li key={label}>{label}</li>)}</ul>
              <small className="muted">Sınıf ve ders bağlantılarını Kurumlar ekranından yönetebilirsin.</small>
            </div>}
            <button type="button" className="button button-secondary justify-self-start"
              onClick={() => { setDraft(links.institutions.join("\n")); setStatus({}); }}>Kurumları düzenle</button>
          </>
        ) : (
          <form onSubmit={save} className="form-grid">
            <label className="field">
              <span>Kurum adları</span>
              <textarea aria-describedby="institution-help" value={draft} rows={4} maxLength={3219} disabled={busy}
                onChange={(event) => setDraft(event.target.value)} />
            </label>
            <p id="institution-help" className="muted">Her satıra bir kurum adı yazın. En fazla 20 kurum ekleyebilirsiniz.</p>
            <div className="button-row">
              <button type="submit" className="button button-primary" disabled={busy || conflict}>
                {busy ? "Kaydediliyor…" : "Kurumları kaydet"}
              </button>
              <button type="button" className="button button-secondary" disabled={busy}
                onClick={() => { setDraft(null); setConflict(false); setStatus({}); }}>Vazgeç</button>
              {conflict && <button type="button" className="button button-secondary" onClick={refresh}>Güncel listeyi yükle</button>}
            </div>
          </form>
        )}
        <MutationFeedback state={status} />
      </section>
      <section className="form-grid instructor-students" aria-label="Bağlı öğrenciler">
        <h3>Bağlı öğrenciler ({links.students.length})</h3>
        <p className="muted">Sınıf ve ders bağlantıları, özel grup üyelikleri ve kayıtlı sınav atamaları ayrı gösterilir.</p>
        {links.students.length > 0 ? (
          <>
            <label className="field">
              <span>Bağlı öğrenci ara</span>
              <input type="search" value={query} onChange={(event) => {
                setQuery(event.target.value);
                setVisibleCount(studentPageSize);
              }} />
            </label>
            {matchingStudents.length > 0 ? (
              <ul className="instructor-student-list" aria-label="Öğrenci bağlantıları">
                {matchingStudents.slice(0, visibleCount).map((student) => (
                  <li key={student.id}>
                    <strong>{student.name}</strong>
                    <span className="muted">{student.email}</span>
                    <div className="button-row">
                      {student.classLinks?.map(label => <span key={label} className="status-pill">{label}</span>)}
                      {student.viaGroup && <span className="status-pill">Grup üyesi</span>}
                      {student.viaExam && <span className="status-pill">Sınav ataması</span>}
                      {student.disabled && <span className="status-pill">Devre dışı</span>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="empty-state">Aramaya uyan öğrenci yok.</p>}
            {matchingStudents.length > visibleCount && (
              <button type="button" className="button button-secondary justify-self-start"
                onClick={() => setVisibleCount(visibleCount + studentPageSize)}>Daha fazla öğrenci göster</button>
            )}
          </>
        ) : <p className="empty-state">Bu eğitmene bağlı öğrenci bulunmuyor.</p>}
      </section>
    </>
  );
}
