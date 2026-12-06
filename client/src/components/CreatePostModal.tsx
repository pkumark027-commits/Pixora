import { ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api";
import { uploadMedia } from "../mediaUpload";
import { Avatar } from "./Avatar";
import { useSession } from "../store";
import type { Post } from "../types";

export function CreatePostModal({ onClose, onCreated }: { onClose: () => void; onCreated?: (post: Post) => void }) {
  const user = useSession((state) => state.user)!;
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [submittedForReview, setSubmittedForReview] = useState(false);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const chooseFile = (selected?: File) => {
    if (!selected) return;
    if (!selected.type.startsWith("image/")) {
      setError("Choose an image file.");
      return;
    }
    if (selected.size > 10 * 1024 * 1024) {
      setError("Images must be 10 MB or smaller.");
      return;
    }
    setError("");
    setFile(selected);
    setPreview(URL.createObjectURL(selected));
  };

  const publish = async () => {
    if (!file) {
      setError("Choose a photo before sharing.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      let data;
      if (import.meta.env.PROD) {
        const imageUrl = await uploadMedia(file, "post");
        ({ data } = await api.post("/posts", { imageUrl, caption }));
      } else {
        const body = new FormData();
        body.append("image", file);
        body.append("caption", caption);
        ({ data } = await api.post("/posts", body));
      }
      if (data.pendingReview) {
        setSubmittedForReview(true);
        return;
      }
      onCreated?.(data.post);
      onClose();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="create-modal" role="dialog" aria-modal="true" aria-labelledby="create-title">
        <header className="modal-header"><button className="icon-button" onClick={onClose} aria-label="Close"><X size={20} /></button><strong id="create-title">Create a post</strong><button className="text-button" onClick={publish} disabled={saving || !file || submittedForReview}>{saving ? "Checking…" : submittedForReview ? "Held for review" : "Share"}</button></header>
        <div className="create-content">
          <div className={`upload-preview${preview ? " has-image" : ""}`} onClick={() => inputRef.current?.click()}>
            {preview ? <img src={preview} alt="Selected post preview" /> : <div className="upload-prompt"><span className="upload-icon"><ImagePlus size={26} /></span><strong>Share a moment</strong><span>Choose an image from your device</span><button className="secondary-button" type="button">Select photo</button></div>}
            <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(event) => chooseFile(event.target.files?.[0])} />
            {preview && <button className="change-photo" onClick={(event) => { event.stopPropagation(); inputRef.current?.click(); }}>Change photo</button>}
          </div>
          <div className="create-caption">
            <div className="create-author"><Avatar user={user} size="sm" /><strong>{user.username}</strong></div>
            <textarea value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2200} placeholder="Write a caption… Add #hashtags to help others discover your post." />
            <small className="report-explainer">Captions are sent to OpenAI for harassment screening. Flagged posts are held for administrator review.</small>
            <span className="caption-count">{caption.length} / 2,200</span>
          </div>
        </div>
        {submittedForReview && <p className="auth-success modal-error" role="status">This post is held for administrator review and is hidden from other people for now.</p>}
        {error && <p className="form-error modal-error" role="alert">{error}</p>}
      </section>
    </div>
  );
}
