import { ArrowDown, ArrowUpRight, Compass, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";
import type { Post, User } from "../types";
import { Avatar } from "../components/Avatar";
import { CreatePostModal } from "../components/CreatePostModal";
import { PostCard } from "../components/PostCard";
import { useSession } from "../store";
import { StoryRail } from "../components/StoryRail";

interface FollowRequest {
  id: string;
  user: Pick<User, "name" | "username" | "avatar">;
}

export function HomePage() {
  const user = useSession((state) => state.user)!;
  const [posts, setPosts] = useState<Post[]>([]);
  const [suggested, setSuggested] = useState<User[]>([]);
  const [requests, setRequests] = useState<FollowRequest[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  const loadFeed = useCallback(async (nextCursor?: string, append = false) => {
    try {
      setError("");
      const { data } = await api.get("/posts", { params: { mode: "following", cursor: nextCursor } });
      setPosts((existing) => append ? [...existing, ...data.posts] : data.posts);
      setCursor(data.nextCursor);
      setHasMore(Boolean(data.nextCursor));
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed();
    api.get("/users/suggested").then(({ data }) => setSuggested(data.users)).catch(() => undefined);
    api.get("/users/follow-requests").then(({ data }) => setRequests(data.requests)).catch(() => undefined);
  }, [loadFeed]);

  const answerRequest = async (request: FollowRequest, action: "accept" | "decline") => {
    try {
      await api.post(`/users/follow-requests/${request.id}`, { action });
      setRequests((current) => current.filter((entry) => entry.id !== request.id));
      if (action === "accept") void loadFeed();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const follow = async (person: User) => {
    try {
      await api.post(`/users/${person.id}/follow`);
      setSuggested((current) => current.filter((entry) => entry.id !== person.id));
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  return (
    <div className="home-layout">
      <section className="feed-column">
        <header className="page-heading">
          <div><span className="section-eyebrow">YOUR LITTLE CORNER</span><h1>Good afternoon, {user.name.split(" ")[0]}<span className="heading-period">.</span></h1><p>A fresh look at what your people are sharing.</p></div>
          <button className="primary-button create-top-button" onClick={() => setShowCreate(true)}><Plus size={17} /> Create</button>
        </header>
        <div className="feed-filter-bar"><div className="feed-tab active">Your feed<span /></div><Link to="/explore" className="feed-discover"><Compass size={15} /> Discover</Link><span className="feed-filter-note"><span className="live-dot" /> Following</span></div>
        <StoryRail />
        {error && <div className="error-banner" role="alert">{error}<button onClick={() => void loadFeed()}>Retry</button></div>}
        {loading ? <div className="feed-loading"><div className="skeleton skeleton-post" /><div className="skeleton skeleton-post" /></div> : posts.length ? <div className="post-list">
          {posts.map((post) => <PostCard key={post._id} post={post} onDeleted={(postId) => setPosts((existing) => existing.filter((item) => item._id !== postId))} />)}
        </div> : <div className="empty-feed">
          <div className="empty-orbit"><Compass size={26} /></div><span className="section-eyebrow">A LITTLE QUIET HERE</span><h2>Your feed is waiting to bloom.</h2><p>Follow a few people you love, or share your first moment with the community.</p><div className="empty-actions"><Link className="primary-button" to="/explore">Explore Pixora <ArrowUpRight size={16} /></Link><button className="secondary-button" onClick={() => setShowCreate(true)}><Plus size={16} /> Share a moment</button></div>
        </div>}
        {!loading && hasMore && <button className="load-more-button" disabled={loadingMore} onClick={() => { if (cursor) { setLoadingMore(true); void loadFeed(cursor, true); } }}>{loadingMore ? "Loading…" : "Load more"} <ArrowDown size={15} /></button>}
      </section>
      <aside className="right-rail">
        <div className="profile-summary"><Avatar user={user} size="md" /><div><strong>{user.name}</strong><span>@{user.username}</span></div><Link to={`/u/${user.username}`} className="subtle-link">View</Link></div>
        {requests.length > 0 && <section className="rail-section">
          <div className="rail-title-row"><h3>Follow requests</h3><span className="rail-count">{requests.length}</span></div>
          <div className="request-list">{requests.slice(0, 3).map((request) => <div className="suggested-person" key={request.id}><Link to={`/u/${request.user.username}`}><Avatar user={request.user} size="sm" /></Link><Link className="person-copy" to={`/u/${request.user.username}`}><strong>{request.user.username}</strong><span>Wants to follow you</span></Link><button className="accept-button" onClick={() => void answerRequest(request, "accept")}>Accept</button><button className="decline-button" onClick={() => void answerRequest(request, "decline")} aria-label={`Decline ${request.user.username}`}>×</button></div>)}</div>
        </section>}
        <section className="rail-section">
          <div className="rail-title-row"><h3>People to know</h3><Link to="/explore">See all</Link></div>
          {suggested.length ? <div className="suggested-list">{suggested.slice(0, 5).map((person) => <div className="suggested-person" key={person.id}><Link to={`/u/${person.username}`}><Avatar user={person} size="sm" /></Link><Link className="person-copy" to={`/u/${person.username}`}><strong>{person.username}</strong><span>{person.isPrivate ? "Private account" : person.name}</span></Link><button className="follow-link" onClick={() => void follow(person)}>Follow</button></div>)}</div> : <p className="rail-empty">You’re all caught up with people to follow.</p>}
        </section>
        <div className="rail-note"><span>✳</span><p>Make room for the moments that feel like <em>you.</em></p></div>
        <footer className="rail-footer">About · Community · Privacy · Terms<br /><span>© 2026 PIXORA, FOR THE MOMENTS.</span></footer>
      </aside>
      {showCreate && <CreatePostModal onClose={() => setShowCreate(false)} onCreated={(post) => setPosts((existing) => [post, ...existing])} />}
    </div>
  );
}
