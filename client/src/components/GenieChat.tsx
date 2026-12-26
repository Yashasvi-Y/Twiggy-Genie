import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, MessageCircle, PanelRightClose, Square, Sparkles, Utensils } from "lucide-react";
import { api } from "../lib/api";
import { streamGenieChat } from "../lib/sse";
import type {
  ConfirmationState,
  ConversationDetail,
  ConversationSummary,
  GenieChatMessage,
  GenieEvent,
  GenieToolActivity,
  OrderPreview,
  OrderReceipt,
  StoredMessage,
  User,
} from "../lib/types";
import { ChatBubble, OrderPreviewCard } from "./MessageBody";

const SUGGESTIONS = [
  { icon: "🥗", text: "Find me a fresh vegetarian lunch under ₹400" },
  { icon: "🍕", text: "I’m craving a good pizza nearby" },
  { icon: "🌶️", text: "Something spicy, comforting and Jain-friendly" },
  { icon: "🥜", text: "Recommend dinner without peanuts or dairy" },
];

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function orderPreview(value: unknown): OrderPreview | undefined {
  const outer = object(value);
  const record = object(outer?.preview) ?? outer;
  if (
    !record ||
    typeof record.confirmation_id !== "string" ||
    typeof record.expires_at !== "string" ||
    typeof record.eta_minutes !== "number" ||
    typeof record.exceeds_user_budget !== "boolean" ||
    typeof record.requires_high_value_reconfirm !== "boolean" ||
    !Array.isArray(record.items)
  ) return undefined;
  const restaurant = object(record.restaurant);
  const address = object(record.delivery_address);
  const pricing = object(record.pricing);
  if (
    !restaurant || typeof restaurant.name !== "string" ||
    !address || typeof address.label !== "string" || typeof address.street !== "string" ||
    typeof address.city !== "string" ||
    !pricing || typeof pricing.subtotal !== "number" || typeof pricing.total !== "number"
  ) return undefined;
  const items = record.items.flatMap((entry) => {
    const item = object(entry);
    if (
      !item || typeof item.dishId !== "string" || typeof item.name !== "string" ||
      typeof item.unitPrice !== "number" || typeof item.quantity !== "number" ||
      typeof item.lineTotal !== "number"
    ) return [];
    return [{
      dishId: item.dishId,
      name: item.name,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      lineTotal: item.lineTotal,
    }];
  });
  return {
    confirmation_id: record.confirmation_id,
    expires_at: record.expires_at,
    restaurant: { name: restaurant.name, city: typeof restaurant.city === "string" ? restaurant.city : "" },
    delivery_address: {
      label: address.label,
      street: address.street,
      city: address.city,
      lat: typeof address.lat === "number" ? address.lat : 0,
      lng: typeof address.lng === "number" ? address.lng : 0,
    },
    items,
    pricing: {
      subtotal: pricing.subtotal,
      deliveryFee: typeof pricing.deliveryFee === "number" ? pricing.deliveryFee : 0,
      taxes: typeof pricing.taxes === "number" ? pricing.taxes : 0,
      total: pricing.total,
    },
    eta_minutes: record.eta_minutes,
    requires_high_value_reconfirm: record.requires_high_value_reconfirm,
    exceeds_user_budget: record.exceeds_user_budget,
    user_budget_inr: typeof record.user_budget_inr === "number" ? record.user_budget_inr : null,
    warnings: Array.isArray(record.warnings)
      ? record.warnings.filter((warning): warning is string => typeof warning === "string")
      : [],
  };
}

function orderReceipt(value: unknown): OrderReceipt | undefined {
  const outer = object(value);
  const record = object(outer?.order) ?? outer;
  const pricing = object(record?.pricing);
  if (
    !record || typeof record.order_id !== "string" ||
    typeof record.restaurant_name !== "string" ||
    !pricing || typeof pricing.subtotal !== "number" ||
    typeof pricing.total !== "number"
  ) return undefined;
  return {
    order_id: record.order_id,
    restaurant_name: record.restaurant_name,
    pricing: {
      subtotal: pricing.subtotal,
      deliveryFee: typeof pricing.deliveryFee === "number" ? pricing.deliveryFee : 0,
      taxes: typeof pricing.taxes === "number" ? pricing.taxes : 0,
      total: pricing.total,
    },
  };
}

function decodeStoredData(message: StoredMessage): unknown {
  if (message.data !== null && message.data !== undefined) return message.data;
  try {
    return JSON.parse(message.content) as unknown;
  } catch {
    return null;
  }
}

