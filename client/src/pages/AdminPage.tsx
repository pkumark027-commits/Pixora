import { useEffect, useState } from "react";
import { api, errorMessage } from "../api";

interface Overview {
  users: number;
  posts: number;
  stories: number;
  reels: number;
  reports: number;
  openReports: number;
  conversations: number;
  pendingModeration: number;
}

interface AdminReport {
  _id: string;
  targetType: string;
  reason: string;
  details: string;
  status: string;
  reporter: { username: string };
  createdAt: string;
}

interface ModerationItem {
  _id: string;
  targetType: string;
  categories: string[];
  author: { username: string; name: string };
  content: { text: string; mediaUrl?: string };
  createdAt: string;
}

export function AdminPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [moderationItems, setModerationItems] = useState<ModerationItem[]>([]);
  const [error, setError] = useState("");

  const load = async () => {
    try {
      const [{ data: dashboard }, { data: reportList }, { data: moderationList }] = await Promise.all([
        api.get("/admin/overview"),
        api.get("/admin/reports", { params: { status: "open" } }),
        api.get("/admin/moderation")
      ]);
      setOverview(dashboard);
      setReports(reportList.reports);
      setModerationItems(moderationList.items);
      setError("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };
  useEffect(() => { void load(); }, []);

  const setStatus = async (id: string, status: "reviewing" | "resolved" | "dismissed") => {
    try {
      await api.patch(`/admin/reports/${id}`, { status });
      setReports((current) => current.filter((report) => report._id !== id));
      setOverview((current) => current && status !== "reviewing" ? { ...current, openReports: Math.max(0, current.openReports - 1) } : current);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  const reviewModeration = async (id: string, status: "approved" | "rejected") => {
    try {
      await api.patch(`/admin/moderation/${id}`, { status });
      setModerationItems((current) => current.filter((item) => item._id !== id));
      setOverview((current) => current && ({
        ...current,
        pendingModeration: Math.max(0, current.pendingModeration - 1)
      }));
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  return (
    <div className="admin-page">
      <header className="messages-title">
        <span className="section-eyebrow">TRUST, CARE &amp; COMMUNITY</span>
        <h1>Admin overview<span className="heading-period">.</span></h1>
        <p>Access is restricted to accounts with administrator privileges.</p>
      </header>
      {error && <div className="error-banner" role="alert">{error}<button onClick={() => void load()}>Retry</button></div>}
      {overview && <>
        <div className="admin-metrics">
          {Object.entries({
            "Registered users": overview.users,
            Posts: overview.posts,
            Stories: overview.stories,
            Reels: overview.reels,
            Conversations: overview.conversations,
            "Open reports": overview.openReports,
            "Held for review": overview.pendingModeration
          }).map(([label, value]) => <article key={label}><span>{label}</span><strong>{value.toLocaleString()}</strong></article>)}
        </div>
        <section className="admin-reports">
          <div className="section-title-row">
            <div><span className="section-eyebrow">AUTOMATED SCREENING · HUMAN DECISIONS</span><h2>Held text</h2></div>
            <span className="rail-count">{moderationItems.length} pending</span>
          </div>
          {moderationItems.length ? moderationItems.map((item) => (
            <article className="report-card" key={item._id}>
              <div>
                <strong>{item.targetType} · {item.categories.join(", ")}</strong>
                <span>By @{item.author?.username ?? "member"} · {new Date(item.createdAt).toLocaleString()}</span>
                <p>{item.content.text || "(No text)"}</p>
              </div>
              <div className="report-actions">
                <button onClick={() => void reviewModeration(item._id, "approved")}>Approve</button>
                <button onClick={() => void reviewModeration(item._id, "rejected")}>Reject</button>
              </div>
            </article>
          )) : <p className="settings-empty">No text is waiting for review.</p>}
        </section>
        <section className="admin-reports">
          <div className="section-title-row">
            <div><span className="section-eyebrow">COMMUNITY CARE</span><h2>Reported content</h2></div>
            <span className="rail-count">{overview.reports} total</span>
          </div>
          {reports.length ? reports.map((report) => (
            <article className="report-card" key={report._id}>
              <div>
                <strong>{report.reason} · {report.targetType}</strong>
                <span>Reported by @{report.reporter?.username ?? "member"} · {new Date(report.createdAt).toLocaleDateString()}</span>
                {report.details && <p>{report.details}</p>}
              </div>
              <div className="report-actions">
                <button onClick={() => void setStatus(report._id, "reviewing")}>Review</button>
                <button onClick={() => void setStatus(report._id, "dismissed")}>Dismiss</button>
                <button onClick={() => void setStatus(report._id, "resolved")}>Resolve</button>
              </div>
            </article>
          )) : <p className="settings-empty">No open reports. Your moderation queue is clear.</p>}
        </section>
      </>}
    </div>
  );
}
