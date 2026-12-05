import { Bell, Heart, MessageCircle, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";
import { Avatar } from "../components/Avatar";
import { connectSocket } from "../socket";
import type { PixoraNotification } from "../types";

const icons: Record<string, typeof Bell> = {
  follow: UserPlus,
  follow_request: UserPlus,
  like: Heart,
  comment: MessageCircle,
  message: MessageCircle,
  mention: Bell,
  story_reply: Bell
};

export function NotificationsPage() {
  const [notifications, setNotifications] = useState<PixoraNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/notifications");
      setNotifications(data.notifications);
      setUnread(data.unreadCount);
      setError("");
      if (data.unreadCount) {
        await api.patch("/notifications/read", {});
        setUnread(0);
      }
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const socket = connectSocket();
    if (!socket) return;
    const receive = (notification: PixoraNotification) => {
      setNotifications((current) => [notification, ...current]);
      setUnread((count) => count + 1);
    };
    socket.on("notification:new", receive);
    return () => { socket.off("notification:new", receive); };
  }, []);

  return (
    <div className="notifications-page">
      <header className="messages-title"><span className="section-eyebrow">A LITTLE SOMETHING TO COME BACK TO</span><h1>Notifications<span className="heading-period">.</span>{unread > 0 && <span className="notification-total">{unread}</span>}</h1><p>Good things happen when we show up for each other.</p></header>
      {error && <div className="error-banner" role="alert">{error}<button onClick={() => void load()}>Retry</button></div>}
      {notifications.length ? <section className="notification-list">{notifications.map((item) => {
        const Icon = icons[item.kind] ?? Bell;
        return <Link key={item._id} to={item.kind === "message" ? "/messages" : `/u/${item.actor.username}`} className={`notification-row${item.readAt ? "" : " notification-unread"}`}><Avatar user={item.actor} size="md" /><span className="notification-icon"><Icon size={15} /></span><span className="notification-copy"><span><strong>{item.actor.username}</strong> {item.message}</span><time>{new Date(item.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time></span>{!item.readAt && <span className="notification-dot" />}</Link>;
      })}</section> : !error && <div className="empty-feed notification-empty"><div className="empty-orbit"><Bell size={23} /></div><h2>It’s a quiet moment.</h2><p>When someone connects with you, you’ll find it here.</p></div>}
    </div>
  );
}
