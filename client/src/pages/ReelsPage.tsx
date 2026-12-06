import { Heart, Pencil, Trash2, Upload, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";
import { uploadMedia } from "../mediaUpload";
import { Avatar } from "../components/Avatar";
import { useSession } from "../store";
import type { Reel } from "../types";

export function ReelsPage() {
  const [reels, setReels] = useState<Reel[]>([]);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [caption, setCaption] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [muted, setMuted] = useState(true);
  const [autoplay, setAutoplay] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/reels");
      setReels(data.reels);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    api.get("/settings").then(({ data }) => setAutoplay(data.usage.autoplay)).catch(() => undefined);
  }, [refresh]);

  const updateReel = (updated: Reel) => setReels((current) => current.map((reel) => reel._id === updated._id ? updated : reel));
  const removeReel = (reelId: string) => setReels((current) => current.filter((reel) => reel._id !== reelId));

  const publish = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) return;
    setUploading(true);
    setError("");
    setStatusMessage("");
    try {
      let data;
      if (import.meta.env.PROD) {
        const videoUrl = await uploadMedia(file, "reel");
        ({ data } = await api.post("/reels", { videoUrl, caption }));
      } else {
        const body = new FormData();
        body.append("video", file);
        body.append("caption", caption);
        ({ data } = await api.post("/reels", body));
      }
    if (data.pendingReview) {
      setCaption("");
      setFile(null);
      const input = document.getElementById("reel-file") as HTMLInputElement | null;
      if (input) input.value = "";
      setStatusMessage("Your reel is held for administrator review and is hidden from other people for now.");
      return;
    }
      setReels((current) => [data.reel, ...current]);
      setCaption("");
      setFile(null);
      const input = document.getElementById("reel-file") as HTMLInputElement | null;
      if (input) input.value = "";
      setError("");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="reels-page">
      <header className="reels-heading"><div><span className="section-eyebrow">SHORT FORM, FULL FEELING</span><h1>Reels<span className="heading-period">.</span></h1><p>Little loops of life, from your Pixora community.</p></div><button className="secondary-button" onClick={() => document.getElementById("reel-file")?.click()}><Upload size={15} /> Add a reel</button></header>
      <form className="reel-upload" onSubmit={publish}>
        <input id="reel-file" type="file" accept="video/mp4,video/webm,video/quicktime" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        {file && <><span className="reel-file-name">{file.name}</span><input aria-label="Reel caption; text is screened by OpenAI" placeholder="Add a caption and #hashtags (screened by OpenAI)" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2200} /><button className="primary-button" disabled={uploading}>{uploading ? "Uploading…" : "Share reel"}</button></>}
      </form>
      {error && <div className="error-banner" role="alert">{error}</div>}
      {statusMessage && <p className="inline-message" role="status">{statusMessage}</p>}
      {loading ? <div className="reels-loading" role="status">Loading reels…</div> : reels.length
        ? <div className="reels-feed">{reels.map((reel) => <ReelCard key={reel._id} reel={reel} muted={muted} autoplay={autoplay} onToggleMuted={() => setMuted((value) => !value)} onUpdated={updateReel} onDeleted={removeReel} onHeld={() => setStatusMessage("Your edited reel is held for administrator review and hidden from other people.")} />)}</div>
        : error
          ? <div className="empty-feed reels-empty"><h2>Reels couldn’t load.</h2><button className="secondary-button" onClick={() => void refresh()}>Try again</button></div>
          : <div className="empty-feed reels-empty"><div className="empty-orbit">▶</div><span className="section-eyebrow">THE FIRST FRAME IS YOURS</span><h2>No reels in the feed just yet.</h2><p>Share a short video from your device to kick things off.</p><button className="primary-button" onClick={() => document.getElementById("reel-file")?.click()}><Upload size={15} /> Add a reel</button></div>}
    </div>
  );
}

function ReelCard({ reel, muted, autoplay, onToggleMuted, onUpdated, onDeleted, onHeld }: {
  reel: Reel;
  muted: boolean;
  autoplay: boolean;
  onToggleMuted: () => void;
  onUpdated: (reel: Reel) => void;
  onDeleted: (reelId: string) => void;
  onHeld: () => void;
}) {
  const user = useSession((state) => state.user)!;
  const videoRef = useRef<HTMLVideoElement>(null);
  const counted = useRef(false);
  const [liked, setLiked] = useState(false);
  const [likes, setLikes] = useState(reel.likesCount);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [caption, setCaption] = useState(reel.caption);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isOwner = reel.author.id === user.id;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        if (autoplay) void video.play().catch(() => undefined);
        if (!counted.current) {
          counted.current = true;
          void api.post(`/reels/${reel._id}/view`).catch(() => undefined);
        }
      } else {
        video.pause();
      }
    }, { threshold: 0.65 });
    observer.observe(video);
    return () => observer.disconnect();
  }, [autoplay, reel._id]);

  const like = async () => {
    const next = !liked;
    setLiked(next);
    setLikes((count) => count + (next ? 1 : -1));
    try {
      const { data } = await api.post(`/reels/${reel._id}/like`);
      setLiked(data.liked);
      setLikes((count) => count + (data.liked === next ? 0 : data.liked ? 1 : -1));
    } catch (reason) {
      setLiked(!next);
      setLikes(reel.likesCount);
      setError(errorMessage(reason));
    }
  };

  const saveCaption = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const { data } = await api.patch(`/reels/${reel._id}`, { caption });
      if (data.pendingReview) {
        onDeleted(reel._id);
        onHeld();
      } else {
        onUpdated(data.reel);
      }
      setEditing(false);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const deleteReel = async () => {
    if (!window.confirm("Delete this reel? This cannot be undone.")) return;
    setDeleting(true);
    setError("");
    try {
      await api.delete(`/reels/${reel._id}`);
      onDeleted(reel._id);
    } catch (reason) {
      setError(errorMessage(reason));
      setDeleting(false);
    }
  };

  return (
    <article className="reel-card">
      <video ref={videoRef} className="reel-video" src={reel.videoUrl} loop playsInline muted={muted} controls />
      <button className="reel-audio" onClick={onToggleMuted} aria-label={muted ? "Unmute videos" : "Mute videos"}>{muted ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
      <div className="reel-details">
        <Link className="reel-author" to={`/u/${reel.author.username}`}><Avatar user={reel.author} size="sm" /><strong>{reel.author.username}</strong></Link>
        <button className={`reel-like${liked ? " liked" : ""}`} onClick={() => void like()} aria-label={liked ? "Unlike reel" : "Like reel"}><Heart size={22} fill={liked ? "currentColor" : "none"} /><span>{likes}</span></button>
        {editing
          ? <form className="reel-caption-edit" onSubmit={saveCaption}><textarea value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2200} aria-label="Edit reel caption" /><div><button type="submit" disabled={saving}>{saving ? "Saving…" : "Save caption"}</button><button type="button" onClick={() => { setCaption(reel.caption); setEditing(false); }} disabled={saving} aria-label="Cancel caption edit"><X size={14} /></button></div></form>
          : reel.caption && <p>{reel.caption}</p>}
        <span className="reel-views">{reel.viewsCount.toLocaleString()} plays · @{user.username} is here</span>
        {isOwner && !editing && <div className="reel-owner-actions"><button onClick={() => setEditing(true)} disabled={deleting}><Pencil size={13} /> Edit caption</button><button onClick={() => void deleteReel()} disabled={deleting}>{deleting ? "Deleting…" : <><Trash2 size={13} /> Delete</>}</button></div>}
        {error && <span className="reel-error" role="status">{error}</span>}
      </div>
    </article>
  );
}
