"use client";

import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, BarChart3, BookOpen, ClipboardList, ChevronRight, Eye, EyeOff, History, LayoutDashboard, Library,
  KeyRound, LockKeyhole, LogOut, Mail, PanelLeft, Shield, Users, UserRound, UsersRound, type LucideIcon,
} from "lucide-react";
import { api, ApiError, errorMessage } from "./api";
import { CampusScene } from "./campus-scene";
import { cleanDrafts, hasUnsyncedDraft } from "./draft-storage";
import { ThemePicker } from "./theme";
import { Student } from "./student";
import { Staff } from "./staff";

type Role = "student" | "instructor" | "admin";
type User = { id: string; name: string; email: string; role: Role };

const roleLabels: Record<Role, string> = {
  student: "Öğrenci",
  instructor: "Eğitmen",
  admin: "Yönetici",
};

const navigation: Record<Role, { id: string; label: string; short?: string; icon: LucideIcon }[]> = {
  student: [
    { id: "overview", label: "Sınavlarım", icon: LayoutDashboard },
    { id: "results", label: "Sonuçlarım", icon: BarChart3 },
  ],
  instructor: [
    { id: "exams", label: "Sınavlar", icon: ClipboardList },
    { id: "courses", label: "Dersler ve konular", short: "Dersler", icon: Library },
    { id: "questions", label: "Soru bankası", short: "Sorular", icon: BookOpen },
    { id: "groups", label: "Öğrenci grupları", short: "Gruplar", icon: UsersRound },
    { id: "reports", label: "Raporlar", icon: BarChart3 },
    { id: "risk", label: "Oturum inceleme", short: "Oturumlar", icon: Shield },
  ],
  admin: [
    { id: "users", label: "Kullanıcılar", icon: Users },
    { id: "roster", label: "Kurumlar", icon: Library },
    { id: "audit", label: "İşlem geçmişi", icon: History },
  ],
};

function Brand() {
  return (
    <div className="brand">
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="12" fill="var(--brand)" />
        <path fill="#cac2ff" d="M6 11q8 0 13 4v16q-5-4-13-4z" />
        <path fill="white" d="M34 11q-8 0-13 4v16q5-4 13-4z" />
        <path d="m12 18 3 3 6-7" fill="none" stroke="var(--brand)" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <strong>Online Sınav</strong>
    </div>
  );
}

function RecoverPassword({ email, onCancel, onSuccess }: { email: string; onCancel: () => void; onSuccess: (email: string) => void }) {
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);

  async function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const address = String(fields.get("email")).trim();
    const body = JSON.stringify({ email: address, code: String(fields.get("code")).trim(), newPassword: fields.get("password") });
    (form.elements.namedItem("code") as HTMLInputElement).value = "";
    (form.elements.namedItem("password") as HTMLInputElement).value = "";
    setIssue("");
    setBusy(true);

    try {
      await api<void>("/auth/recover", { method: "POST", body });
      onSuccess(address);
    } catch (error) {
      setIssue(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 id="login-title">Parolayı kurtar</h1>
      <p className="muted">Kurum yöneticinizden aldığınız tek kullanımlık kodu ve yeni parolanızı girin.</p>
      <form className="login-form" onSubmit={recover}>
        <label className="field"><span>E-posta adresi</span><input name="email" type="email" autoComplete="username" defaultValue={email} maxLength={254} required /></label>
        <label className="field"><span>Kurtarma kodu</span><input name="code" type="password" autoComplete="one-time-code" maxLength={128} required /></label>
        <label className="field"><span>Yeni parola</span><input name="password" type="password" autoComplete="new-password" minLength={14} maxLength={256} required /><small className="muted">En az 14 karakter kullanın.</small></label>
        {issue && <p className="inline-alert" role="alert">{issue}</p>}
        <button className="button button-primary login-submit" type="submit" disabled={busy}>{busy ? "Kaydediliyor…" : "Yeni parolayı kaydet"}<ArrowRight size={17} aria-hidden="true" /></button>
      </form>
      <button className="button button-secondary login-action" type="button" onClick={onCancel} disabled={busy}><ArrowLeft size={17} aria-hidden="true" />Oturum açmaya dön</button>
    </>
  );
}

