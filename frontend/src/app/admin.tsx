"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Building2, History, KeyRound, Search, ShieldCheck, UserRoundCheck, UserRoundMinus, UserRoundPlus, type LucideIcon } from "lucide-react";
import { api, errorMessage } from "./api";
import { BulkStudentImport } from "./bulk-student-import";
import { InstructorDirectory } from "./instructor-directory";
import { Roster } from "./roster";
import { formatDate, MutationFeedback, Panel, RequestFeedback, searchText, useRequest, type FormState } from "./staff-ui";

const roleLabels = { admin: "Yönetici", instructor: "Eğitmen", student: "Öğrenci" };

type User = { id: string; email: string; name: string; role: keyof typeof roleLabels; disabled: boolean };
type RecoveryCode = { code: string; expiresAt: string; userName: string };
type AccountAction = { user: User; kind: "disable" | "enable" | "recovery" };

const actionDetails = {
  disable: { label: "Hesabı devre dışı bırak", description: "Hesabın açık oturumları kapanır ve hesap yeniden etkinleştirilene kadar giriş yapılamaz." },
  enable: { label: "Hesabı yeniden etkinleştir", description: "Hesap sahibi yeniden oturum açabilir." },
  recovery: { label: "Kurtarma kodu oluştur", description: "Yeni kod oluşturulduğunda önceki kurtarma kodu geçersiz olur." },
};

const auditLabels: Record<string, string> = {
  account_created: "Hesap oluşturuldu",
  account_disabled: "Hesap devre dışı bırakıldı",
  account_enabled: "Hesap yeniden etkinleştirildi",
  recovery_issued: "Kurtarma kodu oluşturuldu",
  recovery_used: "Kurtarma kodu kullanıldı",
  instructor_institutions_updated: "Eğitmenin kurumları güncellendi",
  period_created: "Kurum ve dönem eklendi",
  class_created: "Sınıf oluşturuldu",
  class_member_added: "Öğrenci sınıfa eklendi",
  class_member_removed: "Öğrenci sınıftan çıkarıldı",
  lesson_assigned: "Eğitmen derse bağlandı",
  lesson_updated: "Ders katılımı güncellendi",
  lesson_removed: "Ders bağlantısı kaldırıldı",
};

const auditIcons: Record<string, LucideIcon> = {
  account_created: UserRoundPlus,
  account_disabled: UserRoundMinus,
  account_enabled: UserRoundCheck,
  recovery_issued: KeyRound,
  recovery_used: ShieldCheck,
  instructor_institutions_updated: Building2,
  period_created: Building2,
  class_created: Building2,
  class_member_added: UserRoundPlus,
  class_member_removed: UserRoundMinus,
  lesson_assigned: Building2,
  lesson_updated: Building2,
  lesson_removed: Building2,
};

type AuditEntry = { id: string; action: string; at: string; actorName: string | null; targetName: string | null };

function CreateUser({ onCreated }: { onCreated: () => void }) {
  const [formState, setFormState] = useState<FormState>({});

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const passwordInput = form.elements.namedItem("password") as HTMLInputElement;
    passwordInput.value = "";
    setFormState({ pending: true });
    try {
      await api<User>("/users", {
        method: "POST",
        body: JSON.stringify({
          email: fields.get("email"),
          name: fields.get("name"),
          role: fields.get("role"),
          password: fields.get("password"),
        }),
      });
      form.reset();
      onCreated();
      setFormState({ success: "Kullanıcı oluşturuldu." });
    } catch (error) {
      setFormState({ error: errorMessage(error) });
    }
  }

  return (
    <Panel title="Kullanıcı oluştur" titleId="create-user-title">
      <form className="form-grid" onSubmit={createUser}>
        <label className="field"><span>Ad soyad</span><input name="name" required minLength={2} maxLength={120} disabled={formState.pending} /></label>
        <label className="field"><span>E-posta</span><input name="email" type="email" required maxLength={254} autoComplete="off" disabled={formState.pending} /></label>
        <label className="field">
          <span>Rol</span>
          <select name="role" defaultValue="student" disabled={formState.pending}>
            <option value="student">Öğrenci</option>
            <option value="instructor">Eğitmen</option>
            <option value="admin">Yönetici</option>
          </select>
        </label>
        <label className="field"><span>İlk parola</span><input name="password" type="password" aria-describedby="first-password-info" autoComplete="new-password" required minLength={14} maxLength={256} disabled={formState.pending} /></label>
        <small id="first-password-info" className="muted">En az 14 karakter kullanın.</small>
        <MutationFeedback state={formState} />
        <button className="button button-primary" type="submit" disabled={formState.pending}>
          <UserRoundPlus size={17} aria-hidden="true" />{formState.pending ? "Oluşturuluyor…" : "Kullanıcıyı oluştur"}
        </button>
      </form>
    </Panel>
  );
}

