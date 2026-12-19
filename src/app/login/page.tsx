"use client";

import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { TrendingUp, Globe, Shield, Moon, Sun, Eye, EyeOff } from "lucide-react";
import { useTheme } from "@/lib/ThemeContext";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
      <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
      <path d="M9 18c2.43 0 4.467-.806 5.956-2.184l-2.908-2.258c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332C2.438 15.983 5.482 18 9 18z" fill="#34A853"/>
      <path d="M3.964 10.707c-.18-.54-.282-1.117-.282-1.707s.102-1.167.282-1.707V4.961H.957C.347 6.175 0 7.548 0 9s.348 2.825.957 4.039l3.007-2.332z" fill="#FBBC05"/>
      <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0 5.482 0 2.438 2.017.957 4.961L3.964 7.293C4.672 5.166 6.656 3.58 9 3.58z" fill="#EA4335"/>
    </svg>
  );
}

const content = {
  en: {
    tagline: "Your personal",
    highlight: "Search Console",
    tagline2: "command center",
    sub: "All your Google accounts, all your sites — one clean dashboard. No limits, no noise, no subscription.",
    features: [
      { title: "All accounts in one place", desc: "Connect multiple Google accounts and see all your GSC properties on a single dashboard." },
      { title: "Traffic at a glance", desc: "Sparkline charts for every site. Instantly spot winners, drops, and trends." },
      { title: "Your data, your server", desc: "Self-hosted. Your Search Console data never leaves your VPS." },
    ],
    getStarted: "Get started",
    signInSub: "Sign in with your Google account. The first account becomes the owner of this dashboard.",
    signIn: "Sign in with Google",
    signInSubOwner: "Sign in with your email and password. Google stays connected for Search Console and Analytics data.",
    signInSubBoth: "Sign in with the owner's Google account. Team members sign in with a password.",
    errBootstrapEmail: "This Google account may not set up this instance — it is not listed in OPENGSC_OWNER_EMAIL.",
    errUnavailable: "Sign-in is temporarily unavailable: the database did not answer. Try again in a moment.",
    bullets: ["Google connects your Search Console and Analytics data", "Connect multiple Google accounts", "Self-hosted on your VPS"],
  },
  ru: {
    tagline: "Твой личный",
    highlight: "Search Console",
    tagline2: "командный центр",
    sub: "Все Google аккаунты, все сайты — одна чистая панель. Без лимитов, без шума, без подписки.",
    features: [
      { title: "Все аккаунты в одном месте", desc: "Подключи несколько Google аккаунтов и смотри все GSC-сайты на одном экране." },
      { title: "Трафик с первого взгляда", desc: "Мини-графики для каждого сайта. Сразу видно рост, падения и тренды." },
      { title: "Твои данные, твой сервер", desc: "Self-hosted. Данные Search Console никуда не уходят с твоего VPS." },
    ],
    getStarted: "Войти",
    signInSub: "Войди через Google аккаунт. Первый аккаунт становится владельцем этого дашборда.",
    signIn: "Войти через Google",
    signInSubOwner: "Войди по email и паролю. Google остаётся подключён для данных Search Console и Analytics.",
    signInSubBoth: "Войди через Google-аккаунт владельца. Участники команды входят по паролю.",
    errBootstrapEmail: "Этот Google-аккаунт не может настроить инстанс — его нет в OPENGSC_OWNER_EMAIL.",
    errUnavailable: "Вход временно недоступен: база данных не ответила. Попробуй ещё раз чуть позже.",
    bullets: ["Google подключает данные Search Console и Analytics", "Можно подключить несколько аккаунтов", "Self-hosted на вашем VPS"],
  },
  uk: {
    tagline: "Твій особистий",
    highlight: "Search Console",
    tagline2: "командний центр",
    sub: "Всі Google акаунти, всі сайти — одна чиста панель. Без лімітів, без шуму, без підписки.",
    features: [
      { title: "Всі акаунти в одному місці", desc: "Підключи кілька Google акаунтів і дивись всі GSC-сайти на одному екрані." },
      { title: "Трафік з першого погляду", desc: "Міні-графіки для кожного сайту. Одразу видно зростання, падіння і тренди." },
      { title: "Твої дані, твій сервер", desc: "Self-hosted. Дані Search Console нікуди не залишають твій VPS." },
    ],
    getStarted: "Увійти",
    signInSub: "Увійди через Google акаунт. Перший акаунт стає власником цього дашборду.",
    signIn: "Увійти через Google",
    signInSubOwner: "Увійди за email і паролем. Google лишається підключеним для даних Search Console та Analytics.",
    signInSubBoth: "Увійди через Google-акаунт власника. Учасники команди входять за паролем.",
    errBootstrapEmail: "Цей Google-акаунт не може налаштувати інстанс — його немає в OPENGSC_OWNER_EMAIL.",
    errUnavailable: "Вхід тимчасово недоступний: база даних не відповіла. Спробуй ще раз трохи згодом.",
    bullets: ["Google підключає дані Search Console та Analytics", "Можна підключити кілька акаунтів", "Self-hosted на вашому VPS"],
  },
  fr: {
    tagline: "Votre",
    highlight: "Search Console",
    tagline2: "personnel",
    sub: "Tous vos comptes Google, tous vos sites — un tableau de bord épuré. Sans limites, sans bruit, sans abonnement.",
    features: [
      { title: "Tous vos comptes au même endroit", desc: "Connectez plusieurs comptes Google et voyez tous vos sites GSC sur un seul écran." },
      { title: "Le trafic d'un coup d'œil", desc: "Des mini-graphiques pour chaque site. Repérez aussitôt les gains, les chutes et les tendances." },
      { title: "Vos données, votre serveur", desc: "Self-hosted. Vos données Search Console ne quittent jamais votre VPS." },
    ],
    getStarted: "Commencer",
    signInSub: "Connectez-vous avec votre compte Google. Le premier compte devient propriétaire de ce tableau de bord.",
    signIn: "Se connecter avec Google",
    signInSubOwner: "Connectez-vous avec votre e-mail et votre mot de passe. Google reste connecté pour les données Search Console et Analytics.",
    signInSubBoth: "Connectez-vous avec le compte Google du propriétaire. Les membres de l'équipe se connectent avec un mot de passe.",
    errBootstrapEmail: "Ce compte Google ne peut pas configurer cette instance — il ne figure pas dans OPENGSC_OWNER_EMAIL.",
    errUnavailable: "Connexion momentanément indisponible : la base de données n'a pas répondu. Réessayez dans un instant.",
    bullets: ["Google fournit vos données Search Console et Analytics", "Connectez plusieurs comptes Google", "Self-hosted sur votre VPS"],
  },
  es: {
    tagline: "Tu",
    highlight: "Search Console",
    tagline2: "personal",
    sub: "Todas tus cuentas de Google, todos tus sitios — un panel limpio. Sin límites, sin ruido, sin suscripción.",
    features: [
      { title: "Todas las cuentas en un solo lugar", desc: "Conecta varias cuentas de Google y ve todos tus sitios de GSC en una sola pantalla." },
      { title: "El tráfico de un vistazo", desc: "Minigráficas para cada sitio. Detecta al instante las subidas, las caídas y las tendencias." },
      { title: "Tus datos, tu servidor", desc: "Self-hosted. Los datos de Search Console nunca salen de tu VPS." },
    ],
    getStarted: "Empezar",
    signInSub: "Inicia sesión con tu cuenta de Google. La primera cuenta pasa a ser la propietaria de este panel.",
    signIn: "Iniciar sesión con Google",
    signInSubOwner: "Inicia sesión con tu correo y contraseña. Google sigue conectado para los datos de Search Console y Analytics.",
    signInSubBoth: "Inicia sesión con la cuenta de Google del propietario. Los miembros del equipo entran con contraseña.",
    errBootstrapEmail: "Esta cuenta de Google no puede configurar esta instancia: no figura en OPENGSC_OWNER_EMAIL.",
    errUnavailable: "El inicio de sesión no está disponible: la base de datos no respondió. Inténtalo de nuevo en un momento.",
    bullets: ["Google conecta tus datos de Search Console y Analytics", "Conecta varias cuentas de Google", "Self-hosted en tu VPS"],
  },
  de: {
    tagline: "Dein persönliches",
    highlight: "Search Console",
    tagline2: "Kontrollzentrum",
    sub: "Alle deine Google-Konten, alle deine Websites — ein aufgeräumtes Dashboard. Keine Limits, kein Rauschen, kein Abo.",
    features: [
      { title: "Alle Konten an einem Ort", desc: "Verbinde mehrere Google-Konten und sieh alle deine GSC-Websites auf einem Bildschirm." },
      { title: "Traffic auf einen Blick", desc: "Mini-Diagramme für jede Website. Gewinner, Einbrüche und Trends sofort erkennen." },
      { title: "Deine Daten, dein Server", desc: "Self-hosted. Deine Search-Console-Daten verlassen nie deinen VPS." },
    ],
    getStarted: "Loslegen",
    signInSub: "Melde dich mit deinem Google-Konto an. Das erste Konto wird zum Besitzer dieses Dashboards.",
    signIn: "Mit Google anmelden",
    signInSubOwner: "Melde dich mit E-Mail und Passwort an. Google bleibt für Search-Console- und Analytics-Daten verbunden.",
    signInSubBoth: "Melde dich mit dem Google-Konto des Besitzers an. Teammitglieder melden sich mit einem Passwort an.",
    errBootstrapEmail: "Dieses Google-Konto darf diese Instanz nicht einrichten — es steht nicht in OPENGSC_OWNER_EMAIL.",
    errUnavailable: "Anmeldung vorübergehend nicht möglich: Die Datenbank hat nicht geantwortet. Versuche es gleich noch einmal.",
    bullets: ["Google liefert deine Search-Console- und Analytics-Daten", "Mehrere Google-Konten verbinden", "Self-hosted auf deinem VPS"],
  },
  zh: {
    tagline: "你的专属",
    highlight: "Search Console",
    tagline2: "指挥中心",
    sub: "所有 Google 账号、所有网站 —— 一个清爽的仪表盘。无限制、无干扰、无订阅。",
    features: [
      { title: "所有账号集中管理", desc: "连接多个 Google 账号，在同一块屏幕上查看所有 GSC 网站。" },
      { title: "流量一目了然", desc: "每个站点都有迷你走势图，立刻看出上涨、下跌和趋势。" },
      { title: "你的数据，你的服务器", desc: "Self-hosted。Search Console 数据永远不会离开你的 VPS。" },
    ],
    getStarted: "开始使用",
    signInSub: "用你的 Google 账号登录。第一个账号将成为本仪表盘的所有者。",
    signIn: "使用 Google 登录",
    signInSubOwner: "使用邮箱和密码登录。Google 仍保持连接，用于获取 Search Console 和 Analytics 数据。",
    signInSubBoth: "使用所有者的 Google 账号登录。团队成员使用密码登录。",
    errBootstrapEmail: "此 Google 账号不能初始化本实例 —— 它不在 OPENGSC_OWNER_EMAIL 列表中。",
    errUnavailable: "暂时无法登录：数据库没有响应。请稍后再试。",
    bullets: ["Google 用于连接 Search Console 和 Analytics 数据", "可连接多个 Google 账号", "Self-hosted 在你的 VPS 上"],
  },
  nl: {
    tagline: "Jouw persoonlijke",
    highlight: "Search Console",
    tagline2: "commandocentrum",
    sub: "Alle Google-accounts, alle websites — één overzichtelijk dashboard. Zonder limieten, zonder ruis, zonder abonnement.",
    features: [
      { title: "Alle accounts op één plek", desc: "Verbind meerdere Google-accounts en bekijk al je GSC-properties op één dashboard." },
      { title: "Verkeer in één oogopslag", desc: "Sparkline-grafieken voor elke website. Zie direct winnaars, dalingen en trends." },
      { title: "Jouw data, jouw server", desc: "Self-hosted. Je Search Console-data verlaat nooit je eigen VPS." },
    ],
    getStarted: "Aan de slag",
    signInSub: "Log in met je Google-account. Het eerste account wordt de eigenaar van dit dashboard.",
    signIn: "Inloggen met Google",
    signInSubOwner: "Log in met je e-mailadres en wachtwoord. Google blijft verbonden voor Search Console- en Analytics-data.",
    signInSubBoth: "Log in met het Google-account van de eigenaar. Teamleden loggen in met een wachtwoord.",
    errBootstrapEmail: "Dit Google-account kan deze instantie niet instellen — het staat niet in OPENGSC_OWNER_EMAIL.",
    errUnavailable: "Inloggen is tijdelijk niet beschikbaar: de database antwoordde niet. Probeer het zo opnieuw.",
    bullets: ["Google verbindt je Search Console- en Analytics-data", "Verbind meerdere Google-accounts", "Self-hosted op je eigen VPS"],
  },
};

