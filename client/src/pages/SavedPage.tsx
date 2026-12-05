import { Bookmark } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";
import type { Post } from "../types";
import { PostCard } from "../components/PostCard";

export function SavedPage() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get("/saved").then(({ data }) => setPosts(data.posts)).catch((reason) => setError(errorMessage(reason))).finally(() => setLoading(false));
  }, []);

  return (
    <div className="saved-page"><header className="messages-title"><span className="section-eyebrow">KEEP THE MOMENTS CLOSE</span><h1>Saved<span className="heading-period">.</span></h1><p>Posts you’ve bookmarked for another day.</p></header>
      {error && <div className="error-banner" role="alert">{error}</div>}
      {loading ? <div className="skeleton saved-skeleton" /> : posts.length ? <div className="saved-posts">{posts.map((post) => <PostCard key={post._id} post={post} onDeleted={(postId) => setPosts((existing) => existing.filter((item) => item._id !== postId))} />)}</div> : <div className="empty-feed notification-empty"><div className="empty-orbit"><Bookmark size={23} /></div><h2>A small collection, waiting to happen.</h2><p>Save a post when you want to come back to it.</p></div>}
    </div>
  );
}
