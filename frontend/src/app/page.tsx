"use client";

import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, BarChart3, BookOpen, ClipboardList, GraduationCap, History, LayoutDashboard, Library,
  LogOut, Shield, Users, UserRound, UsersRound, type LucideIcon,
} from "lucide-react";
import { api, ApiError, errorMessage } from "./api";
import { PaperIllustration } from "./paper-illustration";
import { Student } from "./student";
import { Staff } from "./staff";

type Role = "student" | "instructor" | "admin";
type User = { id: string; name: string; email: string; role: Role };

const roleLabels: Record<Role, string> = {
  student: "Öğrenci",
  instructor: "Eğitmen",
  admin: "Yönetici",
};

const navigation: Record<Role, { id: string; label: string; icon: LucideIcon }[]> = {
  student: [
    { id: "overview", label: "Sınavlarım", icon: LayoutDashboard },
    { id: "results", label: "Sonuçlarım", icon: BarChart3 },
  ],
  instructor: [
    { id: "exams", label: "Sınavlar", icon: ClipboardList },
    { id: "courses", label: "Dersler ve konular", icon: Library },
    { id: "questions", label: "Soru bankası", icon: BookOpen },
    { id: "groups", label: "Öğrenci grupları", icon: UsersRound },
    { id: "reports", label: "Raporlar", icon: BarChart3 },
    { id: "risk", label: "Oturum inceleme", icon: Shield },
  ],
  admin: [
    { id: "users", label: "Kullanıcılar", icon: Users },
    { id: "audit", label: "İşlem geçmişi", icon: History },
  ],
};

function Brand({ dark = false }: { dark?: boolean }) {
  return (
    <div className={`brand${dark ? " brand-dark" : ""}`}>
      <span className="brand-symbol"><GraduationCap size={21} strokeWidth={2} aria-hidden="true" /></span>
      <span><strong>Online Sınav</strong><small>Ölçme ve değerlendirme</small></span>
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
      <h2 id="login-title">Parolayı kurtar</h2>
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
      <section className="login-story" aria-label="Online Sınav Sistemi">
        <Brand />
        <div className="login-story-content">
          <p className="login-kicker"><span className="login-kicker-dot" />Dijital sınav platformu</p>
          <h1>Online Sınav Sistemi</h1>
          <p>Sınav hazırla, sınava katıl ve sonuçları tek yerden incele.</p>
          <div className="login-illustration" aria-hidden="true"><PaperIllustration /></div>
        </div>
        <p className="login-footer">Bilgisayar Mühendisliği · Bitirme Projesi</p>
      </section>

      <section className="login-main" aria-labelledby="login-title">
        <div className="login-card">
          {recovering ? <RecoverPassword email={email} onCancel={() => setRecovering(false)} onSuccess={(address) => {
            setEmail(address);
            setNotice("Parola güncellendi. Yeni parolanızla oturum açabilirsiniz.");
            setRecovering(false);
          }} /> : <>
          <h2 id="login-title">Oturum aç</h2>
          <p className="muted">Kurum yöneticinizin oluşturduğu hesabınızla giriş yapın.</p>
          <form className="login-form" onSubmit={handleSubmit}>
            <label className="field">
              <span>E-posta adresi</span>
              <input type="email" autoComplete="username" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required />
            </label>
            <label className="field">
              <span>Parola</span>
              <input type="password" autoComplete="current-password" maxLength={256} value={password} onChange={(event) => setPassword(event.target.value)} required />
            </label>
            {error && <p className="inline-alert" role="alert">{error}</p>}
            {notice && <p className="inline-alert" role="status">{notice}</p>}
            {remaining > 0 && <p className="inline-alert" role="status">Giriş sınırına ulaşıldı. Sayaç bittiğinde parolanızı yeniden girip oturum açabilirsiniz.</p>}
            <button className="button button-primary login-submit" disabled={busy || remaining > 0}>
              {busy ? "Oturum açılıyor…" : remaining ? `Tekrar denemeye ${remaining} sn` : "Oturum aç"}<ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>
          <button className="button button-secondary login-action" type="button" disabled={busy} onClick={() => {
            setError("");
            setNotice("");
            setPassword("");
            setRecovering(true);
          }}>Parolayı kurtar</button>
          </>}
        </div>
      </section>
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
    <section className="content-panel" aria-labelledby="change-password">
      <header className="panel-title"><h2 id="change-password">Parolayı değiştir</h2></header>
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
  const currentPage = navigation[user.role].find((entry) => entry.id === section);
  const roleLabel = roleLabels[user.role];
  const initials = user.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("tr");

  async function signOut() {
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
    <div className="dashboard-shell">
      <a className="skip-link" href="#main-content">İçeriğe geç</a>
      <aside className="sidebar">
        <Brand />
        <nav aria-label="Panel menüsü" className="side-nav">
          {navigation[user.role].map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>
              <Icon size={18} strokeWidth={1.85} aria-hidden="true" /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button type="button" onClick={() => setSection("password")}>Parolayı değiştir</button>
          <button type="button" disabled={busy} onClick={signOut}><LogOut size={18} aria-hidden="true" />{busy ? "Çıkış yapılıyor…" : "Çıkış yap"}</button>
        </div>
      </aside>

      <div className="dashboard-body">
        <header className="topbar">
          <div className="topbar-context"><span>{roleLabel} paneli</span><i>/</i><strong>{section === "password" ? "Parolayı değiştir" : currentPage?.label}</strong></div>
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

  if (loading) return <main className="loading-screen"><Brand dark /><p role="status">Oturum kontrol ediliyor…</p></main>;
  if (!user) return <Login initialIssue={issue} onSuccess={(account) => { setIssue(""); setUser(account); }} />;
  return <Dashboard key={user.id} user={user} onLogout={() => setUser(null)} />;
}
