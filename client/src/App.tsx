import { useEffect, useRef, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { api, errorMessage } from "./api";
import { useSession } from "./store";
import { Sidebar } from "./components/Sidebar";
import { LoginPage } from "./pages/LoginPage";
import { HomePage } from "./pages/HomePage";
import { ExplorePage } from "./pages/ExplorePage";
import { ProfilePage } from "./pages/ProfilePage";
import { ReelsPage } from "./pages/ReelsPage";
import { MessagesPage } from "./pages/MessagesPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AdminPage } from "./pages/AdminPage";
import { SavedPage } from "./pages/SavedPage";
import { disconnectSocket } from "./socket";

export default function App() {
  const user = useSession((state) => state.user);
  const setSession = useSession((state) => state.setSession);
  const initialized = useRef(false);
  const [checking, setChecking] = useState(true);
  const [sessionError, setSessionError] = useState("");

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    api.post("/auth/refresh")
      .then(({ data }) => setSession(data.user, data.accessToken))
      .catch(() => undefined)
      .finally(() => setChecking(false));
  }, [setSession]);

  if (checking) {
    return <main className="boot-screen"><div className="brand-mark">p</div><span className="loader" /></main>;
  }
  if (!user) {
    return <LoginPage onAuthenticated={(nextUser, token) => {
      setSession(nextUser, token);
      setSessionError("");
    }} sessionError={sessionError} />;
  }

  return (
    <div className="app-shell">
      <Sidebar onLogout={async () => {
        try {
          await api.post("/auth/logout");
        } catch (error) {
          setSessionError(errorMessage(error));
        }
        disconnectSocket();
        useSession.getState().clearSession();
      }} />
      {sessionError && <div className="global-toast" role="status">{sessionError}</div>}
      <main className="page-area">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/reels" element={<ReelsPage />} />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/saved" element={<SavedPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/u/:username" element={<ProfilePage />} />
          <Route path="/profile" element={<Navigate to={`/u/${user.username}`} replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
