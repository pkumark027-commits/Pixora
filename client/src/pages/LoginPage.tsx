import { ArrowRight, Eye, EyeOff, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import type { User } from "../types";

export function LoginPage({ onAuthenticated, sessionError }: { onAuthenticated: (user: User, token: string) => void; sessionError: string }) {
  const resetToken = new URLSearchParams(window.location.search).get("reset") ?? "";
  const verifyToken = new URLSearchParams(window.location.search).get("verify") ?? "";
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">(resetToken ? "reset" : "login");
  const [showPassword, setShowPassword] = useState(false);
  const [form, setForm] = useState({ email: "", password: "", username: "", name: "" });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!verifyToken) return;
    api.post("/auth/verify-email", { token: verifyToken })
      .then(({ data }) => setSuccess(data.message))
      .catch((reason) => setError(errorMessage(reason)));
  }, [verifyToken]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      if (mode === "forgot") {
        const { data } = await api.post("/auth/forgot-password", { email: form.email });
        setSuccess(data.message);
        return;
      }
      if (mode === "reset") {
        const { data } = await api.post("/auth/reset-password", { token: resetToken, password: form.password });
        setSuccess(data.message);
        setMode("login");
        window.history.replaceState({}, "", window.location.pathname);
        return;
      }
      const { data } = mode === "login"
        ? await api.post("/auth/login", { identifier: form.email.trim(), password: form.password })
        : await api.post("/auth/register", form);
      onAuthenticated(data.user, data.accessToken);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const update = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <main className="auth-page">
      <div className="auth-showcase">
        <div className="auth-brand"><span className="brand-mark">p</span><span>pixora<span className="wordmark-dot">.</span></span></div>
        <div className="showcase-copy">
          <div className="eyebrow"><Sparkles size={14} /> YOUR MOMENTS, IN FOCUS</div>
          <h1>A little more<br /><span>you.</span> A lot more<br />connection.</h1>
          <p>Find your people. Share what moves you. Make the everyday worth remembering.</p>
        </div>
        <div className="showcase-art" aria-hidden="true">
          <div className="art-glow" />
          <div className="art-frame art-frame-back"><div className="art-landscape landscape-back"><span /></div></div>
          <div className="art-frame art-frame-front"><div className="art-landscape landscape-front"><span /></div></div>
          <div className="art-note"><span>✦</span><div><strong>Find your kind of beautiful.</strong><small>little moments, shared</small></div></div>
          <span className="art-sparkle sparkle-one">✳</span><span className="art-sparkle sparkle-two">✦</span>
        </div>
        <div className="showcase-footer"><span>© 2026 Pixora</span><span>Made for the moments that matter.</span></div>
      </div>
      <section className="auth-panel">
        <div className="auth-card">
          <span className="auth-kicker">{mode === "login" ? "WELCOME BACK" : mode === "register" ? "YOUR NEXT CHAPTER" : "ACCOUNT SUPPORT"}</span>
          <h2>{mode === "login" ? "Good to see you." : mode === "register" ? "Create your account." : mode === "forgot" ? "Reset your password." : "Choose a new password."}</h2>
          <p className="auth-subtitle">{mode === "login" ? "Pick up right where your people are." : mode === "register" ? "A space for the things you want to share." : mode === "forgot" ? "We’ll email you a secure, time-limited link." : "Make it at least 8 characters long."}</p>
          {(mode === "login" || mode === "register") && <div className="auth-tabs" role="tablist">
            <button className={mode === "login" ? "selected" : ""} onClick={() => { setMode("login"); setError(""); setSuccess(""); }}>Sign in</button>
            <button className={mode === "register" ? "selected" : ""} onClick={() => { setMode("register"); setError(""); setSuccess(""); }}>Create account</button>
          </div>}
          <form onSubmit={submit} className="auth-form">
            {mode === "register" && <>
              <label>Your name<input required value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="How should we call you?" maxLength={60} /></label>
              <label>Username<div className="input-prefix"><span>@</span><input required value={form.username} onChange={(event) => update("username", event.target.value)} placeholder="yourname" minLength={3} maxLength={24} pattern="[A-Za-z0-9._]+" /></div></label>
            </>}
            {mode !== "reset" && <label>{mode === "login" ? "Email or username" : "Email address"}<input required type={mode === "login" ? "text" : "email"} autoComplete={mode === "login" ? "username" : "email"} value={form.email} onChange={(event) => update("email", event.target.value)} placeholder={mode === "login" ? "you@example.com or username" : "you@example.com"} /></label>}
            {(mode === "login" || mode === "register" || mode === "reset") && <label>Password<div className="password-field"><input required type={showPassword ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"} value={form.password} onChange={(event) => update("password", event.target.value)} placeholder={mode === "login" ? "Enter your password" : "At least 8 characters"} minLength={mode !== "login" ? 8 : undefined} maxLength={72} /><button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>}
            {(error || sessionError) && <p className="form-error" role="alert">{error || sessionError}</p>}
            {success && <p className="auth-success" role="status">{success}</p>}
            <button className="primary-button auth-submit" disabled={busy}>{busy ? "One moment…" : mode === "login" ? "Sign in" : mode === "register" ? "Create account" : mode === "forgot" ? "Send reset link" : "Update password"}<ArrowRight size={17} /></button>
          </form>
          {mode === "login" && <button className="forgot-link" onClick={() => { setMode("forgot"); setForm((current) => ({ ...current, email: "" })); setError(""); setSuccess(""); }}>Forgot your password?</button>}
          {(mode === "forgot" || mode === "reset") && <button className="forgot-link" onClick={() => { setMode("login"); setError(""); setSuccess(""); }}>Back to sign in</button>}
          <p className="auth-legal">By continuing, you agree to keep Pixora kind, safe, and yours.</p>
        </div>
        <span className="auth-corner-note">A place for your point of view <span>↗</span></span>
      </section>
    </main>
  );
}