function Users({ currentUserId }: { currentUserId: string }) {
  const users = useRequest<User[]>("/users");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const term = searchText(query.trim());
  const filtered = users.data?.filter((user) =>
    (!role || user.role === role) && (!term || searchText(user.name + " " + user.email).includes(term))
  ) ?? [];
  const disabledCount = users.data?.filter((user) => user.disabled).length ?? 0;

  function clearFilters() {
    setQuery("");
    setRole("");
  }

  const [action, setAction] = useState<AccountAction | null>(null);
  const [recovery, setRecovery] = useState<RecoveryCode | null>(null);
  const [status, setStatus] = useState<FormState>({});
  const actionHeading = useRef<HTMLHeadingElement>(null);
  const actionTrigger = useRef<HTMLButtonElement>(null);
  const usersHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (recovery || status.error) actionHeading.current?.focus();
  }, [recovery, status.error]);

  function chooseAction(user: User, kind: AccountAction["kind"], trigger: HTMLButtonElement) {
    actionTrigger.current = trigger;
    setRecovery(null);
    setStatus({});
    setAction({ user, kind });
  }

  function closeAction() {
    setAction(null);
    setRecovery(null);
    setStatus({});
  }

  async function confirmAction() {
    if (!action || status.pending) return;
    const { user, kind } = action;
    const path = `/users/${encodeURIComponent(user.id)}`;
    setStatus({ pending: true });
    try {
      if (kind === "recovery") {
        const response = await api<Omit<RecoveryCode, "userName">>(`${path}/password-recovery`, { method: "POST" });
        setRecovery({ ...response, userName: user.name });
        setStatus({});
      } else {
        const updated = await api<User>(`${path}/status`, {
          method: "PATCH",
          body: JSON.stringify({ disabled: kind === "disable" }),
        });
        setStatus({ success: updated.disabled ? "Hesap devre dışı bırakıldı." : "Hesap yeniden etkinleştirildi." });
        users.reload();
      }
      setAction(null);
    } catch (error) {
      setStatus({ error: errorMessage(error) });
    }
  }

  return (
    <>
      <header className="page-heading admin-heading">
        <h1>Kullanıcılar</h1>
        {users.data && (
          <div className="admin-counts">
            <span className="status-pill status-open">{users.data.length - disabledCount} etkin</span>
            <span className="status-pill">{disabledCount} devre dışı</span>
          </div>
        )}
      </header>

      <div className="admin-layout">
        <div className="form-grid">
          <CreateUser onCreated={() => { clearFilters(); setStatus({}); users.reload(); }} />
          <BulkStudentImport onImported={() => { clearFilters(); setStatus({}); users.reload(); }} />
        </div>
        <section className="content-panel admin-directory" aria-labelledby="accounts-title">
          <header className="panel-title">
            <h2 id="accounts-title" ref={usersHeading} tabIndex={-1}>Hesap listesi</h2>
            {users.data && <span className="muted" role="status">{filtered.length} / {users.data.length} hesap</span>}
          </header>
          <div className="admin-filters">
            <label className="field admin-search">
              <Search size={17} aria-hidden="true" />
              <input ref={search} type="search" aria-label="Kullanıcı ara" placeholder="Ad veya e-posta ara" value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <label className="field">
              <select aria-label="Rol filtresi" value={role} onChange={(event) => setRole(event.target.value)}>
                <option value="">Tüm roller</option>
                {Object.entries(roleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          {!action && <MutationFeedback state={status} />}
          {!users.data ? <RequestFeedback {...users} /> : filtered.length ? (
            <ul className="admin-accounts" aria-label="Kayıtlı hesaplar">
              {filtered.map((user) => {
                const statusAction = user.disabled ? "enable" : "disable";
                const StatusIcon = user.disabled ? UserRoundCheck : UserRoundMinus;
                const initials = user.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("tr");
                return (
                  <li key={user.id} data-instructor={user.role === "instructor" ? "" : undefined}>
                    <span className="admin-avatar" data-role={user.role} aria-hidden="true">{initials}</span>
                    <div className="admin-person">
                      <div><strong>{user.name}</strong><span>{roleLabels[user.role]}</span></div>
                      <p>{user.email}</p>
                    </div>
                    <span className={`status-pill${user.disabled ? "" : " status-open"}`}>{user.disabled ? "Devre dışı" : "Etkin"}</span>
                    {user.id === currentUserId ? <span className="muted admin-current">Bu hesap</span> : (
                      <div className="admin-actions">
                        {user.role === "instructor" && <InstructorDirectory instructor={user} />}
                        {!user.disabled && (
                          <button type="button" className="button button-secondary" disabled={status.pending}
                            onClick={(event) => chooseAction(user, "recovery", event.currentTarget)}
                            aria-label={`${user.name}: Kurtarma kodu oluştur`} title="Kurtarma kodu oluştur">
                            <KeyRound size={17} aria-hidden="true" /><span>Kurtarma kodu</span>
                          </button>
                        )}
                        <button type="button" className="button button-secondary" disabled={status.pending}
                          onClick={(event) => chooseAction(user, statusAction, event.currentTarget)}
                          aria-label={`${user.name}: ${actionDetails[statusAction].label}`} title={actionDetails[statusAction].label}>
                          <StatusIcon size={17} aria-hidden="true" /><span>{user.disabled ? "Etkinleştir" : "Devre dışı bırak"}</span>
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : users.data.length ? (
            <div className="admin-empty">
              <p>Bu filtrelere uyan hesap bulunamadı.</p>
              <button className="button button-secondary" type="button" onClick={() => { clearFilters(); search.current?.focus(); }}>Filtreleri temizle</button>
            </div>
          ) : <p className="empty-state">Henüz kullanıcı bulunmuyor.</p>}
        </section>
      </div>

      <Dialog.Root open={Boolean(action || recovery)} onOpenChange={(open) => { if (!open && !status.pending) closeAction(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="admin-backdrop" />
          <Dialog.Content className="content-panel admin-dialog"
            onOpenAutoFocus={(event) => { event.preventDefault(); actionHeading.current?.focus(); }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const target = actionTrigger.current;
              if (target?.isConnected) target.focus();
              else usersHeading.current?.focus();
            }}
            onPointerDownOutside={(event) => event.preventDefault()}
          >
            {action && (
              <>
                <Dialog.Title ref={actionHeading} tabIndex={-1}>{actionDetails[action.kind].label}</Dialog.Title>
                <Dialog.Description>{action.user.name} ({action.user.email})</Dialog.Description>
                <p className="muted">{actionDetails[action.kind].description}</p>
                <MutationFeedback state={status} />
                <div className="question-actions">
                  <button type="button" className="button button-secondary" disabled={status.pending} onClick={closeAction}>Vazgeç</button>
                  <button type="button" className="button button-primary" disabled={status.pending} onClick={() => void confirmAction()}>
                    {status.pending ? "İşleniyor…" : "Onayla"}
                  </button>
                </div>
              </>
            )}
            {recovery && (
              <>
                <Dialog.Title ref={actionHeading} tabIndex={-1}>Parola kurtarma kodu</Dialog.Title>
                <Dialog.Description>{recovery.userName}</Dialog.Description>
                <p className="muted">Kod bir kez kullanılabilir. Bu ekranı kapatmadan önce kodu hesap sahibine güvenli bir kanaldan iletin.</p>
                <label className="field"><span>Kurtarma kodu</span><input value={recovery.code} readOnly autoComplete="off" spellCheck={false} onFocus={(event) => event.target.select()} /></label>
                <p className="muted">Son kullanım zamanı <time dateTime={recovery.expiresAt}>{formatDate(recovery.expiresAt)}</time></p>
                <button type="button" className="button button-secondary" onClick={closeAction}>Kodu gizle</button>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function Audit() {
  const audit = useRequest<AuditEntry[]>("/audit");
  const [query, setQuery] = useState("");
  const term = searchText(query.trim());
  const entries = audit.data?.filter((entry) =>
    !term || searchText([auditLabels[entry.action], entry.actorName, entry.targetName].join(" ")).includes(term)
  );

  return (
    <>
      <header className="page-heading">
        <h1>İşlem geçmişi</h1>
        <p>Hesap yönetimi ve parola kurtarma işlemlerine ait son 100 kayıt.</p>
      </header>
      <section className="content-panel admin-audit" aria-label="İşlem kayıtları">
        <header>
          <label className="field admin-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" aria-label="İşlem veya kişi ara" placeholder="İşlem veya kişi ara" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          {entries && <span className="muted" role="status">{entries.length} kayıt</span>}
        </header>
        {!entries ? <RequestFeedback {...audit} /> : entries.length ? (
          <ol>
            {entries.map((entry) => {
              const Icon = auditIcons[entry.action] ?? History;
              return (
                <li key={entry.id}>
                  <span className="admin-event" data-action={entry.action}><Icon size={19} aria-hidden="true" /></span>
                  <div>
                    <strong>{auditLabels[entry.action] ?? "Diğer işlem"}</strong>
                    <time dateTime={entry.at}>{formatDate(entry.at)}</time>
                  </div>
                  <dl>
                    <div><dt>İşlemi yapan</dt><dd>{entry.actorName ?? "—"}</dd></div>
                    <div><dt>Hesap</dt><dd>{entry.targetName ?? "—"}</dd></div>
                  </dl>
                </li>
              );
            })}
          </ol>
        ) : <p className="empty-state">{term ? "Aramanıza uyan kayıt bulunamadı." : "Henüz işlem kaydı yok."}</p>}
      </section>
    </>
  );
}

export function Admin({ section, currentUserId }: { section: string; currentUserId: string }) {
  if (section === "roster") return <Roster />;
  return section === "audit" ? <Audit /> : <Users currentUserId={currentUserId} />;
}
