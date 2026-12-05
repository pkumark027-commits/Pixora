import { ArrowUpRight, Search, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";
import type { Post, User } from "../types";
import { Avatar } from "../components/Avatar";

export function ExplorePage() {
  const [query, setQuery] = useState("");
  const [posts, setPosts] = useState<Post[]>([]);
  const [people, setPeople] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        if (query.trim()) {
          const { data } = await api.get("/search", { params: { q: query.trim() } });
          setPosts(data.posts);
          setPeople(data.users);
        } else {
          const [{ data: feed }, { data: suggestions }] = await Promise.all([
            api.get("/posts", { params: { mode: "discover", limit: 24 } }),
            api.get("/users/suggested")
          ]);
          setPosts(feed.posts);
          setPeople(suggestions.users);
        }
        setError("");
      } catch (reason) {
        setError(errorMessage(reason));
      } finally {
        setLoading(false);
      }
    }, query ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [query]);

  return (
    <div className="explore-page">
      <header className="explore-heading"><div><span className="section-eyebrow"><Sparkles size={13} /> AROUND PIXORA</span><h1>Find your <em>inspiration.</em></h1><p>Discover people and moments from across the community.</p></div></header>
      <label className="search-box"><Search size={19} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search people, moments, or #hashtags" aria-label="Search Pixora" /><kbd>↵</kbd></label>
      {!query && people.length > 0 && <section className="discover-people"><div className="section-title-row"><div><span className="section-eyebrow">GOOD PEOPLE, GOOD ENERGY</span><h2>People you might like</h2></div><span className="people-count">{people.length} suggestions</span></div><div className="people-cards">{people.slice(0, 6).map((person) => <Link className="person-card" to={`/u/${person.username}`} key={person.id}><Avatar user={person} size="md" /><strong>{person.name}</strong><span>@{person.username}</span><small>{person.isPrivate ? "Private account" : person.bio || "A new face on Pixora"}</small><span className="person-card-link">View profile <ArrowUpRight size={13} /></span></Link>)}</div></section>}
      <section className="discover-posts"><div className="section-title-row"><div><span className="section-eyebrow">{query ? "SEARCH RESULTS" : "FRESH PERSPECTIVES"}</span><h2>{query ? `Results for “${query}”` : "A little bit of everything"}</h2></div></div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {loading ? <div className="explore-grid">{Array.from({ length: 9 }, (_, index) => <div className="skeleton grid-skeleton" key={index} />)}</div> : posts.length ? <div className="explore-grid">{posts.map((post) => <Link to={`/u/${post.author.username}`} className="explore-tile" key={post._id}><img src={post.image} alt={post.caption || `A moment shared by ${post.author.username}`} loading="lazy" /><div className="tile-overlay"><span>@{post.author.username}</span>{post.caption && <p>{post.caption}</p>}</div></Link>)}</div> : !error && <div className="search-empty"><span>✳</span><strong>No moments found just yet.</strong><p>Try a different search, or be the first to share something.</p></div>}
      </section>
    </div>
  );
}