export function mapConversationMessages(messages: StoredMessage[]): GenieChatMessage[] {
  const result: GenieChatMessage[] = [];
  let tools: GenieToolActivity[] = [];
  let preview: OrderPreview | undefined;
  let receipt: OrderReceipt | undefined;
  for (const message of messages) {
    if (message.role === "tool") {
      const data = decodeStoredData(message);
      tools.push({
        id: message.id,
        name: message.toolName ?? "commerce",
        status: "complete",
        result: data,
      });
      if (message.toolName === "preview_order") preview = orderPreview(data);
      if (message.toolName === "place_order") receipt = orderReceipt(data);
      continue;
    }
    result.push({
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
      ...(message.role === "assistant" ? {
        ...(tools.length ? { tools } : {}),
        ...(preview ? { preview } : {}),
        ...(receipt ? { placedOrder: receipt } : {}),
      } : {}),
    });
    if (message.role === "assistant") {
      tools = [];
      preview = undefined;
      receipt = undefined;
    }
  }
  return result;
}

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `message-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function currency(value: number) {
  return Math.round(value).toLocaleString("en-IN");
}

export function GenieChat({
  user,
  token,
  activeConversationId,
  onActiveConversationChange,
  conversations,
  onConversations,
  onOrderPlaced,
}: {
  user: User;
  token: string;
  activeConversationId: string | null;
  onActiveConversationChange: (id: string | null) => void;
  conversations: ConversationSummary[];
  onConversations: (items: ConversationSummary[]) => void;
  onOrderPlaced: () => void;
}) {
  const activeId = activeConversationId;
  const activeIdRef = useRef<string | null>(activeId);
  const [messages, setMessages] = useState<GenieChatMessage[]>([]);
  const [pending, setPending] = useState<ConfirmationState | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);
  const skipHistoryLoadForRef = useRef<string | null>(null);
  const messageEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messageEnd.current?.scrollIntoView({ behavior: sending ? "smooth" : "auto", block: "end" });
  }, [messages, sending]);

  useEffect(() => {
    if (controllerRef.current && activeId !== activeIdRef.current) {
      controllerRef.current.abort();
      activeIdRef.current = activeId;
    }
    activeIdRef.current = activeId;
    if (activeId && skipHistoryLoadForRef.current === activeId) {
      skipHistoryLoadForRef.current = null;
      return;
    }
    if (!activeId) {
      setMessages([]);
      setPending(null);
      setError(null);
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    api.conversation(token, activeId).then((detail) => {
      if (current) applyDetail(detail);
    }).catch((cause: unknown) => {
      if (current) setError(cause instanceof Error ? cause.message : "Unable to load this conversation.");
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [activeId, token]);

  function applyDetail(detail: ConversationDetail) {
    setMessages(mapConversationMessages(detail.messages));
    setPending(detail.conversation.pendingConfirmation);
  }

  async function refreshHistory() {
    const result = await api.conversations(token);
    onConversations(result.conversations);
  }

  function updateAssistant(id: string, update: (message: GenieChatMessage) => GenieChatMessage) {
    setMessages((current) => current.map((message) => message.id === id ? update(message) : message));
  }

  async function sendMessage(text: string) {
    const message = text.trim();
    if (!message || sendingRef.current) return;
    sendingRef.current = true;
    setError(null);
    setDraft("");
    setSending(true);
    const userMessage: GenieChatMessage = {
      id: newId(),
      role: "user",
      content: message,
      createdAt: new Date().toISOString(),
    };
    const assistantId = newId();
    setMessages((current) => [...current, userMessage, {
      id: assistantId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      streaming: true,
      tools: [],
    }]);
    const controller = new AbortController();
    controllerRef.current = controller;
    let completed = false;
    const onEvent = (event: GenieEvent) => {
      if (controller.signal.aborted) return;
      if (event.type === "conversation") {
        if (event.conversationId !== activeIdRef.current) {
          skipHistoryLoadForRef.current = event.conversationId;
          activeIdRef.current = event.conversationId;
          onActiveConversationChange(event.conversationId);
        }
      } else if (event.type === "assistant_delta") {
        updateAssistant(assistantId, (current) => ({ ...current, content: current.content + event.text }));
      } else if (event.type === "tool_start") {
        const activity: GenieToolActivity = {
          id: event.toolCallId ?? newId(),
          name: event.toolName,
          status: "running",
        };
        updateAssistant(assistantId, (current) => ({ ...current, tools: [...(current.tools ?? []), activity] }));
      } else if (event.type === "tool_result") {
        const preview = event.toolName === "preview_order" ? orderPreview(event.result) : undefined;
        const placedOrder = event.toolName === "place_order" ? orderReceipt(event.result) : undefined;
        updateAssistant(assistantId, (current) => ({
          ...current,
          ...(preview ? { preview } : {}),
          ...(placedOrder ? { placedOrder } : {}),
          tools: (current.tools ?? []).map((tool) =>
            tool.id === event.toolCallId || (tool.name === event.toolName && tool.status === "running")
              ? { ...tool, status: "complete", result: event.result }
              : tool
          ),
        }));
        if (placedOrder) onOrderPlaced();
      } else if (event.type === "assistant_complete") {
        completed = true;
        updateAssistant(assistantId, (current) => ({ ...current, content: event.text, streaming: false }));
      } else {
        updateAssistant(assistantId, (current) => ({ ...current, streaming: false }));
        setError(event.message);
      }
    };
    try {
      await streamGenieChat({
        token,
        message,
        conversationId: activeIdRef.current ?? undefined,
        signal: controller.signal,
        onEvent,
      });
      if (!completed && !controller.signal.aborted) {
        updateAssistant(assistantId, (current) => ({ ...current, streaming: false }));
        setError("The response was interrupted. Your message is still saved; you can ask Genie again.");
      }
      if (completed) {
        const conversationId = activeIdRef.current;
        if (conversationId) {
          const [detail] = await Promise.all([
            api.conversation(token, conversationId),
            refreshHistory(),
          ]);
          applyDetail(detail);
        }
        await onOrderPlaced();
      }
    } catch (cause) {
      updateAssistant(assistantId, (current) => ({ ...current, streaming: false }));
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Genie could not complete your request.");
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      sendingRef.current = false;
      setSending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(draft);
  }

  const title = conversations.find((item) => item.id === activeId)?.title ?? "A fresh conversation";

  return (
    <section className="chat-workspace">
      <header className="chat-topbar">
        <div className="chat-topbar-title">
          <span className="genie-mark"><Sparkles size={16} /></span>
          <div><strong>{title}</strong><span>Good food starts with a good conversation</span></div>
        </div>
        <div className="chat-topbar-right">
          <span className="preference-chip"><span /> {user.profile.diet}</span>
          <span className="chat-city">{user.profile.city}</span>
        </div>
      </header>
      <div className="chat-scroll">
        {loading ? <div className="chat-loading">Opening your conversation…</div> : messages.length === 0 ? (
          <div className="welcome-screen">
            <div className="welcome-spark"><Sparkles size={22} /></div>
            <span className="eyebrow">HELLO, {user.name.split(" ")[0].toUpperCase()}</span>
            <h1>What sounds<br />good <em>today?</em></h1>
            <p>Tell me what you’re craving, and I’ll find something that feels just right.</p>
            <div className="suggestion-grid">
              {SUGGESTIONS.map((suggestion) => (
                <button className="suggestion-card" key={suggestion.text} onClick={() => void sendMessage(suggestion.text)}>
                  <span>{suggestion.icon}</span><span>{suggestion.text}</span><ArrowUp size={14} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="message-list">
            {messages.map((message) => (
              <ChatBubble message={message} key={message.id}>
                {message.preview && (
                  <OrderPreviewCard
                    preview={message.preview}
                    pending={pending}
                    busy={sending}
                    onApproveBudget={() => void sendMessage(`I approve the budget exception for ₹${currency(message.preview!.pricing.total)}. I accept going over my budget.`)}
                    onConfirm={() => void sendMessage(`Yes, place this order for ₹${currency(message.preview!.pricing.total)}.`)}
                  />
                )}
              </ChatBubble>
            ))}
            <div ref={messageEnd} />
          </div>
        )}
        {error && <div className="chat-error" role="alert"><MessageCircle size={16} /><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss error">×</button></div>}
      </div>
      <div className="chat-compose-wrap">
        <form className="chat-compose" onSubmit={submit}>
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (draft.trim()) void sendMessage(draft);
              }
            }}
            placeholder="Tell Genie what you’re in the mood for…"
            rows={1}
            maxLength={4000}
            aria-busy={sending}
            aria-label="Message Genie"
          />
          {sending ? (
            <button type="button" className="stop-button" onClick={() => controllerRef.current?.abort()} aria-label="Stop response"><Square size={15} fill="currentColor" /></button>
          ) : (
            <button type="submit" className="send-button" disabled={!draft.trim()} aria-label="Send message"><ArrowUp size={19} /></button>
          )}
        </form>
        <div className="compose-note"><Utensils size={12} /> Genie respects your saved preferences and checks before placing any order. <PanelRightClose size={12} /></div>
      </div>
    </section>
  );
}