const featureIcons = [
  <Globe size={18} key="globe" />,
  <TrendingUp size={18} key="trend" />,
  <Shield size={18} key="shield" />,
];

export default function LoginPage() {
  const { dark, setDark } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const c = content[language];

  // Which doors are open. The server enforces the same rule in the NextAuth `signIn` callback, so
  // this only decides what the page offers: until the answer arrives nothing is offered, which avoids
  // flashing a Google button that the next frame takes away.
  //
  // The `?error=` notice is read in the same callback, after mount rather than during render: the
  // server has no URL to read, and a notice present only on the client is a hydration mismatch.
  const [doors, setDoors] = useState<{ ownerExists: boolean; google: boolean; password: boolean } | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const settle = (body: { ownerExists: boolean; google: boolean; password: boolean }) => {
      if (!live) return;
      setDoors(body);
      setReason(new URLSearchParams(window.location.search).get("error"));
    };
    fetch("/api/auth/login-options", { cache: "no-store" })
      .then(res => res.ok ? res.json() : Promise.reject(new Error(String(res.status))))
      .then(settle)
      // Unknown state: offer both and let the server refuse.
      .catch(() => settle({ ownerExists: true, google: true, password: true }));
    return () => { live = false; };
  }, []);
  const pageNotice = reason === "bootstrap_email" ? c.errBootstrapEmail : reason === "unavailable" ? c.errUnavailable : null;
  const subtitle = !doors ? "" : !doors.ownerExists ? c.signInSub : doors.google ? c.signInSubBoth : c.signInSubOwner;

  return (
    <div style={{
      minHeight: "100vh",
      display: "flex",
      background: "var(--color-bg)",
      overflow: "hidden",
      position: "relative",
    }}>
      {/* ── Top-right controls ── */}
      <div style={{
        position: "fixed", top: "16px", right: "20px",
        display: "flex", alignItems: "center", gap: "8px",
        zIndex: 10,
      }}>
        {/* Language toggle */}
        <div style={{
          display: "flex", alignItems: "center",
          background: "var(--color-card)",
          border: "1px solid var(--color-border)",
          borderRadius: "8px", overflow: "hidden",
        }}>
          {(["en", "ru", "uk", "fr", "es", "de", "zh", "nl"] as const).map(lang => (
            <button
              key={lang}
              onClick={() => setLanguage(lang)}
              style={{
                padding: "6px 9px",
                fontSize: "12px", fontWeight: 600,
                border: "none", cursor: "pointer",
                background: language === lang ? "var(--color-accent-purple)" : "transparent",
                color: language === lang ? "#fff" : "var(--color-text-secondary)",
                transition: "all 0.15s",
                textTransform: "uppercase",
                letterSpacing: "0.04em",
              }}
            >
              {lang}
            </button>
          ))}
        </div>

        {/* Theme toggle */}
        <button
          onClick={() => setDark(!dark)}
          style={{
            display: "flex", alignItems: "center", gap: "6px",
            padding: "6px 12px",
            background: "var(--color-card)",
            border: "1px solid var(--color-border)",
            borderRadius: "8px",
            fontSize: "12px", fontWeight: 600,
            color: "var(--color-text-secondary)",
            cursor: "pointer", transition: "all 0.15s",
          }}
          onMouseOver={e => e.currentTarget.style.borderColor = "var(--color-accent-purple)"}
          onMouseOut={e => e.currentTarget.style.borderColor = "var(--color-border)"}
        >
          {dark
            ? <><Sun size={13} /> Light</>
            : <><Moon size={13} /> Dark</>}
        </button>
      </div>

      {/* ── Left panel ── */}
      <div style={{
        flex: "1 1 55%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "60px 64px",
        position: "relative",
      }}>
        {/* Background glow */}
        <div style={{
          position: "absolute", top: "10%", left: "-10%",
          width: "500px", height: "500px", borderRadius: "50%",
          background: "radial-gradient(ellipse, rgba(139,92,246,0.13) 0%, transparent 70%)",
          pointerEvents: "none",
        }} />

        {/* Logo */}
        <div style={{ marginBottom: "56px" }}>
          { }
          <img src="/logo.svg" alt="OpenGSC" height={36} style={{ display: "block" }} />
        </div>

        {/* Headline */}
        <h1 style={{
          fontSize: "48px", fontWeight: 800, lineHeight: 1.1,
          letterSpacing: "-0.04em", color: "var(--color-text-primary)",
          marginBottom: "20px", maxWidth: "480px",
        }}>
          {c.tagline}<br />
          <span style={{ color: "var(--color-accent-purple)" }}>{c.highlight}</span><br />
          {c.tagline2}
        </h1>
        <p style={{
          fontSize: "16px", color: "var(--color-text-secondary)",
          lineHeight: 1.7, marginBottom: "48px", maxWidth: "400px",
        }}>
          {c.sub}
        </p>

        {/* Features */}
        <div style={{ display: "flex", flexDirection: "column", gap: "20px", maxWidth: "420px" }}>
          {c.features.map((f, i) => (
            <div key={f.title} style={{ display: "flex", gap: "14px", alignItems: "flex-start" }}>
              <div style={{
                flexShrink: 0, width: "36px", height: "36px", borderRadius: "9px",
                background: "rgba(139,92,246,0.12)",
                border: "1px solid rgba(139,92,246,0.2)",
                display: "flex", alignItems: "center", justifyContent: "center",
                color: "var(--color-accent-purple)",
              }}>
                {featureIcons[i]}
              </div>
              <div>
                <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--color-text-primary)", marginBottom: "2px" }}>
                  {f.title}
                </div>
                <div style={{ fontSize: "13px", color: "var(--color-text-secondary)", lineHeight: 1.5 }}>
                  {f.desc}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Right panel ── */}
      <div style={{
        flex: "0 0 420px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "40px 48px",
        borderLeft: "1px solid var(--color-border)",
        background: "var(--color-card)",
        position: "relative",
      }}>
        <div style={{ width: "100%", maxWidth: "320px" }}>
          <h2 style={{ fontSize: "22px", fontWeight: 700, color: "var(--color-text-primary)", marginBottom: "8px" }}>
            {c.getStarted}
          </h2>
          <p style={{ fontSize: "13px", color: "var(--color-text-secondary)", marginBottom: "32px", lineHeight: 1.6 }}>
            {subtitle}
          </p>

          {pageNotice && <p style={{ margin: "-16px 0 16px", fontSize: 12, lineHeight: 1.5, color: "var(--color-accent-orange)" }}>{pageNotice}</p>}

          {!doors && <div style={{ height: "48px" }} />}

          {doors?.google && <button
            onClick={() => signIn("google", { callbackUrl: "/" })}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center", gap: "12px",
              width: "100%", padding: "14px 20px",
              borderRadius: "10px",
              background: "#fff",
              color: "#1f2937",
              fontSize: "15px", fontWeight: 600,
              border: "none", cursor: "pointer",
              boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
              transition: "box-shadow 0.2s, transform 0.15s",
            }}
            onMouseOver={e => {
              e.currentTarget.style.boxShadow = "0 6px 20px rgba(0,0,0,0.3)";
              e.currentTarget.style.transform = "translateY(-1px)";
            }}
            onMouseOut={e => {
              e.currentTarget.style.boxShadow = "0 2px 8px rgba(0,0,0,0.2)";
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            <GoogleIcon />
            {c.signIn}
          </button>}

          {/* A fresh instance has no one who could sign in with a password yet. With Google closed
              the form is the only door, so it opens straight away. */}
          {doors?.password && <MemberSignIn t={t as (key: string) => string} passwordOnly={!doors.google} />}


          <div style={{ margin: "28px 0", height: "1px", background: "var(--color-border)" }} />

          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {c.bullets.map(item => (
              <div key={item} style={{ fontSize: "12px", color: "var(--color-text-secondary)", display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ color: "var(--color-accent-green)", fontSize: "14px" }}>✓</span>
                {item}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}


/**
 * Password sign-in — for team members always, and for the owner once they have set a password.
 * Collapsed under the Google button while Google is still a login (an owner without a password);
 * open on its own once Google is closed, because then it is the only way in. A member's account has
 * no Google connection at all, on purpose: their own Search Console properties must not end up in
 * someone else's workspace.
 */
function MemberSignIn({ t, passwordOnly }: { t: (key: string) => string; passwordOnly: boolean }) {
  const reason = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("error");
  const [open, setOpen] = useState(passwordOnly || reason === "use_password" || reason === "owner_only");
  const [form, setForm] = useState({ email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Show/hide for the password field: a typo you cannot see is undiagnosable, and the fix
  // (reset on the server) costs minutes — the eye costs one click.
  const [reveal, setReveal] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    const result = await signIn("credentials", { ...form, redirect: false });
    setBusy(false);
    if (result?.error) { setError("invalid"); return; }
    window.location.assign(`${window.location.origin}/`);
  }

  const notice = reason === "use_password" ? t("loginErrorUsePassword")
    : reason === "owner_only" ? t("loginErrorOwnerOnly") : null;

  if (!open) {
    return <>
      {notice && <p style={{ marginTop: 12, fontSize: 12, lineHeight: 1.5, color: "var(--color-accent-orange)", textAlign: "center" }}>{notice}</p>}
      <button
      onClick={() => setOpen(true)}
      style={{ display: "block", width: "100%", marginTop: "13px", background: "transparent", border: 0, color: "var(--color-accent-blue)", fontSize: "12px", fontWeight: 650, cursor: "pointer" }}
      >{t("loginMemberToggle")}</button>
    </>;
  }

  return <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: passwordOnly ? 0 : 14 }}>
    {notice && <span style={{ fontSize: 12, lineHeight: 1.5, color: "var(--color-accent-orange)" }}>{notice}</span>}
    <input
      className="tool-input" type="email" required autoComplete="username" placeholder={t("teamEmail")}
      value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
    />
    <div style={{ position: "relative" }}>
      <input
        className="tool-input" type={reveal ? "text" : "password"} required autoComplete="current-password" placeholder={t("teamPassword")}
        value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
        style={{ paddingRight: 38 }}
      />
      <button type="button" onClick={() => setReveal(v => !v)} aria-label={reveal ? "hide password" : "show password"}
        title={reveal ? "hide password" : "show password"}
        style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", background: "transparent", border: 0, color: "var(--color-text-secondary)", cursor: "pointer", padding: 0 }}>
        {reveal ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
    {error && <span style={{ fontSize: 12, color: "var(--color-accent-red)" }}>{t("loginMemberFailed")}</span>}
    <button type="submit" disabled={busy} style={{ padding: "10px 14px", borderRadius: 9, border: 0, background: "var(--color-accent-blue)", color: "var(--color-on-accent)", fontSize: 14, fontWeight: 650, cursor: "pointer" }}>
      {busy ? "…" : t("loginMemberSubmit")}
    </button>
    {!passwordOnly && <span style={{ fontSize: 11, color: "var(--color-text-secondary)", textAlign: "center" }}>{t("loginMemberHint")}</span>}
    {/* There is no mailer behind this login: a forgotten password is reset from the server
        console, and the form must say so instead of leaving the operator to guess. */}
    <span style={{ fontSize: 11, lineHeight: 1.5, color: "var(--color-text-tertiary)", textAlign: "center" }}>{t("loginMemberForgot")}</span>
  </form>;
}
