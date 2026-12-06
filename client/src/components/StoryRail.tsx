import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import { uploadMedia } from "../mediaUpload";
import { Avatar } from "./Avatar";
import { useSession } from "../store";
import type { Story } from "../types";

export function StoryRail() {
  const user = useSession((state) => state.user)!;
  const [stories, setStories] = useState<Story[]>([]);
  const [active, setActive] = useState<Story | null>(null);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [reply, setReply] = useState("");
  const [reactionSent, setReactionSent] = useState(false);
  const [reactionPending, setReactionPending] = useState(false);

  const load = () => api.get("/stories").then(({ data }) => setStories(data.stories)).catch((reason) => setError(errorMessage(reason)));
  useEffect(() => { void load(); }, []);

  const createStory = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      setError("Choose an image or video file.");
      return;
    }
    if (file.size > 150 * 1024 * 1024) {
      setError("Story media must be 150 MB or smaller.");
      return;
    }
    setUploading(true);
    setError("");
    setStatusMessage("");
    try {
      let data;
      if (import.meta.env.PROD) {
        const mediaUrl = await uploadMedia(file, "story");
        ({ data } = await api.post("/stories", { mediaUrl }));
      } else {
        const body = new FormData();
        body.append("media", file);
        ({ data } = await api.post("/stories", body));
      }
      if (data.pendingReview) {
        setStatusMessage("Your story is held for administrator review.");
      } else {
        await load();
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setUploading(false);
    }
  };

  const openStory = async (story: Story) => {
    setActive(story);
    setReply("");
    setReactionSent(false);
    setReactionPending(false);
    setStories((current) => current.map((item) => item._id === story._id ? { ...item, viewed: true } : item));
    try {
      await api.post(`/stories/${story._id}/view`);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const sendReaction = async (emoji = "") => {
    if (!active) return;
    try {
      const { data } = await api.post(`/stories/${active._id}/reaction`, { emoji, text: reply });
      if (data.pendingReview) {
        setStatusMessage("Your story reply is held for administrator review.");
        setReply("");
        setReactionPending(true);
        return;
      }
      setReactionSent(true);
      setReply("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const imageStory = stories.find((story) => story.author.id === user.id);
  const ordered = [...stories].sort((a, b) => Number(a.viewed) - Number(b.viewed));

  return (
    <>
      <section className="story-rail" aria-label="Stories">
        <div className="story-item story-create">
          <button className="story-avatar-button" onClick={() => imageStory && void openStory(imageStory)} aria-label={imageStory ? "View your story" : "Add a story"}>
            <span className="story-avatar-wrap"><Avatar user={user} size="md" ring={Boolean(imageStory)} />{!imageStory && <span className="story-add"><Plus size={12} /></span>}</span>
            <span className="story-name">{imageStory ? "Your story" : "Your moment"}</span>
          </button>
          <label className="story-add-link">{uploading ? "Uploading…" : <><Plus size={12} /> Add</>}<input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" hidden onChange={(event) => createStory(event.target.files?.[0])} /></label>
        </div>
        {ordered.filter((story) => story.author.id !== user.id).map((story) => (
          <button className={`story-item${story.viewed ? " story-seen" : ""}`} key={story._id} onClick={() => void openStory(story)}>
            <span className="story-avatar-wrap"><Avatar user={story.author} size="md" ring={!story.viewed} /></span>
            <span className="story-name">{story.author.username}</span>
          </button>
        ))}
        {error && <span className="story-error" role="status">{error}</span>}
        {statusMessage && <span className="story-error" role="status">{statusMessage}</span>}
      </section>
      {active && <div className="story-viewer" role="dialog" aria-modal="true" onClick={() => setActive(null)}>
        <div className="story-viewer-card" onClick={(event) => event.stopPropagation()}>
          <div className="story-progress"><span /></div>
          <header><Avatar user={active.author} size="sm" /><strong>{active.author.username}</strong><time>{new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(-Math.floor((Date.now() - new Date(active.createdAt).getTime()) / 3600000), "hour")}</time><button onClick={() => setActive(null)} aria-label="Close story">×</button></header>
          {active.mediaType === "video" ? <video src={active.mediaUrl} autoPlay controls playsInline onEnded={() => setActive(null)} /> : <img src={active.mediaUrl} alt={active.caption || `Story from ${active.author.username}`} />}
          {active.caption && <p>{active.caption}</p>}
          {active.author.id !== user.id && (reactionSent || reactionPending ? <div className="story-reaction-sent">{reactionPending ? "Your reply is held for review." : "Your reply was sent."}</div> : <form className="story-reply" onSubmit={(event) => { event.preventDefault(); void sendReaction(); }}><input value={reply} onChange={(event) => setReply(event.target.value)} placeholder="Reply (screened by OpenAI)…" maxLength={500} aria-label="Reply to story; text is screened by OpenAI" /><button type="button" onClick={() => void sendReaction("❤️")} aria-label="React with a heart">♥</button><button type="submit" disabled={!reply.trim()} aria-label="Send reply"><Plus size={16} /></button></form>)}
        </div>
      </div>}
    </>
  );
}
