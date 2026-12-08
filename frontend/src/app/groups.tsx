"use client";

import { useState, type FormEvent } from "react";
import { api, errorMessage } from "./api";
import { MutationFeedback, Panel, RequestFeedback, Table, useRequest, type FormState } from "./staff-ui";

export type StudentGroup = {
  id: string;
  name: string;
  students: { id: string; email: string; name: string }[];
};

export function studentEmailAddresses(value: FormDataEntryValue | null) {
  return String(value ?? "").split(/[,\n]/).map((email) => email.trim()).filter(Boolean);
}

export function Groups() {
  const groups = useRequest<StudentGroup[]>("/groups");
  const [editing, setEditing] = useState<StudentGroup | null>(null);
  const [state, setState] = useState<FormState>({});

  function chooseGroup(group: StudentGroup | null) {
    setEditing(group);
    setState({});
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const studentEmails = studentEmailAddresses(fields.get("studentEmails"));
    if (studentEmails.length > 100) {
      setState({ error: "Bir gruba en fazla 100 öğrenci ekleyebilirsiniz." });
      return;
    }

    const path = editing ? `/groups/${encodeURIComponent(editing.id)}/students` : "/groups";
    const payload = editing ? { studentEmails } : { name: String(fields.get("name")).trim(), studentEmails };
    setState({ pending: true });
    try {
      await api<StudentGroup>(path, { method: editing ? "PUT" : "POST", body: JSON.stringify(payload) });
      form.reset();
      setEditing(null);
      setState({ success: editing ? "Grup üyeleri güncellendi." : "Öğrenci grubu oluşturuldu." });
      groups.reload();
    } catch (error) {
      setState({ error: errorMessage(error) });
    }
  }

  return (
    <div className="section-grid">
      <Panel title={editing ? "Grup üyelerini düzenle" : "Yeni öğrenci grubu"} description={editing?.name}>
        <form key={editing?.id ?? "new"} className="form-grid" onSubmit={save}>
          {!editing && <label className="field"><span>Grup adı</span><input name="name" required minLength={2} maxLength={120} /></label>}
          <label className="field">
            <span>Öğrenci e-posta adresleri</span>
            <textarea name="studentEmails" rows={5} maxLength={26_000} defaultValue={editing?.students.map((student) => student.email).join("\n")} />
            <small className="muted">Kayıtlı öğrenci adreslerini alt alta veya virgülle ayırarak girin.</small>
          </label>
          <MutationFeedback state={state} />
          <div className="button-row">
            <button className="button button-primary" type="submit" disabled={state.pending}>{state.pending ? "Kaydediliyor…" : editing ? "Üyeleri kaydet" : "Grubu oluştur"}</button>
            {editing && <button className="button button-secondary" type="button" onClick={() => chooseGroup(null)} disabled={state.pending}>Vazgeç</button>}
          </div>
        </form>
      </Panel>

      <Panel title="Öğrenci grupları">
        {groups.data ? groups.data.length ? (
          <Table headings={["Grup", "Üyeler", "İşlem"]}>
            {groups.data.map((group) => (
              <tr key={group.id}>
                <th scope="row">{group.name}</th>
                <td>{group.students.length ? (
                  <details className="group-members">
                    <summary>{group.students.length} öğrenci</summary>
                    <ul>{group.students.map((student) => <li key={student.id}><strong>{student.name}</strong><br />{student.email}</li>)}</ul>
                  </details>
                ) : "Üye yok"}</td>
                <td><button className="button button-secondary" type="button" aria-label={`${group.name}: Üyeleri düzenle`} disabled={state.pending || editing?.id === group.id} onClick={() => chooseGroup(group)}>Üyeleri düzenle</button></td>
              </tr>
            ))}
          </Table>
        ) : <p className="empty-state">Henüz öğrenci grubu oluşturulmadı.</p> : <RequestFeedback {...groups} />}
      </Panel>
    </div>
  );
}
