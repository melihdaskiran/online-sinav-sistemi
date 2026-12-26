"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Building2, ChevronRight, ClipboardList, GraduationCap, Plus, Search, Trash2, UsersRound, X } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { api, errorMessage } from "./api";
import { MutationFeedback, Panel, RequestFeedback, searchText, useRequest, type FormState } from "./staff-ui";
import { RosterImport, type ImportSummary } from "./roster-import";
import "./roster.css";

type Period = { id: string; institution: string; term: string };
type Person = { id: string; name: string; email: string; role: string; disabled: boolean };
type Lesson = { id: string; instructorId: string; course: string; allStudents: boolean; studentIds: string[] };
type Room = { id: string; name: string; studentIds: string[]; lessons: Lesson[] };
type Directory = { periods: Period[]; institutions: string[] };
type Editor =
  | { type: "class" | "import" | "teacher" }
  | { type: "selection" | "detach"; room: Room; lesson: Lesson }
  | { type: "remove"; room: Room; student: Person };

function post<T>(path: string, body: unknown, method = "POST") {
  return api<T>("/roster" + path, { method, body: JSON.stringify(body) });
}

function Popup({ title, description, busy, close, children, wide = false }: {
  title: string; description: string; busy?: boolean; close: () => void; children: ReactNode; wide?: boolean;
}) {
  return <Dialog.Root open onOpenChange={open => { if (!open && !busy) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="roster-overlay" />
      <Dialog.Content className="roster-dialog" data-wide={wide} onInteractOutside={event => event.preventDefault()}>
        <header>
          <div><Dialog.Title>{title}</Dialog.Title><Dialog.Description>{description}</Dialog.Description></div>
          <Dialog.Close className="icon-button" disabled={busy} aria-label="Pencereyi kapat"><X size={19} /></Dialog.Close>
        </header>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function Roster() {
  const directory = useRequest<Directory>("/roster");
  const users = useRequest<Person[]>("/users");
  const [chosen, choose] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const [adding, setAdding] = useState(false);
  const [state, setState] = useState<FormState>({});
  const periods = directory.data?.periods ?? [];
  const period = periods.find(item => item.id === chosen) ?? periods[0];
  const institutions = [...new Set(periods.map(item => item.institution))];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setState({ pending: true });
    try {
      const created = await post<Period>("/terms", body);
      choose(created.id);
      setAdding(false);
      directory.reload();
      setState({});
    } catch (err) { setState({ error: errorMessage(err) }); }
  }

  if (!directory.data || !users.data) return <RequestFeedback {...(!directory.data ? directory : users)} />;
  return <div className="roster-page">
    <header className="page-heading roster-tools"><h1>Kurumlar</h1>
      <button className="button button-secondary" onClick={() => { setState({}); setAdding(true); }}>
        <Building2 size={17} />Kurum ve dönem ekle
      </button>
    </header>
    {period ? <>
      <div className="roster-context">
        <label className="field"><span>Kurum</span>
          <select value={period.institution} onChange={e => choose(periods.find(p => p.institution === e.target.value)!.id)}>
            {institutions.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <label className="field"><span>Dönem</span>
          <select value={period.id} onChange={e => choose(e.target.value)}>
            {periods.filter(p => p.institution === period.institution).map(p => <option key={p.id} value={p.id}>{p.term}</option>)}
          </select>
        </label>
      </div>
      {importNotice && <p className="inline-alert" role="status">{importNotice}</p>}
      <ClassDirectory key={period.id} period={period} users={users.data} reloadUsers={message => {
        setImportNotice(message); users.reload();
      }} clearNotice={() => setImportNotice("")} />
    </> : <section className="content-panel roster-empty">
      <Building2 size={37} aria-hidden="true" /><h2>İlk sınıfını oluştur</h2>
      <p>Önce kurumu ve dönemi seç. Ardından Excel listesini ekleyip aynı sınıfı farklı eğitmenlerle paylaşabilirsin.</p>
      <button className="button button-primary" onClick={() => setAdding(true)}>Kuruluma başla</button>
    </section>}
    {adding && <Popup title="Kurum ve dönem ekle" description="Farklı dönemlerde aynı sınıf adını kullanabilirsin."
      busy={state.pending} close={() => setAdding(false)}>
      <form className="form-grid" onSubmit={save}>
        <label className="field"><span>Kurum adı</span>
          <input name="institution" required minLength={2} maxLength={160} list="existing-institutions"
            defaultValue={period?.institution} placeholder="Üniversite veya okul adı" />
          <datalist id="existing-institutions">{directory.data.institutions.map(x => <option key={x} value={x} />)}</datalist>
        </label>
        <label className="field"><span>Dönem adı</span><input name="term" required maxLength={80} placeholder="2026–2027 Güz" /></label>
        <MutationFeedback state={state} />
        <button className="button button-primary" disabled={state.pending}>Dönemi oluştur</button>
      </form>
    </Popup>}
  </div>;
}

function ClassDirectory({ period, users, reloadUsers, clearNotice }: {
  period: Period; users: Person[]; reloadUsers: (message: string) => void; clearNotice: () => void;
}) {
  const request = useRequest<Room[]>(`/roster/${period.id}/classes`);
  const [view, setView] = useState<"classes" | "teachers">("classes");
  const [selected, select] = useState("");
  const [search, setSearch] = useState("");
  const [editor, edit] = useState<Editor>();
  const [notice, setNotice] = useState<FormState>({});
  const [saving, setSaving] = useState<FormState>({});
  const people = useMemo(() => new Map(users.map(user => [user.id, user])), [users]);
  if (!request.data) return <RequestFeedback {...request} />;
  const rooms = request.data;
  const teachers = users.filter(user => user.role === "instructor");
  const links = rooms.flatMap(room => room.lessons.map(lesson => ({ room, lesson })));
  const assigned = teachers.filter(person => links.some(x => x.lesson.instructorId === person.id));
  const distinct = new Set(rooms.flatMap(room => room.studentIds));
  const entries = view === "classes" ? rooms : assigned;
  const filtered = entries.filter(entry => searchText(entry.name + ("email" in entry ? " " + entry.email : ""))
    .includes(searchText(search.trim())));
  const activeId = filtered.find(entry => entry.id === selected)?.id ?? filtered[0]?.id;
  const room = rooms.find(x => x.id === activeId);
  const instructor = assigned.find(user => user.id === activeId);
  const visible = links.filter(x => room ? x.room.id === room.id : x.lesson.instructorId === instructor?.id);
  const included = (room: Room, lesson: Lesson) => lesson.allStudents ? room.studentIds : lesson.studentIds;
  const studentIds = room ? room.studentIds : [...new Set(visible.flatMap(item => included(item.room, item.lesson)))];
  const students = studentIds.map(id => people.get(id)).filter((user): user is Person => !!user)
    .sort((a, b) => a.name.localeCompare(b.name, "tr"));
  const scope = period.institution + " · " + period.term;

  function open(next: Editor) { clearNotice(); setSaving({}); setNotice({}); edit(next); }
  function done(message: string, updateAccounts = false) {
    edit(undefined); setSaving({}); setNotice({ success: message }); request.reload();
    if (updateAccounts) reloadUsers(message);
  }
  async function save(change: () => Promise<string>) {
    setSaving({ pending: true });
    try { done(await change()); }
    catch (error) { setSaving({ error: errorMessage(error) }); }
  }

  return <>
    <div className="roster-stats">
      <span><b>{rooms.length}</b> sınıf</span><span><b>{assigned.length}</b> eğitmen</span>
      <span><b>{distinct.size}</b> farklı öğrenci</span>
      <span><b>{links.length}</b> ders bağlantısı</span>
    </div>
    <div className="roster-tools">
      <button className="button button-primary" onClick={() => open({ type: "import" })}><ClipboardList size={17} /> Toplu liste ekle</button>
      <button className="button button-secondary" onClick={() => open({ type: "class" })}><Plus size={16} /> Sınıf oluştur</button>
      <button className="button button-secondary" disabled={!rooms.length} onClick={() => open({ type: "teacher" })}>
        <GraduationCap size={18} /> Eğitmen bağla
      </button>
      <button className="button button-secondary" onClick={() => { request.reload(); reloadUsers(""); }}>Yenile</button>
    </div>
    <MutationFeedback state={notice} />
    <div className="roster-layout">
      <aside className="content-panel roster-side">
        <div className="roster-switch">
          <button aria-pressed={view === "classes"} onClick={() => {setView("classes"); setSearch("");}}>Sınıflar</button>
          <button aria-pressed={view === "teachers"} onClick={() => {setView("teachers"); setSearch("");}}>Eğitmenler</button>
        </div>
        <label className="field"><span><Search size={14} /> {view === "classes" ? "Sınıf ara" : "Eğitmen ara"}</span>
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        <ul className="roster-menu">{filtered.map(item => <li key={item.id}>
          <button aria-pressed={item.id === activeId} onClick={() => select(item.id)}>
            <span><strong>{item.name}</strong>
              <small>{"email" in item ? item.email : item.studentIds.length + " öğrenci · " + item.lessons.length + " ders"}</small>
            </span><ChevronRight size={16} />
          </button>
        </li>)}</ul>
        {!filtered.length && <p className="muted">{search ? "Eşleşme yok." : view === "classes" ? "Bu döneme sınıf eklenmedi." : "Bağlı eğitmen yok."}</p>}
      </aside>
      <div className="roster-details">
        {(room || instructor) ? <>
          <Panel title={room ? room.name + " sınıfı" : instructor!.name} description={scope}>
            <div className="roster-tools"><GraduationCap size={19} /><h3>Ders bağlantıları ({visible.length})</h3></div>
            {!visible.length && <p className="empty-state">Bu sınıfa henüz eğitmen bağlanmadı.</p>}
            <ul className="roster-list">{visible.map(({ room: current, lesson }) => {
              const teacher = people.get(lesson.instructorId);
              return <li key={lesson.id}>
                <div><strong>{lesson.course}</strong>
                  <span className="muted">{room ? teacher?.name : current.name + " sınıfı"}{teacher?.disabled && " · Devre dışı"}</span>
                  <small>{lesson.allStudents ? "Tüm sınıf" : "Seçili liste"} · {included(current, lesson).length} / {current.studentIds.length} öğrenci</small>
                </div>
                <div className="roster-tools">
                  <button className="button button-secondary" onClick={() => open({type:"selection", room: current, lesson})}>Öğrencileri seç</button>
                  <button className="icon-button" aria-label={lesson.course + " bağlantısını kaldır"}
                    onClick={() => open({type:"detach", room:current, lesson})}><Trash2 size={16} /></button>
                </div>
              </li>;
            })}</ul>
          </Panel>
          <MemberList key={activeId} students={students} room={room} onRemove={user => room && open({type:"remove", student:user, room})}
            links={visible} openList={() => open({ type: "import" })} />
        </> : <Panel title={view === "classes" ? "Sınıf listesi" : "Eğitmen bağlantıları"}>
          <p className="empty-state">{search ? "Aramanı değiştirerek tekrar dene." : !rooms.length
            ? "Öğrenci listenizdeki sınıflar aktarım sırasında otomatik oluşturulur. İstersen önce boş sınıf oluşturabilirsin."
            : "Eğitmen bağla düğmesiyle ders ve sınıfları seçebilirsin."}</p>
        </Panel>}
      </div>
    </div>
    {editor && <Popup busy={saving.pending} wide={editor.type === "import"} close={() => edit(undefined)}
      title={({class:"Sınıf oluştur",import:"Toplu liste ekle",teacher:"Eğitmen bağla",selection:"Ders öğrencileri",remove:"Öğrenciyi sınıftan çıkar",detach:"Ders bağlantısını kaldır"})[editor.type]}
      description={scope}>
      {editor.type === "import" && <RosterImport institution={period.institution} term={period.term}
        classes={rooms} defaultClass={room?.name ?? ""} onSaved={message => done(message, true)} onCancel={() => edit(undefined)} />}
      {editor.type === "class" && <form className="form-grid" onSubmit={e => {
        e.preventDefault();
        const name = new FormData(e.currentTarget).get("className");
        void save(async () => {
          const id = await post<string>("/" + period.id + "/classes", { name });
          select(id); setView("classes"); setSearch("");
          return "Sınıf oluşturuldu.";
        });
      }}>
        <label className="field"><span>Sınıf adı</span><input required name="className" maxLength={120} placeholder="Örn. 2-A" /></label>
        <button className="button button-primary" disabled={saving.pending}>Sınıfı kaydet</button>
      </form>}
      {editor.type === "teacher" && <AssignTeacher rooms={rooms} people={people} teachers={teachers.filter(t => !t.disabled)}
        initial={room?.id} instructorId={instructor?.id} period={period} onSaved={done} />}
      {editor.type === "selection" && <LessonEditor room={editor.room} lesson={editor.lesson} users={people}
        pending={!!saving.pending} save={save} />}
      {(editor.type === "remove" || editor.type === "detach") && <div className="form-grid">
        <p>{editor.type === "remove" ? editor.student.name + ", " + editor.room.name + " sınıfından ve bağlı ders listelerinden çıkarılacak."
          : people.get(editor.lesson.instructorId)?.name + " eğitmeninin " + editor.room.name + " · " + editor.lesson.course + " bağlantısı kaldırılacak."}</p>
        <p className="muted">Kaydedilmiş sınav atamaları ve geçmiş sonuçlar korunur.</p>
        <button className="button button-primary" disabled={saving.pending} onClick={() => void save(async () => {
          const path = editor.type === "remove" ? "/classes/" + editor.room.id + "/students/" + editor.student.id : "/lessons/" + editor.lesson.id;
          await api("/roster" + path, {method:"DELETE"});
          return editor.type === "remove" ? "Öğrenci sınıftan çıkarıldı." : "Ders bağlantısı kaldırıldı.";
        })}>{editor.type === "remove" ? "Sınıftan çıkar" : "Bağlantıyı kaldır"}</button>
      </div>}
      <MutationFeedback state={saving} />
    </Popup>}
  </>;
}

function MemberList({ students, room, onRemove, links, openList }: {
  students: Person[]; room?: Room; onRemove: (user: Person) => void; links: { room: Room; lesson: Lesson }[]; openList: () => void;
}) {
  const [query, setQuery] = useState("");
  const visible = students.filter(s => searchText(s.name + " " + s.email).includes(searchText(query.trim())));
  return <Panel title={"Öğrenciler (" + students.length + ")"}>
    <div className="roster-tools">
      <label className="field"><span>Öğrenci ara</span><input type="search" placeholder="Ad veya e-posta" value={query} onChange={e => setQuery(e.target.value)} /></label>
      {room && <button className="button button-secondary" onClick={openList}><Plus size={16}/> Öğrenci ekle</button>}
    </div>
    {visible.length === 0 && <p className="empty-state">{query ? "Eşleşen öğrenci yok." : "Henüz öğrenci yok."}</p>}
    <ul className="roster-list">{visible.map(student => <li key={student.id}>
      <div><strong>{student.name}{student.disabled && " · Devre dışı"}</strong><span className="muted">{student.email}</span>
        {!room && <small>{links.filter(x => (x.lesson.allStudents ? x.room : x.lesson).studentIds.includes(student.id))
          .map(x => x.room.name + " · " + x.lesson.course).join(" / ")}</small>}
      </div>
      {room && <button className="icon-button" aria-label={student.name + " sınıftan çıkar"} onClick={() => onRemove(student)}>
        <Trash2 size={16} /></button>}
    </li>)}</ul>
  </Panel>;
}

function AssignTeacher({rooms, teachers, initial, instructorId, period, onSaved, people}: {
  rooms: Room[]; teachers: Person[]; people: Map<string, Person>; initial?: string; instructorId?: string; period: Period; onSaved: (text: string) => void;
}) {
  const [state, setState] = useState<FormState>({});
  const [chosen, setChosen] = useState(initial ? [initial] : []);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const chosenRooms = rooms.filter(room => chosen.includes(room.id));

  async function assign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const rows = chosenRooms.map(room => ({
      className: room.name, email: values.get("email"), course: values.get("course"),
      studentIds: selectedOnly ? values.getAll("members-" + room.id) : null,
    }));
    if (!rows.length || rows.length > 100) return setState({ error:"1–100 sınıf seçin." });
    setState({pending:true});
    try {
      const result = await post<ImportSummary>("/import", {...period, kind:"teachers", rows});
      onSaved(result.linked + " yeni ders bağlantısı · " + result.skipped + " mevcut bağlantı korundu.");
    } catch (error) { setState({error:errorMessage(error)}); }
  }
  return <form className="form-grid" onSubmit={assign}>
    <label className="field"><span>Eğitmen</span><select name="email" required defaultValue={teachers.find(t => t.id === instructorId)?.email ?? ""}>
      <option value="">Eğitmen seçin</option>
      {teachers.map(t => <option key={t.id} value={t.email}>{t.name} · {t.email}</option>)}
    </select></label>
    {!teachers.length && <p className="muted">Kullanıcılar ekranından önce bir eğitmen oluşturun.</p>}
    <label className="field"><span>Ders adı</span><input name="course" required maxLength={120} placeholder="Örn. Veri Yapıları" /></label>
    <fieldset className="roster-options"><legend>Sınıflar</legend>
      {rooms.map(c => <label key={c.id}><input type="checkbox" checked={chosen.includes(c.id)}
        onChange={e => setChosen(e.target.checked ? [...chosen, c.id] : chosen.filter(id => id !== c.id))} value={c.name} />{c.name} · {c.studentIds.length} öğrenci</label>)}
    </fieldset>
    <fieldset className="roster-options"><legend>Derse katılım</legend>
      <label><input type="radio" name="mode" checked={!selectedOnly} onChange={() => setSelectedOnly(false)} />Tüm sınıf</label>
      <label><input type="radio" name="mode" checked={selectedOnly} onChange={() => setSelectedOnly(true)} />Yalnızca seçtiklerim</label>
    </fieldset>
    {selectedOnly && chosenRooms.map(room => <fieldset key={room.id} className="roster-options">
      <legend>{room.name} sınıfı</legend>
      {room.studentIds.map(id => {
        const person = people.get(id);
        return person && <label key={id}>
          <input type="checkbox" value={id} name={"members-" + room.id} />{person.name} · {person.email}
        </label>;
      })}
    </fieldset>)}
    <small className="muted">{selectedOnly
      ? "Öğrenci seçmezsen ders boş başlar. Listeni daha sonra düzenleyebilirsin."
      : "Yeni bağlantılarda tüm sınıf ve sonradan gelen öğrenciler derse katılır. Mevcut bağlantılar korunur."}</small>
    <MutationFeedback state={state} />
    <button className="button button-primary" disabled={state.pending || !teachers.length}>Seçili sınıflara bağla</button>
  </form>;
}

function LessonEditor({room, lesson, users, save, pending}: {
  room: Room; lesson: Lesson; users: Map<string, Person>; save: (change: () => Promise<string>) => void; pending: boolean;
}) {
  const [all, setAll] = useState(lesson.allStudents);
  const [ids, setIds] = useState(lesson.allStudents ? room.studentIds : lesson.studentIds);
  const [query, setQuery] = useState("");
  return <div className="form-grid">
    <strong>{users.get(lesson.instructorId)?.name} · {lesson.course} · {room.name}</strong>
    <fieldset className="roster-options"><legend>Derse katılım</legend>
      <label><input type="radio" name="mode" checked={all} onChange={() => setAll(true)} />Tüm sınıf ({room.studentIds.length})</label>
      <label><input type="radio" name="mode" checked={!all} onChange={() => setAll(false)} />Yalnızca seçtiklerim ({ids.length})</label>
    </fieldset>
    {all ? <small className="muted">Sınıfa sonradan eklenen öğrenciler de bu derse katılır.</small> :
    <>
      <div className="roster-tools">
        <label className="field"><span>Öğrenci ara</span><input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
        <button type="button" className="button button-secondary" onClick={() => setIds([])}>Seçimi temizle</button>
        <button type="button" className="button button-secondary" onClick={() => setIds(room.studentIds)}>Tümünü seç</button>
      </div>
      <div className="roster-options">{room.studentIds.map(id => {
        const user = users.get(id);
        return user && searchText(user.name + " " + user.email).includes(searchText(query)) && <label key={id}>
          <input type="checkbox" disabled={pending} checked={ids.includes(id)}
            onChange={e => setIds(e.target.checked ? [...ids, id] : ids.filter(x => x !== id))} />
          {user.name} · {user.email}
        </label>;
      })}</div>
      <small className="muted">Yeni öğrenciler bu derse yalnızca seçildiklerinde eklenir.</small>
    </>}
    <button className="button button-primary" disabled={pending} onClick={() => save(async () => {
      await post("/lessons/" + lesson.id, {studentIds: all ? null : ids, expectedAllStudents: lesson.allStudents,
        expectedStudentIds:lesson.studentIds, expectedRoster:room.studentIds}, "PUT");
      return "Dersin öğrenci listesi güncellendi.";
    })}>Katılımı kaydet</button>
  </div>;
}
