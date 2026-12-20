"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { PencilLine, Plus } from "lucide-react";
import { api, errorMessage } from "./api";
import type { Course } from "./catalog";
import { MutationFeedback, Panel, RequestFeedback, Table, useRequest, type FormState } from "./staff-ui";

function NameForm({ path, label, buttonLabel, currentName, onSaved, onCancel }: {
  path: string;
  label: string;
  buttonLabel: string;
  currentName?: string;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [state, setState] = useState<FormState>({});
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (currentName !== undefined) input.current?.focus();
  }, [currentName]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.pending) return;
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();

    setState({ pending: true });
    try {
      await api(path, {
        method: currentName === undefined ? "POST" : "PATCH",
        body: JSON.stringify({ name }),
      });
      form.reset();
      setState({});
      onSaved();
    } catch (error) {
      setState({ error: errorMessage(error) });
    }
  }

  return (
    <form className="form-grid name-form" onSubmit={submit}>
      <label className="field">
        <span>{label}</span>
        <input ref={input} name="name" defaultValue={currentName} maxLength={80} readOnly={state.pending} required />
      </label>
      <MutationFeedback state={state} />
      <div className="button-row">
        <button className="button button-primary" type="submit" disabled={state.pending}>{!onCancel && <Plus size={17} aria-hidden="true" />}{state.pending ? "Kaydediliyor…" : buttonLabel}</button>
        {onCancel && <button className="button button-secondary" type="button" disabled={state.pending} onClick={onCancel}>Vazgeç</button>}
      </div>
    </form>
  );
}

type RenameTarget = { path: string; currentName: string; label: string; success: string };

function CoursePanel({ course, onSaved }: { course: Course; onSaved: (message: string) => void }) {
  const [rename, setRename] = useState<RenameTarget | null>(null);
  const renameTrigger = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const path = `/courses/${encodeURIComponent(course.id)}`;

  useEffect(() => {
    if (!rename) renameTrigger.current?.focus();
  }, [rename]);

  function openRename(target: RenameTarget, trigger: HTMLButtonElement) {
    renameTrigger.current = trigger;
    setRename(target);
  }

  return (
    <Panel title={course.name} titleId={headingId} description={`${course.topics.length} konu`}>
      <div className="form-grid">
        <div className="button-row">
          <button className="button button-secondary" type="button" disabled={Boolean(rename)} onClick={(event) => openRename({
            path, currentName: course.name, label: "Ders adı", success: "Ders adı güncellendi.",
          }, event.currentTarget)}><PencilLine size={15} aria-hidden="true" />Dersi yeniden adlandır</button>
        </div>
        {rename ? (
          <NameForm key={rename.path} path={rename.path} label={rename.label} currentName={rename.currentName} buttonLabel="Adı kaydet" onSaved={() => onSaved(rename.success)} onCancel={() => setRename(null)} />
        ) : (
          <NameForm path={`${path}/topics`} label="Konu adı" buttonLabel="Konuyu ekle" onSaved={() => onSaved("Konu eklendi.")} />
        )}
        {course.topics.length > 0 && (
          <Table headings={["Konu", "İşlem"]}>
            {course.topics.map((topic) => (
              <tr key={topic.id}>
                <th scope="row">{topic.name}</th>
                <td>
                  <button className="button button-secondary" type="button" disabled={Boolean(rename)} aria-label={`${topic.name}: Konuyu yeniden adlandır`} onClick={(event) => openRename({
                    path: `${path}/topics/${encodeURIComponent(topic.id)}`, currentName: topic.name,
                    label: "Konu adı", success: "Konu adı güncellendi.",
                  }, event.currentTarget)}>Yeniden adlandır</button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </Panel>
  );
}

export function Courses() {
  const courses = useRequest<Course[]>("/courses");
  const [state, setState] = useState<FormState>({});
  const listHeading = useRef<HTMLHeadingElement>(null);

  function refresh(message: string) {
    setState({ success: message });
    courses.reload();
    listHeading.current?.focus();
  }

  return (
    <>
      <h1 className="page-heading">Dersler ve konular</h1>
      <div className="section-grid catalog-layout">
        <Panel title="Yeni ders">
          <NameForm path="/courses" label="Ders adı" buttonLabel="Ders ekle" onSaved={() => refresh("Ders eklendi.")} />
        </Panel>
        <div className="form-grid catalog-list">
          <h2 className="sr-only" ref={listHeading} tabIndex={-1}>Ders ve konu listesi</h2>
          <MutationFeedback state={state} />
          {courses.data ? courses.data.length ? (
            courses.data.map((course) => <CoursePanel key={course.id} course={course} onSaved={refresh} />)
          ) : <p className="empty-state">Henüz ders eklenmedi.</p> : <RequestFeedback {...courses} />}
        </div>
      </div>
    </>
  );
}
