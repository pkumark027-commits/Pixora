import { AnimatePresence, motion } from "framer-motion";
import { Bookmark, Flag, Heart, MessageCircle, MoreHorizontal, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";
import type { Comment, Post } from "../types";
import { Avatar } from "./Avatar";
import { useSession } from "../store";

export function PostCard({ post, onChange, onDeleted }: { post: Post; onChange?: (postId: string, liked: boolean) => void; onDeleted?: (postId: string) => void }) {
  const user = useSession((state) => state.user)!;
  const [liked, setLiked] = useState(post.likedByMe);
  const [likes, setLikes] = useState(post.likesCount);
  const [commentCount, setCommentCount] = useState(post.commentsCount);
  const [saved, setSaved] = useState(false);
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [commentText, setCommentText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editCaption, setEditCaption] = useState(post.caption);

  const toggleLike = async () => {
    const previous = liked;
    setLiked(!previous);
    setLikes((count) => count + (previous ? -1 : 1));
    try {
      const { data } = await api.post(`/posts/${post._id}/like`);
      setLiked(data.liked);
      setLikes((count) => count + (data.liked === previous ? (data.liked ? 1 : -1) : 0));
      onChange?.(post._id, data.liked);
    } catch (reason) {
      setLiked(previous);
      setLikes(post.likesCount);
      setError(errorMessage(reason));
    }
  };

  const toggleComments = async () => {
    if (comments) {
      setComments(null);
      return;
    }
    try {
      const { data } = await api.get(`/posts/${post._id}/comments`);
      setComments(data.comments);
      setError("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const submitComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!commentText.trim()) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/posts/${post._id}/comments`, { text: commentText });
      if (data.pendingReview) {
        setError("Your comment is held for administrator review and is hidden from others for now.");
      } else {
        setComments((existing) => [...(existing ?? []), data.comment]);
        setCommentCount((count) => count + 1);
        setError("");
      }
      setCommentText("");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const toggleSave = async () => {
    setSaved((value) => !value);
    try {
      const { data } = await api.post(`/saved/${post._id}`);
      setSaved(data.saved);
    } catch (reason) {
      setSaved((value) => !value);
      setError(errorMessage(reason));
    }
  };

  const deletePost = async () => {
    if (!window.confirm("Delete this post? This cannot be undone.")) return;
    try {
      await api.delete(`/posts/${post._id}`);
      onDeleted?.(post._id);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const reportPost = async () => {
    try {
      await api.post("/reports", { targetType: "post", target: post._id, reason: "other", details: "Reported from the post menu." });
      setError("This post was sent to the moderation team.");
      setMenuOpen(false);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const saveCaption = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const { data } = await api.patch(`/posts/${post._id}`, { caption: editCaption });
      Object.assign(post, data.post);
      setError(data.pendingReview ? "Your updated caption is held for administrator review." : "");
      setEditing(false);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - new Date(post.createdAt).getTime()) / 60000));
  const timeLabel = elapsedMinutes < 60 ? ago.format(-elapsedMinutes, "minute") : elapsedMinutes < 1440 ? ago.format(-Math.floor(elapsedMinutes / 60), "hour") : ago.format(-Math.floor(elapsedMinutes / 1440), "day");

  return (
    <article className="post-card">
      <header className="post-header">
        <Link to={`/u/${post.author.username}`} className="post-author">
          <Avatar user={post.author} size="sm" ring />
          <span className="post-author-copy"><strong>{post.author.username}</strong><span>{post.author.name}</span></span>
        </Link>
        <div className="post-menu-wrap"><button className="icon-button" onClick={() => setMenuOpen((open) => !open)} aria-label="Post options"><MoreHorizontal size={20} /></button>{menuOpen && <div className="post-options">{post.author.id === user.id ? <><button onClick={() => { setEditing(true); setMenuOpen(false); }}>Edit caption</button><button className="safety-danger" onClick={() => void deletePost()}><Trash2 size={14} /> Delete post</button></> : <button onClick={() => void reportPost()}><Flag size={14} /> Report post</button>}</div>}</div>
      </header>
      <div className="post-image-wrap">
        <img className="post-image" src={post.image} alt={post.caption ? `Post by ${post.author.username}: ${post.caption}` : `Post by ${post.author.username}`} loading="lazy" />
      </div>
      <div className="post-actions">
        <div className="post-action-group">
          <motion.button whileTap={{ scale: 0.78 }} className={`icon-button action-heart${liked ? " liked" : ""}`} onClick={toggleLike} aria-label={liked ? "Unlike post" : "Like post"}>
            <Heart size={22} fill={liked ? "currentColor" : "none"} />
          </motion.button>
          <button className="icon-button" onClick={toggleComments} aria-label="View comments"><MessageCircle size={21} /></button>
          <button className="icon-button" aria-label="Share profile" onClick={async () => {
            const url = `${window.location.origin}/u/${post.author.username}`;
            try {
              if (navigator.share) await navigator.share({ title: `${post.author.name} on Pixora`, url });
              else {
                await navigator.clipboard.writeText(url);
                setError("Profile link copied.");
              }
            } catch (reason) {
              if (reason instanceof Error && reason.name !== "AbortError") setError("Could not share this profile.");
            }
          }}><Send size={20} /></button>
        </div>
        <button className={`icon-button${saved ? " saved-active" : ""}`} onClick={() => void toggleSave()} aria-label={saved ? "Remove saved post" : "Save post"}><Bookmark size={19} fill={saved ? "currentColor" : "none"} /></button>
      </div>
      {editing && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setEditing(false)}><form className="edit-modal edit-form" onSubmit={saveCaption}><header className="modal-header"><button type="button" className="icon-button" onClick={() => setEditing(false)} aria-label="Close">×</button><strong>Edit caption</strong><button className="text-button">Save</button></header><label>Caption<textarea value={editCaption} onChange={(event) => setEditCaption(event.target.value)} maxLength={2200} /></label>{error && <p className="form-error">{error}</p>}</form></div>}
      <div className="post-copy">
        <strong className="like-count">{likes.toLocaleString()} {likes === 1 ? "like" : "likes"}</strong>
        {post.caption && <p className="post-caption"><Link to={`/u/${post.author.username}`}><strong>{post.author.username}</strong></Link> {post.caption}</p>}
        {post.hashtags.length > 0 && <div className="post-tags">{post.hashtags.map((tag) => <span key={tag}>#{tag}</span>)}</div>}
        <button className="view-comments" onClick={toggleComments}>{comments ? "Hide comments" : `View all ${commentCount} comments`}</button>
        <time className="post-time">{timeLabel}</time>
        <AnimatePresence>
          {comments && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="comments-panel">
            {comments.map((comment) => <p key={comment._id} className="comment-row"><strong>{comment.author.username}</strong> {comment.text}</p>)}
            {comments.length === 0 && <p className="muted small-copy">No comments yet. Start the conversation.</p>}
          </motion.div>}
        </AnimatePresence>
        <small className="report-explainer">Comment text is sent to OpenAI for harassment screening.</small>
        <form className="comment-form" onSubmit={submitComment}>
          <input value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Add a comment…" maxLength={1000} aria-label="Add a comment" />
          <button type="submit" disabled={!commentText.trim() || busy}>{busy ? "…" : "Post"}</button>
        </form>
        {error && <p className="inline-message">{error}</p>}
      </div>
    </article>
  );
}
