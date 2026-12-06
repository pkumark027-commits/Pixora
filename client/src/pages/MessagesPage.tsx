import { ArrowLeft, CheckCheck, MessageCircle, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../api";
import { Avatar } from "../components/Avatar";
import { useSession } from "../store";
import type { Conversation, Message } from "../types";

export function MessagesPage() {
  const user = useSession((state) => state.user)!;
  const [searchParams] = useSearchParams();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [active, setActive] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const endRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async () => {
    try {
      const { data } = await api.get("/conversations");
      setConversations(data.conversations);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadConversations(); }, [loadConversations]);

  useEffect(() => {
    const interval = window.setInterval(() => void loadConversations(), 10000);
    return () => window.clearInterval(interval);
  }, [loadConversations]);

  const openConversation = async (conversation: Conversation) => {
    setActive(conversation);
    setError("");
    setStatusMessage("");
    try {
      const { data } = await api.get(`/conversations/${conversation._id}/messages`);
      setMessages(data.messages);
      await api.post(`/conversations/${conversation._id}/read`);
      setConversations((current) => current.map((item) => item._id === conversation._id ? { ...item, unreadCount: 0 } : item));
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  useEffect(() => {
    const requestedId = searchParams.get("conversation");
    const requested = conversations.find((conversation) => conversation._id === requestedId);
    if (requested && active?._id !== requested._id) void openConversation(requested);
  }, [conversations, searchParams]);

  useEffect(() => {
    if (!active) return;
    let activeEffect = true;
    const pollMessages = async () => {
      try {
        const { data } = await api.get(`/conversations/${active._id}/messages`);
        if (!activeEffect) return;
        setMessages((current) => current.length === data.messages.length && current.every((message, index) =>
          message._id === data.messages[index]._id && message.readAt === data.messages[index].readAt
        ) ? current : data.messages);
        if (data.messages.some((message: Message) => message.sender.id !== user.id && !message.readAt)) {
          await api.post(`/conversations/${active._id}/read`);
        }
        void loadConversations();
      } catch (reason) {
        if (activeEffect) setError(errorMessage(reason));
      }
    };
    const interval = window.setInterval(() => void pollMessages(), 5000);
    return () => {
      activeEffect = false;
      window.clearInterval(interval);
    };
  }, [active?._id, loadConversations, user.id]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, active]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!active || !text.trim()) return;
    const body = text.trim();
    setText("");
    try {
      const { data } = await api.post(`/conversations/${active._id}/messages`, { text: body });
      if (data.pendingReview) {
        setStatusMessage("Your message is held for administrator review. The recipient cannot see it yet.");
      } else {
        setMessages((current) => current.some((message) => message._id === data.message._id) ? current : [...current, data.message]);
        setStatusMessage("");
        void loadConversations();
      }
    } catch (reason) {
      setText(body);
      setError(errorMessage(reason));
    }
  };

  return (
    <div className="messages-page">
      <header className="messages-title"><span className="section-eyebrow">A NOTE BETWEEN FRIENDS</span><h1>Messages<span className="heading-period">.</span></h1><p>Message text is sent to OpenAI for harassment screening. Flagged messages are held for administrator review.</p></header>
      <div className="messages-layout">
        <aside className={`conversation-list${active ? " conversation-list-hidden" : ""}`}>
          <div className="inbox-heading"><strong>Your inbox</strong><span>{conversations.length} conversations</span></div>
          {loading ? <div className="skeleton inbox-skeleton" /> : conversations.length ? conversations.map((item) => (
            <button key={item._id} className={`conversation-row${active?._id === item._id ? " selected" : ""}`} onClick={() => void openConversation(item)}>
              <Avatar user={item.peer} size="md" /><span className="conversation-copy"><strong>{item.peer.name}</strong><small>@{item.peer.username}</small><span>{item.lastMessage?.text || "Start a conversation"}</span></span>
              {item.unreadCount > 0 && <span className="unread-dot">{item.unreadCount}</span>}
            </button>
          )) : <div className="inbox-empty"><MessageCircle size={23} /><strong>Your conversations live here.</strong><span>Open a profile and start a chat.</span></div>}
        </aside>
        <section className={`chat-panel${active ? " chat-panel-active" : ""}`}>
          {active ? <>
            <header className="chat-header"><button className="mobile-back" onClick={() => setActive(null)} aria-label="Back"><ArrowLeft size={18} /></button><Avatar user={active.peer} size="sm" /><div><strong>{active.peer.name}</strong><span>@{active.peer.username}</span></div><span className="chat-presence">Messages</span></header>
            <div className="chat-history">
              <div className="chat-profile-intro"><Avatar user={active.peer} size="lg" /><strong>{active.peer.name}</strong><span>@{active.peer.username}</span><small>You’re at the beginning of this conversation.</small></div>
              {messages.map((message) => <div key={message._id} className={`message-bubble${message.sender.id === user.id ? " message-own" : ""}`}><p>{message.text}</p><time>{new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}{message.sender.id === user.id && message.readAt && <CheckCheck size={12} />}</time></div>)}
              <div ref={endRef} />
            </div>
            {error && <p className="chat-error" role="alert">{error}</p>}
            {statusMessage && <p className="inline-message" role="status">{statusMessage}</p>}
            <form className="message-compose" onSubmit={send}><input value={text} onChange={(event) => setText(event.target.value)} placeholder="Write something kind…" maxLength={4000} aria-label="Write a message" /><button className="send-message" type="submit" disabled={!text.trim()} aria-label="Send message"><Send size={17} /></button></form>
          </> : <div className="chat-placeholder"><span><MessageCircle size={27} /></span><h2>Make the first hello.</h2><p>Pick a conversation to share a note, a thought, or just a little good news.</p></div>}
        </section>
      </div>
    </div>
  );
}
