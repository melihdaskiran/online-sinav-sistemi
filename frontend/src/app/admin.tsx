"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "./api";
import { formatDate, MutationFeedback, Panel, RequestFeedback, Table, useRequest, type FormState } from "./staff-ui";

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
    <Panel title="Kullanıcı oluştur">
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
        <label className="field"><span>İlk parola</span><input name="password" type="password" autoComplete="new-password" required minLength={14} maxLength={256} disabled={formState.pending} /></label>
        <MutationFeedback state={formState} />
        <button className="button button-primary" type="submit" disabled={formState.pending}>Kullanıcıyı oluştur</button>
      </form>
    </Panel>
  );
}

function Users({ currentUserId }: { currentUserId: string }) {
  const users = useRequest<User[]>("/users");
  const [action, setAction] = useState<AccountAction | null>(null);
  const [recovery, setRecovery] = useState<RecoveryCode | null>(null);
  const [status, setStatus] = useState<FormState>({});
  const actionHeading = useRef<HTMLHeadingElement>(null);
  const actionTrigger = useRef<HTMLButtonElement>(null);
  const usersHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (action || recovery) actionHeading.current?.focus();
    else if (status.success) usersHeading.current?.focus();
  }, [action, recovery, status.error, status.success]);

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
    actionTrigger.current?.focus();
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
    <div className="section-grid">
      <CreateUser onCreated={users.reload} />
      <div className="form-grid">
        {action && (
          <Panel title={actionDetails[action.kind].label} headingRef={actionHeading} description={`${action.user.name} (${action.user.email})`}>
            <div className="form-grid">
              <p className="muted">{actionDetails[action.kind].description}</p>
              <div className="question-actions">
                <button type="button" className="button button-secondary" disabled={status.pending} onClick={closeAction}>Vazgeç</button>
                <button type="button" className="button button-primary" disabled={status.pending} onClick={() => void confirmAction()}>
                  {status.pending ? "İşleniyor…" : "Onayla"}
                </button>
              </div>
              <MutationFeedback state={status} />
            </div>
          </Panel>
        )}
        {recovery && (
          <Panel title="Parola kurtarma kodu" headingRef={actionHeading} description={recovery.userName}>
            <div className="form-grid">
              <p className="muted">Kod bir kez kullanılabilir. Bu ekranı kapatmadan önce kodu hesap sahibine güvenli bir kanaldan iletin.</p>
              <label className="field"><span>Kurtarma kodu</span><input value={recovery.code} readOnly autoComplete="off" spellCheck={false} /></label>
              <p className="muted">Son kullanım zamanı <time dateTime={recovery.expiresAt}>{formatDate(recovery.expiresAt)}</time></p>
              <button type="button" className="button button-secondary" onClick={closeAction}>Kodu gizle</button>
            </div>
          </Panel>
        )}
        <Panel title="Kullanıcılar" headingRef={usersHeading}>
          {!action && <MutationFeedback state={status} />}
          {users.data ? users.data.length ? (
            <Table headings={["Ad", "E-posta", "Rol", "Durum", "İşlemler"]}>
              {users.data.map((user) => {
                const isCurrentUser = user.id === currentUserId;
                const statusAction = user.disabled ? "enable" : "disable";
                return (
                  <tr key={user.id}>
                    <th scope="row">{user.name}</th>
                    <td>{user.email}</td>
                    <td><span className="status-pill">{roleLabels[user.role]}</span></td>
                    <td><span className={`status-pill${user.disabled ? "" : " status-open"}`}>{user.disabled ? "Devre dışı" : "Etkin"}</span></td>
                    <td>{isCurrentUser ? <span className="muted">Bu hesap</span> : (
                      <div className="form-grid">
                        <button type="button" className="button button-secondary" disabled={status.pending} onClick={(event) => chooseAction(user, statusAction, event.currentTarget)} aria-label={`${user.name}: ${actionDetails[statusAction].label}`}>
                          {user.disabled ? "Etkinleştir" : "Devre dışı bırak"}
                        </button>
                        {!user.disabled && <button type="button" className="button button-secondary" disabled={status.pending} onClick={(event) => chooseAction(user, "recovery", event.currentTarget)} aria-label={`${user.name}: Kurtarma kodu oluştur`}>Kurtarma kodu</button>}
                      </div>
                    )}</td>
                  </tr>
                );
              })}
            </Table>
          ) : <p className="empty-state">Henüz kullanıcı bulunmuyor.</p> : <RequestFeedback {...users} />}
        </Panel>
      </div>
    </div>
  );
}

function Audit() {
  const audit = useRequest<AuditEntry[]>("/audit");

  return (
    <Panel title="İşlem geçmişi" description="Hesap yönetimi ve parola kurtarma işlemlerine ait son 100 kayıt.">
      {audit.data ? audit.data.length ? (
        <Table headings={["Zaman", "İşlem", "İşlemi yapan", "Hesap"]}>
          {audit.data.map((entry) => (
            <tr key={entry.id}>
              <td><time dateTime={entry.at}>{formatDate(entry.at)}</time></td>
              <th scope="row">{auditLabels[entry.action] ?? "Diğer işlem"}</th>
              <td>{entry.actorName ?? "—"}</td>
              <td>{entry.targetName ?? "—"}</td>
            </tr>
          ))}
        </Table>
      ) : <p className="empty-state">Henüz işlem kaydı yok.</p> : <RequestFeedback {...audit} />}
    </Panel>
  );
}

export function Admin({ section, currentUserId }: { section: string; currentUserId: string }) {
  return section === "audit" ? <Audit /> : <Users currentUserId={currentUserId} />;
}
