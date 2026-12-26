import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  ChevronRight,
  CircleUserRound,
  Clock3,
  Leaf,
  LogOut,
  MessageSquarePlus,
  PackageCheck,
  Settings2,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useCart } from "../hooks/useCart";
import { api } from "../lib/api";
import type { ConversationSummary } from "../lib/types";
import { CartPanel } from "./CartPanel";
import { GenieChat } from "./GenieChat";
import { OrderHistory } from "./OrderHistory";
import { ProfileSettings } from "./ProfileSettings";

type Page = "chat" | "orders" | "settings";

export function GenieApp() {
  const { user, token, logout, updateUser } = useAuth();
  const { cart, error: cartError, busyDish, refresh: refreshCart, setQuantity, remove } = useCart(token);
  const [page, setPage] = useState<Page>("chat");
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [loadedConversationUserId, setLoadedConversationUserId] = useState<string | null>(null);
  const [persistableConversationUserId, setPersistableConversationUserId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const userId = user?.id ?? null;
  const conversationStorageKey = userId
    ? `twiggy-genie-active-conversation:${userId}`
    : null;

  const loadConversations = useCallback(async (restoreActive = false) => {
    if (!token || !userId || !conversationStorageKey) return;
    let restored = false;
    try {
      const result = await api.conversations(token);
      setConversations(result.conversations);
      setHistoryError(null);
      if (restoreActive) {
        const savedId = window.localStorage.getItem(conversationStorageKey);
        const selected = result.conversations.find((item) => item.id === savedId)
          ?? result.conversations[0];
        setActiveConversationId(selected?.id ?? null);
        restored = true;
      }
    } catch (cause) {
      setHistoryError(cause instanceof Error ? cause.message : "Unable to load conversation history.");
    } finally {
      if (restoreActive) {
        setLoadedConversationUserId(userId);
        if (restored && userId) {
          setPersistableConversationUserId(userId);
        }
      }
    }
  }, [conversationStorageKey, token, userId]);

  useEffect(() => {
    setLoadedConversationUserId(null);
    setPersistableConversationUserId(null);
    setActiveConversationId(null);
    void loadConversations(true);
  }, [loadConversations]);

  useEffect(() => {
    if (
      !conversationStorageKey ||
      loadedConversationUserId !== user?.id ||
      persistableConversationUserId !== user?.id
    ) {
      return;
    }
    if (activeConversationId) {
      window.localStorage.setItem(conversationStorageKey, activeConversationId);
    } else {
      window.localStorage.removeItem(conversationStorageKey);
    }
  }, [
    activeConversationId,
    conversationStorageKey,
    loadedConversationUserId,
    persistableConversationUserId,
    user?.id,
  ]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setActiveConversationId(null);
        setPage("chat");
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  if (!user || !token) return null;

  const firstName = user.name.split(/\s+/)[0] ?? user.name;
  const initials = user.name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");

  function navigate(next: Page) {
    setPage(next);
    setMobileNavOpen(false);
  }

  async function refreshCommerce() {
    await Promise.all([refreshCart(), loadConversations()]);
  }

  return (
    <main className={`app-shell ${mobileNavOpen ? "nav-open" : ""}`}>
      {mobileNavOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => event.preventDefault()}>
          <span className="brand-mark"><Leaf size={20} /></span>
          <span>Twiggy <strong>Genie</strong></span>
        </a>
        <button className="new-chat-button" onClick={() => { setActiveConversationId(null); navigate("chat"); }}>
          <MessageSquarePlus size={17} /> New conversation <span>⌘ K</span>
        </button>
        <nav className="primary-nav" aria-label="Main navigation">
          <button className={page === "chat" ? "active" : ""} onClick={() => navigate("chat")}><Sparkles size={17} /> Genie chat</button>
          <button className={page === "orders" ? "active" : ""} onClick={() => navigate("orders")}><PackageCheck size={17} /> Your orders</button>
          <button className={page === "settings" ? "active" : ""} onClick={() => navigate("settings")}><Settings2 size={17} /> Preferences</button>
        </nav>
        <div className="sidebar-divider" />
        <div className="history-heading"><span>RECENT CONVERSATIONS</span><Clock3 size={14} /></div>
        {historyError && <p className="sidebar-error">{historyError}</p>}
        <div className="conversation-list">
          {conversations.length === 0 ? (
            <div className="history-empty"><Archive size={15} /> Your conversations will appear here.</div>
          ) : conversations.map((conversation) => (
            <button
              className={`conversation-link ${page === "chat" && activeConversationId === conversation.id ? "selected" : ""}`}
              key={conversation.id}
              title={conversation.lastMessagePreview}
              onClick={() => {
                setActiveConversationId(conversation.id);
                navigate("chat");
              }}
            >
              <MessageSquarePlus size={14} />
              <span>{conversation.title || conversation.lastMessagePreview || "Food chat"}</span>
              <ChevronRight className="conversation-chevron" size={14} />
            </button>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className="sidebar-tip"><UtensilsCrossed size={15} /><span>Good choices, made easy.</span></div>
          <button className="user-menu" onClick={() => navigate("settings")}>
            <span className="user-avatar">{initials || <CircleUserRound size={16} />}</span>
            <span className="user-menu-copy"><strong>{user.name}</strong><small>{user.email}</small></span>
            <Settings2 size={15} />
          </button>
          <button className="logout-button" onClick={logout}><LogOut size={15} /> Sign out</button>
        </div>
      </aside>
      <section className="app-main">
        <header className="mobile-header">
          <button className="mobile-menu-button" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}><span>☰</span></button>
          <span className="brand-mark"><Leaf size={18} /></span>
          <strong>Twiggy Genie</strong>
          <span className="mobile-user">{firstName}</span>
        </header>
        <div className="app-content">
          <div className="primary-content">
            {page === "chat" && loadedConversationUserId !== user.id && (
              <div className="chat-loading">Restoring your conversations…</div>
            )}
            {page === "chat" && loadedConversationUserId === user.id && (
              <GenieChat
                user={user}
                token={token}
                activeConversationId={activeConversationId}
                onActiveConversationChange={setActiveConversationId}
                conversations={conversations}
                onConversations={setConversations}
                onOrderPlaced={() => void refreshCommerce()}
              />
            )}
            {page === "orders" && <OrderHistory token={token} onBack={() => navigate("chat")} />}
            {page === "settings" && <ProfileSettings user={user} token={token} onUpdated={updateUser} />}
          </div>
          <CartPanel
            cart={cart}
            user={user}
            error={cartError}
            busyDish={busyDish}
            onQuantity={(dishId, quantity) => void setQuantity(dishId, quantity)}
            onRemove={(dishId) => void remove(dishId)}
          />
        </div>
      </section>
    </main>
  );
}