function Login({ initialIssue, onSuccess }: { initialIssue: string; onSuccess: (user: User) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialIssue);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    if (!retryAt) return;
    const interval = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setRemaining(seconds);
      if (seconds === 0) setRetryAt(0);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [retryAt]);

  async function signIn(nextEmail: string, nextPassword: string) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      onSuccess(await api<User>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: nextEmail, password: nextPassword }),
      }));
    } catch (issue) {
      if (issue instanceof ApiError && issue.retryAfterSeconds) {
        setRemaining(issue.retryAfterSeconds);
        setRetryAt(Date.now() + issue.retryAfterSeconds * 1000);
      } else {
        setError(errorMessage(issue));
      }
    } finally {
      setShowPassword(false);
      setPassword("");
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && !remaining) void signIn(email.trim(), password);
  }

  return (
    <main className="login-shell">
      <section className="login-main" aria-labelledby="login-title">
        <header className="login-header"><Brand /><ThemePicker /></header>
        <div className="login-card">
          {recovering ? <RecoverPassword email={email} onCancel={() => setRecovering(false)} onSuccess={(address) => {
            setEmail(address);
            setNotice("Parola güncellendi. Yeni parolanızla oturum açabilirsiniz.");
            setRecovering(false);
          }} /> : <>
          <h1 id="login-title">Oturum aç</h1>
          <p className="muted">Devam etmek için kurum hesabınızı kullanın.</p>
          <form className="login-form" onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="login-email">E-posta adresi</label>
              <div className="login-input">
                <Mail size={19} aria-hidden="true" />
                <input id="login-email" type="email" autoComplete="username" placeholder="ad@kurum.edu.tr" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required />
              </div>
            </div>
            <div className="field login-password-field">
              <label htmlFor="login-password">Parola</label>
              <div className="login-input">
                <LockKeyhole size={19} aria-hidden="true" />
                <input id="login-password" type={showPassword ? "text" : "password"} autoComplete="current-password" placeholder="Parolanızı girin" maxLength={256} value={password} onChange={(event) => setPassword(event.target.value)} required />
                <button className="icon-button" type="button" aria-label={showPassword ? "Parolayı gizle" : "Parolayı göster"} onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                </button>
              </div>
              <button className="recovery-link" type="button" disabled={busy} onClick={() => {
                setError("");
                setNotice("");
                setPassword("");
                setShowPassword(false);
                setRecovering(true);
              }}>Parolayı kurtar</button>
            </div>
            {error && <p className="inline-alert" role="alert">{error}</p>}
            {notice && <p className="inline-alert" role="status">{notice}</p>}
            {remaining > 0 && <p className="inline-alert" role="status">Giriş sınırına ulaşıldı. Sayaç bittiğinde parolanızı yeniden girip oturum açabilirsiniz.</p>}
            <button className="button button-primary login-submit" disabled={busy || remaining > 0}>
              {busy ? "Oturum açılıyor…" : remaining ? `Tekrar denemeye ${remaining} sn` : "Oturum aç"}<ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>
          </>}
        </div>
        <p className="login-footer">Hesabınız yoksa kurum yöneticinizle iletişime geçin.</p>
      </section>
      <div className="login-art" aria-hidden="true"><CampusScene /></div>
    </main>
  );
}

function PasswordChange({ onSuccess }: { onSuccess: () => void }) {
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);

  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setIssue("");
    try {
      await api<void>("/auth/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: fields.get("current"), newPassword: fields.get("next") }),
      });
      onSuccess();
    } catch (error) {
      setIssue(errorMessage(error));
    } finally {
      form.reset();
      setBusy(false);
    }
  }

  return (
    <section className="content-panel password-panel" aria-labelledby="change-password">
      <header className="panel-title"><h1 id="change-password">Parolayı değiştir</h1></header>
      <form className="form-grid" onSubmit={change}>
        <label className="field"><span>Mevcut parola</span><input name="current" type="password" autoComplete="current-password" required maxLength={256} /></label>
        <label className="field"><span>Yeni parola</span><input name="next" type="password" autoComplete="new-password" required minLength={14} maxLength={256} /></label>
        <p className="muted">Yeni parola en az 14 karakter içermeli. Değişiklikten sonra yeniden oturum açın.</p>
        {issue && <p className="inline-alert" role="alert">{issue}</p>}
        <button type="submit" className="button button-primary" disabled={busy}>{busy ? "Kaydediliyor…" : "Parolayı kaydet"}</button>
      </form>
    </section>
  );
}

