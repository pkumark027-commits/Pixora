import { Bell, Bookmark, Compass, House, LogOut, MessageCircle, Plus, Settings, UserRound, Video } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useState } from "react";
import { CreatePostModal } from "./CreatePostModal";
import { useSession } from "../store";

export function Sidebar({ onLogout }: { onLogout: () => void }) {
  const user = useSession((state) => state.user)!;
  const [showCreate, setShowCreate] = useState(false);
  const navItems = [
    { to: "/", label: "Home", icon: House, end: true },
    { to: "/explore", label: "Explore", icon: Compass, end: false },
    { to: "/reels", label: "Reels", icon: Video, end: false },
    { to: "/messages", label: "Messages", icon: MessageCircle, end: false },
    { to: "/notifications", label: "Notifications", icon: Bell, end: false },
    { to: "/saved", label: "Saved", icon: Bookmark, end: false },
    { to: `/u/${user.username}`, label: "Profile", icon: UserRound, end: false }
  ];

  return (
    <>
      <aside className="sidebar">
        <NavLink className="wordmark" to="/" aria-label="Pixora home">
          <span className="brand-mark">p</span><span className="wordmark-text">pixora<span className="wordmark-dot">.</span></span>
        </NavLink>
        <span className="sidebar-label">MENU</span>
        <nav className="side-nav">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={label} to={to} end={end} className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
              <Icon size={20} strokeWidth={1.8} /><span>{label}</span>
              {label === "Home" && <span className="nav-active-dot" />}
            </NavLink>
          ))}
          <button className="nav-link" onClick={() => setShowCreate(true)}>
            <span className="nav-icon-plus"><Plus size={17} /></span><span>Create post</span>
          </button>
          <NavLink to="/settings" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}><Settings size={20} /><span>Settings</span></NavLink>
          {user.role === "admin" && <NavLink to="/admin" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}><span className="nav-icon-plus">A</span><span>Admin</span></NavLink>}
        </nav>
        <div className="sidebar-bottom">
          <div className="mini-account">
            <span className="mini-avatar">{user.name.slice(0, 1).toUpperCase()}</span>
            <div className="mini-account-copy"><strong>{user.name}</strong><span>@{user.username}</span></div>
            <button className="icon-button logout-button" title="Log out" onClick={onLogout}><LogOut size={17} /></button>
          </div>
        </div>
      </aside>
      <nav className="mobile-nav">
        {navItems.filter(({ label }) => ["Home", "Explore", "Reels", "Messages"].includes(label)).map(({ to, label, icon: Icon, end }) => (
          <NavLink key={label} to={to} end={end} aria-label={label} className={({ isActive }) => isActive ? "mobile-active" : ""}>
            <Icon size={21} />
          </NavLink>
        ))}
        <button aria-label="Create post" onClick={() => setShowCreate(true)}><Plus size={22} /></button>
      </nav>
      {showCreate && <CreatePostModal onClose={() => setShowCreate(false)} />}
    </>
  );
}
