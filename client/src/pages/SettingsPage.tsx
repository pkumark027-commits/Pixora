import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api";
import { useSession } from "../store";

interface Preferences {
  seconds: number;
  reminderMinutes: number;
  quietMode: boolean;
  autoplay: boolean;
}

export function SettingsPage() {
  const user = useSession((state) => state.user)!;
  const setSession = useSession((state) => state.setSession);
  const clearSession = useSession((state) => state.clearSession);
  const [preferences, setPreferences] = useState<Preferences>({ seconds: 0, reminderMinutes: 60, quietMode: false, autoplay: true });
  const [isPrivate, setIsPrivate] = useState(false);
  const [relationships, setRelationships] = useState<Array<{ _id: string; kind: string; target: { _id: string; username: string; name: string } }>>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const reminderNotified = useRef(false);

  useEffect(() => {
    Promise.all([api.get("/settings"), api.get("/relationships")]).then(([settings, relationshipData]) => {
      setIsPrivate(settings.data.isPrivate);
      setPreferences(settings.data.usage);
      setRelationships(relationshipData.data.relationships);
    }).catch((reason) => setError(errorMessage(reason)));
  }, []);

  useEffect(() => {
    const limitSeconds = preferences.reminderMinutes * 60;
    if (!reminderNotified.current && preferences.seconds >= limitSeconds) {
      reminderNotified.current = true;
      setNotice("You’ve reached your daily reminder. A little break might feel good.");
    }
  }, [preferences.reminderMinutes, preferences.seconds]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      api.post("/usage/heartbeat", { seconds: 30 })
        .then(({ data }) => setPreferences((current) => ({ ...current, seconds: data.seconds })))
        .catch(() => undefined);
    }, 30000);
    return () => window.clearInterval(interval);
  }, []);

  const save = async (updates: Record<string, unknown>) => {
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const { data } = await api.patch("/settings", updates);
      if (data.isPrivate !== undefined) setIsPrivate(data.isPrivate);
      if (data.usage) setPreferences((current) => ({ ...current, ...data.usage }));
      if (data.isPrivate !== undefined) setSession({ ...user, isPrivate: data.isPrivate }, useSession.getState().accessToken!);
      setNotice("Your preferences have been saved.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const removeRelationship = async (item: typeof relationships[number]) => {
    const action = item.kind === "block" ? "unblock" : item.kind === "mute" ? "unmute" : "unrestrict";
    try {
      await api.post(`/relationships/${item.target._id}`, { action });
      setRelationships((current) => current.filter((entry) => entry._id !== item._id));
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const { data } = await api.patch("/auth/password", { currentPassword, newPassword });
      setSession(data.user, data.accessToken);
      setCurrentPassword("");
      setNewPassword("");
      setNotice("Your password has been updated.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const sendVerification = async () => {
    setSaving(true);
    try {
      const { data } = await api.post("/auth/email-verification");
      setNotice(data.message);
      setError("");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const deleteAccount = async () => {
    if (!window.confirm("Delete your Pixora account and its content? This cannot be undone.")) return;
    try {
      await api.delete("/auth/account");
      clearSession();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const minutes = Math.floor(preferences.seconds / 60);
  const hours = Math.floor(minutes / 60);

  return (
    <div className="settings-page">
      <header className="messages-title"><span className="section-eyebrow">YOUR ACCOUNT, YOUR WAY</span><h1>Settings<span className="heading-period">.</span></h1><p>A few thoughtful controls for your Pixora experience.</p></header>
      {error && <div className="error-banner" role="alert">{error}</div>}
      {notice && <p className="settings-notice" role="status">{notice}</p>}
      <div className="settings-grid">
        <section className="settings-card"><span className="settings-icon">◉</span><span className="section-eyebrow">WHO GETS TO SEE</span><h2>Privacy</h2><p>Keep your profile open to everyone or approve people before they follow you.</p><label className="setting-row"><span><strong>Private account</strong><small>New followers need your approval.</small></span><input type="checkbox" checked={isPrivate} onChange={(event) => { setIsPrivate(event.target.checked); void save({ isPrivate: event.target.checked }); }} /></label></section>
        <section className="settings-card"><span className="settings-icon">◷</span><span className="section-eyebrow">YOUR DAY, IN PERSPECTIVE</span><h2>Time &amp; wellbeing</h2><p>Your screen time is recorded locally to your Pixora account, one day at a time.</p><div className="time-total"><strong>{hours > 0 ? `${hours}h ` : ""}{minutes % 60}m</strong><span>today on Pixora</span></div><label className="setting-row"><span><strong>Daily reminder</strong><small>Get a gentle nudge after this time.</small></span><select value={preferences.reminderMinutes} onChange={(event) => { const reminderMinutes = Number(event.target.value); setPreferences((current) => ({ ...current, reminderMinutes })); void save({ reminderMinutes }); }}><option value={30}>30 minutes</option><option value={60}>1 hour</option><option value={90}>1.5 hours</option><option value={120}>2 hours</option></select></label><label className="setting-row"><span><strong>Quiet mode</strong><small>Pause notification delivery preferences.</small></span><input type="checkbox" checked={preferences.quietMode} onChange={(event) => { setPreferences((current) => ({ ...current, quietMode: event.target.checked })); void save({ quietMode: event.target.checked }); }} /></label><label className="setting-row"><span><strong>Video autoplay</strong><small>Play visible reels automatically.</small></span><input type="checkbox" checked={preferences.autoplay} onChange={(event) => { setPreferences((current) => ({ ...current, autoplay: event.target.checked })); void save({ autoplay: event.target.checked }); }} /></label></section>
        <section className="settings-card"><span className="settings-icon">✉</span><span className="section-eyebrow">KEEP YOUR ACCOUNT SECURE</span><h2>Account security</h2><p>{user.isVerified ? "Your email address has been verified." : "Verify your email so account recovery reaches you."}</p>{!user.isVerified && <button className="secondary-button security-verify" onClick={() => void sendVerification()} disabled={saving}>Send verification email</button>}<form className="password-change-form" onSubmit={changePassword}><label>Current password<input type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label><label>New password<input type="password" autoComplete="new-password" minLength={8} maxLength={72} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label><button className="secondary-button" disabled={saving}>{saving ? "Saving…" : "Change password"}</button></form></section>
        <section className="settings-card settings-relationships"><span className="settings-icon">⌑</span><span className="section-eyebrow">PEACE OF MIND</span><h2>Muted, restricted &amp; blocked</h2><p>Review and restore the accounts you’ve hidden from your experience.</p>{relationships.length ? relationships.map((item) => <div className="relationship-row" key={item._id}><span><strong>{item.target.name}</strong><small>@{item.target.username} · {item.kind}</small></span><button className="secondary-button" onClick={() => void removeRelationship(item)}>Undo</button></div>) : <div className="settings-empty">No accounts in this list.</div>}</section>
      </div>
      <section className="danger-zone"><div><strong>Delete account</strong><span>Permanently remove your account, profile, and Pixora content.</span></div><button className="danger-button" onClick={() => void deleteAccount()}>Delete my account</button></section>
      {saving && <span className="saving-indicator">Saving…</span>}
    </div>
  );
}
