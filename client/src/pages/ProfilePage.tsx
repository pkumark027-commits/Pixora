import { ArrowUpRight, Ban, Camera, Check, Flag, Grid3X3, LockKeyhole, MessageCircle, MoreHorizontal, Pencil, ShieldCheck, Trash2, UserRound, UsersRound, VolumeX, UserPlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../api";
import { uploadMedia } from "../mediaUpload";
import { Avatar } from "../components/Avatar";
import { useSession } from "../store";
import type { Post, Reel, User } from "../types";

interface ProfileData {
  user: User;
  stats: { followers: number; following: number; posts: number; reels: number };
  followStatus: "none" | "pending" | "accepted" | "self";
  posts: Post[];
  reels: Reel[];
}

type ProfileTab = "posts" | "followers" | "following";

export function ProfilePage() {
  const { username = "" } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentUser = useSession((state) => state.user)!;
  const requestedTab = searchParams.get("tab");
  const activeTab: ProfileTab = requestedTab === "followers" || requestedTab === "following" ? requestedTab : "posts";
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [communityUsers, setCommunityUsers] = useState<User[]>([]);
  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState("");
  const [communityAttempt, setCommunityAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState("harassment");
  const [form, setForm] = useState({ name: "", bio: "", website: "", isPrivate: false });
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState("");
  const avatarInput = useRef<HTMLInputElement>(null);
  const privateLocked = Boolean(profile?.user.isPrivate && profile.user.id !== currentUser.id && profile.followStatus !== "accepted");

  const load = async () => {
    try {
      const { data } = await api.get(`/users/${encodeURIComponent(username)}`);
      setProfile(data);
      setForm({ name: data.user.name, bio: data.user.bio, website: data.user.website, isPrivate: data.user.isPrivate });
      setAvatarPreview(data.user.avatar);
      setError("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  useEffect(() => { void load(); }, [username]);

  useEffect(() => {
    if (!profile || activeTab === "posts" || privateLocked) return;
    let active = true;
    setCommunityLoading(true);
    setCommunityError("");
    setCommunityUsers([]);
    api.get<{ users: User[] }>(`/users/${encodeURIComponent(username)}/${activeTab}`)
      .then(({ data }) => {
        if (active) setCommunityUsers(data.users);
      })
      .catch((reason) => {
        if (active) setCommunityError(errorMessage(reason));
      })
      .finally(() => {
        if (active) setCommunityLoading(false);
      });
    return () => { active = false; };
  }, [username, activeTab, profile?.user.id, profile?.followStatus, privateLocked, communityAttempt]);

  const selectTab = (tab: ProfileTab) => {
    const nextParams = new URLSearchParams(searchParams);
    if (tab === "posts") nextParams.delete("tab");
    else nextParams.set("tab", tab);
    setSearchParams(nextParams);
  };

  const toggleFollow = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/users/${profile.user.id}/follow`);
      setProfile({ ...profile, followStatus: data.status, stats: { ...profile.stats, followers: profile.stats.followers + (data.status === "accepted" ? 1 : profile.followStatus === "accepted" ? -1 : 0) }, posts: data.status === "none" && profile.user.isPrivate ? [] : profile.posts });
      if (data.status === "none" || data.status === "pending") setProfile((current) => current ? { ...current, posts: [] } : current);
      else if (data.status === "accepted") void load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      let data;
      if (avatarFile && import.meta.env.PROD) {
        const avatar = await uploadMedia(avatarFile, "avatar");
        ({ data } = await api.patch("/users/me", { ...form, avatar }));
      } else {
        const body = new FormData();
        body.append("name", form.name);
        body.append("bio", form.bio);
        body.append("website", form.website);
        body.append("isPrivate", String(form.isPrivate));
        if (avatarFile) body.append("avatar", avatarFile);
        ({ data } = await api.patch("/users/me", body));
      }
      if (data.user) useSession.getState().setSession(data.user, useSession.getState().accessToken ?? "");
      await load();
      setAvatarFile(null);
      setEditing(false);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const startChat = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      const { data } = await api.post("/conversations", { userId: profile.user.id });
      navigate(`/messages?conversation=${data.conversation._id}`);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const relationshipAction = async (action: "block" | "mute" | "restrict") => {
    if (!profile) return;
    try {
      await api.post(`/relationships/${profile.user.id}`, { action });
      setSafetyOpen(false);
      setError(action === "block" ? "Account blocked. Their profile is no longer visible." : `Account ${action}ed.`);
      if (action === "block") navigate("/explore");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const deletePost = async (postId: string) => {
    if (!window.confirm("Delete this post? This cannot be undone.")) return;
    try {
      await api.delete(`/posts/${postId}`);
      setProfile((current) => current ? {
        ...current,
        stats: { ...current.stats, posts: Math.max(0, current.stats.posts - 1) },
        posts: current.posts.filter((post) => post._id !== postId)
      } : current);
      setError("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const submitReport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!profile) return;
    try {
      await api.post("/reports", { targetType: "user", target: profile.user.id, reason: reportReason });
      setReporting(false);
      setError("Thanks for helping keep Pixora safe. Your report was submitted for review.");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  if (error && !profile) return <div className="profile-error"><span>✳</span><h1>We couldn’t find this profile.</h1><p>{error}</p><Link className="secondary-button" to="/explore">Back to Explore</Link></div>;
  if (!profile) return <div className="profile-loading"><div className="skeleton profile-skeleton" /></div>;

  const isMine = profile.user.id === currentUser.id;
  const followLabel = profile.followStatus === "accepted" ? "Following" : profile.followStatus === "pending" ? "Requested" : "Follow";
  const tabs: { id: ProfileTab; label: string; count: number; icon: typeof Grid3X3 }[] = [
    { id: "posts", label: "Posts", count: profile.stats.posts, icon: Grid3X3 },
    { id: "followers", label: "Followers", count: profile.stats.followers, icon: UsersRound },
    { id: "following", label: "Following", count: profile.stats.following, icon: UserRound }
  ];

  return (
    <div className="profile-page">
      <div className="profile-cover"><span className="cover-orb cover-orb-one" /><span className="cover-orb cover-orb-two" /><span className="cover-caption">A little space to be yourself <span>✳</span></span></div>
      <section className="profile-header">
        <div className="profile-avatar"><Avatar user={profile.user} size="lg" /></div>
        <div className="profile-main">
          <div className="profile-name-row"><div><span className="section-eyebrow">PIXORA MEMBER</span><h1>{profile.user.name}</h1><p className="profile-handle">@{profile.user.username}{profile.user.isPrivate && <LockKeyhole size={13} />}</p></div>
            {isMine ? <button className="secondary-button profile-edit-button" onClick={() => setEditing(true)}><Pencil size={15} /> Edit profile</button> : <div className="profile-actions"><button className={`primary-button profile-follow-button${profile.followStatus === "accepted" ? " following-button" : ""}`} onClick={() => void toggleFollow()} disabled={busy}>{profile.followStatus === "accepted" ? <Check size={16} /> : profile.followStatus === "pending" ? <Check size={16} /> : <UserPlus size={16} />}{followLabel}</button><button className="secondary-button message-button" onClick={() => void startChat()} disabled={busy} aria-label="Message this user"><MessageCircle size={16} /></button><button className="secondary-button message-button" onClick={() => setSafetyOpen((open) => !open)} aria-label="Account safety options"><MoreHorizontal size={17} /></button></div>}
          </div>
          {safetyOpen && !isMine && <div className="safety-menu"><button onClick={() => void relationshipAction("mute")}><VolumeX size={15} /> Mute account</button><button onClick={() => void relationshipAction("restrict")}><ShieldCheck size={15} /> Restrict account</button><button onClick={() => { setSafetyOpen(false); setReporting(true); }}><Flag size={15} /> Report account</button><button className="safety-danger" onClick={() => void relationshipAction("block")}><Ban size={15} /> Block account</button></div>}
          <div className="profile-stats"><span><strong>{profile.stats.posts}</strong> posts</span><span><strong>{profile.stats.reels}</strong> reels</span><span><strong>{profile.stats.followers}</strong> followers</span><span><strong>{profile.stats.following}</strong> following</span></div>
          {profile.user.bio && <p className="profile-bio">{profile.user.bio}</p>}
          {profile.user.website && <a className="profile-website" href={profile.user.website.startsWith("http") ? profile.user.website : `https://${profile.user.website}`} target="_blank" rel="noreferrer">{profile.user.website} <ArrowUpRight size={13} /></a>}
        </div>
      </section>
      <div className="profile-divider">
        <div className="profile-tab-list" role="tablist" aria-label={`${profile.user.name}'s profile sections`}>
          {tabs.map(({ id, label, count, icon: Icon }) => <button
            key={id}
            id={`profile-tab-${id}`}
            className={`profile-tab-button${activeTab === id ? " active" : ""}`}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            aria-controls="profile-tab-panel"
            tabIndex={activeTab === id ? 0 : -1}
            onClick={() => selectTab(id)}
            onKeyDown={(event) => {
              const currentIndex = tabs.findIndex((tab) => tab.id === activeTab);
              const nextIndex = event.key === "ArrowRight" ? (currentIndex + 1) % tabs.length
                : event.key === "ArrowLeft" ? (currentIndex + tabs.length - 1) % tabs.length
                  : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
              if (nextIndex < 0) return;
              event.preventDefault();
              selectTab(tabs[nextIndex].id);
              document.getElementById(`profile-tab-${tabs[nextIndex].id}`)?.focus();
            }}
          ><Icon size={15} aria-hidden="true" /><span>{label}</span><span className="profile-tab-count">{count}</span></button>)}
        </div>
      </div>
      {error && <div className="error-banner">{error}</div>}
      <section id="profile-tab-panel" role="tabpanel" aria-labelledby={`profile-tab-${activeTab}`}>
        {activeTab === "posts" ? privateLocked
          ? <div className="private-state"><div><LockKeyhole size={26} /></div><h2>This little corner is private.</h2><p>Follow @{profile.user.username} to see their shared moments.</p><button className="primary-button" onClick={() => void toggleFollow()} disabled={busy}>{followLabel}</button></div>
          : profile.posts.length || profile.reels.length
            ? <div className="profile-content">
              {profile.posts.length > 0 && <section className="profile-content-group"><h2>Posts <span>{profile.posts.length}</span></h2><div className="profile-post-grid">{profile.posts.map((post) => <div className="profile-post-tile" key={post._id}><Link to={`/u/${profile.user.username}`}><img src={post.image} alt={post.caption || `Post by ${profile.user.username}`} loading="lazy" /><span>{post.caption}</span></Link>{isMine && <button className="profile-post-delete" onClick={() => void deletePost(post._id)} aria-label="Delete post"><Trash2 size={14} /></button>}</div>)}</div></section>}
              {profile.reels.length > 0 && <section className="profile-content-group"><h2>Reels <span>{profile.reels.length}</span></h2><div className="profile-reel-grid">{profile.reels.map((reel) => <article className="profile-reel-tile" key={reel._id}><video src={reel.videoUrl} controls playsInline preload="metadata" aria-label={`Reel by ${profile.user.username}`} /><p>{reel.caption || "A shared reel"}</p></article>)}</div></section>}
            </div>
            : <div className="profile-empty"><span>✳</span><h2>No moments shared yet.</h2>{isMine && <p>When you share something, it’ll find a home here.</p>}</div>
          : privateLocked
            ? <div className="private-state"><div><LockKeyhole size={26} /></div><h2>This little corner is private.</h2><p>Follow @{profile.user.username} to see their community.</p><button className="primary-button" onClick={() => void toggleFollow()} disabled={busy}>{followLabel}</button></div>
            : communityLoading
              ? <div className="profile-list-state" role="status">Loading {activeTab}…</div>
              : communityError
                ? <div className="profile-list-state" role="alert"><p>{communityError}</p><button className="secondary-button" onClick={() => setCommunityAttempt((attempt) => attempt + 1)}>Try again</button></div>
                : communityUsers.length
                  ? <div className="profile-community-list">{communityUsers.map((person) => <Link className="profile-community-person" key={person.id} to={`/u/${person.username}`}><Avatar user={person} size="md" /><span className="profile-community-copy"><strong>{person.name}</strong><span>@{person.username}{person.isPrivate ? " · Private account" : ""}</span></span><ArrowUpRight size={16} aria-hidden="true" /></Link>)}</div>
                  : <div className="profile-list-state" role="status">No {activeTab} to show yet.</div>}
      </section>
      {editing && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setEditing(false)}><section className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="edit-title"><header className="modal-header"><button className="icon-button" onClick={() => setEditing(false)} aria-label="Close"><X size={20} /></button><strong id="edit-title">Edit profile</strong><button className="text-button" onClick={() => (document.getElementById("profile-edit-form") as HTMLFormElement | null)?.requestSubmit()} disabled={busy}>{busy ? "Saving…" : "Save"}</button></header><form id="profile-edit-form" className="edit-form" onSubmit={saveProfile}><div className="profile-picture-editor"><div className="profile-picture-preview">{avatarPreview ? <img src={avatarPreview} alt="Profile preview" /> : <span>{profile.user.name.slice(0, 1).toUpperCase()}</span>}</div><button type="button" className="secondary-button" onClick={() => avatarInput.current?.click()}><Camera size={15} /> Change profile picture</button><input ref={avatarInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; setAvatarFile(file); setAvatarPreview(URL.createObjectURL(file)); }} /></div><label>Name<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={60} required /></label><label>Bio<textarea value={form.bio} onChange={(event) => setForm({ ...form, bio: event.target.value })} maxLength={160} /></label><label>Website<input value={form.website} onChange={(event) => setForm({ ...form, website: event.target.value })} maxLength={200} placeholder="yourwebsite.com" /></label><label className="privacy-toggle"><span><strong>Private account</strong><small>Only approved followers can see your posts.</small></span><input type="checkbox" checked={form.isPrivate} onChange={(event) => setForm({ ...form, isPrivate: event.target.checked })} /></label>{error && <p className="form-error">{error}</p>}</form></section></div>}
      {reporting && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setReporting(false)}><section className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="report-title"><header className="modal-header"><button className="icon-button" onClick={() => setReporting(false)} aria-label="Close"><X size={20} /></button><strong id="report-title">Report @{profile.user.username}</strong><button className="text-button" onClick={() => (document.getElementById("profile-report-form") as HTMLFormElement | null)?.requestSubmit()}>Submit</button></header><form id="profile-report-form" className="edit-form" onSubmit={submitReport}><p className="report-explainer">Reports are reviewed by the Pixora team. We don’t use automated predictions as proof of wrongdoing.</p><label>Why are you reporting this account?<select value={reportReason} onChange={(event) => setReportReason(event.target.value)}><option value="harassment">Harassment or bullying</option><option value="spam">Spam</option><option value="nudity">Nudity or sexual content</option><option value="violence">Violence or dangerous content</option><option value="other">Something else</option></select></label></form></section></div>}
    </div>
  );
}