function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [section, setSection] = useState(navigation[user.role][0].id);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [compact, setCompact] = useState(false);
  const currentPage = navigation[user.role].find((entry) => entry.id === section);
  const roleLabel = roleLabels[user.role];
  const initials = user.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("tr");

  async function signOut() {
    if (user.role === "student" && hasUnsyncedDraft(user.id) &&
        !window.confirm("Sunucuya ulaşmamış sınav seçimin var. Çıkış yaparsan bu tarayıcıdaki bekleyen seçimler silinir. Çıkış yapılsın mı?")) return;
    setBusy(true);
    setIssue("");
    try {
      await api<void>("/auth/logout", { method: "POST" });
      onLogout();
    } catch (error) {
      setIssue(errorMessage(error));
      setBusy(false);
    }
  }

  let content: ReactNode;
  if (section === "password") {
    content = <PasswordChange onSuccess={onLogout} />;
  } else if (user.role === "student") {
    content = <Student userId={user.id} name={user.name} section={section} onSection={setSection} />;
  } else {
    content = <Staff role={user.role} section={section} currentUserId={user.id} />;
  }

  return (
    <div className="dashboard-shell" data-compact={compact}>
      <a className="skip-link" href="#main-content">İçeriğe geç</a>
      <aside className="sidebar">
        <Brand />
        <nav id="panel-navigation" aria-label="Panel menüsü" className="side-nav" data-role={user.role}>
          <span className="nav-label">Menü</span>
          {navigation[user.role].map(({ id, label, short, icon: Icon }) => (
            <button type="button" key={id} title={label} aria-label={label} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>
              <Icon size={18} strokeWidth={1.85} aria-hidden="true" /><span className={short ? "nav-full" : undefined}>{label}</span>
              {short && <span className="nav-short">{short}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button type="button" title="Parolayı değiştir" aria-current={section === "password" ? "page" : undefined} onClick={() => setSection("password")}>
            <KeyRound size={18} aria-hidden="true" /><span>Parolayı değiştir</span>
          </button>
          <button type="button" title="Çıkış yap" disabled={busy} onClick={signOut}>
            <LogOut size={18} aria-hidden="true" /><span>{busy ? "Çıkış yapılıyor…" : "Çıkış yap"}</span>
          </button>
        </div>
      </aside>

      <div className="dashboard-body">
        <header className="topbar">
          <div className="topbar-context">
            <button type="button" className="icon-button menu-button" aria-label={compact ? "Menüyü genişlet" : "Menüyü daralt"} aria-expanded={!compact} aria-controls="panel-navigation" onClick={() => setCompact(!compact)}>
              <PanelLeft size={19} aria-hidden="true" />
            </button>
            <span>{roleLabel} paneli</span>
            <ChevronRight size={15} aria-hidden="true" />
            <strong>{section === "password" ? "Parolayı değiştir" : currentPage?.label}</strong>
          </div>
          <ThemePicker />
          <div className="topbar-user" title={user.email}>
            <span className="topbar-avatar" aria-hidden="true">{initials || <UserRound size={18} />}</span>
            <span className="topbar-user-text"><strong>{user.name}</strong><small>{roleLabel}</small></span>
          </div>
        </header>
        <main className="dashboard-main" id="main-content">
          {issue && <p className="inline-alert" role="alert">{issue}</p>}
          {content}
        </main>
      </div>
    </div>
  );
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState("");

  useEffect(() => {
    cleanDrafts();
    const controller = new AbortController();
    let mounted = true;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 8_000);
    api<User>("/auth/me", { signal: controller.signal })
      .then((account) => { if (mounted) setUser(account); })
      .catch((error) => {
        if (!mounted) return;
        if (timedOut) {
          setIssue("Oturum kontrolü zaman aşımına uğradı. Giriş yapmayı tekrar deneyin.");
        } else if (!(error instanceof ApiError && error.status === 401)) {
          setIssue(errorMessage(error));
        }
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, []);

  if (loading) return <main className="loading-screen"><Brand /><p role="status">Oturum kontrol ediliyor…</p></main>;
  if (!user) return <Login initialIssue={issue} onSuccess={(account) => { setIssue(""); setUser(account); }} />;
  return <Dashboard key={user.id} user={user} onLogout={() => {
    if (user.role === "student") cleanDrafts(user.id);
    setUser(null);
  }} />;
}
