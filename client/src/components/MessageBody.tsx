import { useState } from "react";
import { Check, Clock3, LoaderCircle, MapPin, ShieldAlert, ShoppingBag } from "lucide-react";
import type {
  ConfirmationState,
  GenieChatMessage,
  GenieToolActivity,
  OrderReceipt,
  OrderPreview,
} from "../lib/types";

function inlineFormat(text: string, keyPrefix: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={`${keyPrefix}-${index}`}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={`${keyPrefix}-${index}`}>{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

export function MessageBody({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  return (
    <div className="message-copy">
      {lines.map((line, index) => {
        const key = `line-${index}`;
        if (!line.trim()) return <div className="message-break" key={key} />;
        const heading = /^(#{1,3})\s+(.+)$/.exec(line);
        if (heading) return <h4 key={key}>{inlineFormat(heading[2], key)}</h4>;
        if (/^\s*[-*]\s+/.test(line)) {
          return <div className="message-list-item" key={key}>• {inlineFormat(line.replace(/^\s*[-*]\s+/, ""), key)}</div>;
        }
        return <p key={key}>{inlineFormat(line, key)}</p>;
      })}
    </div>
  );
}

function money(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

export function OrderPreviewCard({
  preview,
  pending,
  busy,
  onApproveBudget,
  onConfirm,
}: {
  preview: OrderPreview;
  pending: ConfirmationState | null;
  busy: boolean;
  onApproveBudget: () => void;
  onConfirm: () => void;
}) {
  const isActive = pending?.confirmationId === preview.confirmation_id;
  const isExpired = new Date(preview.expires_at).getTime() <= Date.now();
  const needsBudgetApproval = preview.exceeds_user_budget && !pending?.budgetConfirmed;
  const needsConfirmation = isActive && !isExpired && !needsBudgetApproval;

  return (
    <section className="preview-card" aria-label="Order preview">
      <div className="preview-topline">
        <span className="preview-icon"><ShoppingBag size={17} /></span>
        <div>
          <span className="eyebrow">YOUR ORDER PREVIEW</span>
          <h3>{preview.restaurant.name}</h3>
        </div>
        <span className="preview-eta"><Clock3 size={14} /> {preview.eta_minutes} min</span>
      </div>
      <div className="preview-items">
        {preview.items.map((item) => (
          <div className="preview-item" key={item.dishId}>
            <span><b>{item.quantity}×</b> {item.name}</span>
            <span>{money(item.lineTotal)}</span>
          </div>
        ))}
      </div>
      <div className="preview-address">
        <MapPin size={15} />
        <span><strong>{preview.delivery_address.label}</strong><br />{preview.delivery_address.street}, {preview.delivery_address.city}</span>
      </div>
      <div className="preview-costs">
        <span>Subtotal <b>{money(preview.pricing.subtotal)}</b></span>
        <span>Delivery &amp; taxes <b>{money(preview.pricing.deliveryFee + preview.pricing.taxes)}</b></span>
        <span className="preview-total">Total <b>{money(preview.pricing.total)}</b></span>
      </div>
      {preview.warnings.length > 0 && (
        <div className="preview-warnings">
          {preview.warnings.map((warning) => <p key={warning}><ShieldAlert size={14} /> {warning}</p>)}
        </div>
      )}
      {preview.exceeds_user_budget && (
        <div className="budget-notice">
          <ShieldAlert size={16} />
          <span>
            {pending?.budgetConfirmed
              ? "You approved this amount above your saved budget."
              : `This is above your saved budget of ${money(preview.user_budget_inr ?? 0)}. Approve that separately before placing.`}
          </span>
        </div>
      )}
      {isActive && !isExpired && needsBudgetApproval && (
        <button className="secondary-button preview-action" disabled={busy} onClick={onApproveBudget}>
          {busy ? <LoaderCircle className="spin" size={16} /> : null}
          Approve over-budget amount
        </button>
      )}
      {needsConfirmation && (
        <button className="primary-button preview-action" disabled={busy} onClick={onConfirm}>
          {busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}
          Confirm and place order
        </button>
      )}
      {!isActive && <p className="preview-status">This preview is no longer active. Ask Genie for a fresh one.</p>}
      {isActive && isExpired && <p className="preview-status">This preview has expired. Ask Genie to create a new preview.</p>}
      <p className="preview-footnote">Nothing is placed until you confirm. Your order is revalidated securely by Twiggy.</p>
    </section>
  );
}

export function ToolActivityList({ tools }: { tools: GenieToolActivity[] }) {
  if (!tools.length) return null;
  return (
    <div className="tool-activity" aria-label="Genie activity">
      {tools.map((tool) => {
        const result = tool.result && typeof tool.result === "object"
          ? tool.result as Record<string, unknown>
          : null;
        const error = result?.error && typeof result.error === "object"
          ? result.error as Record<string, unknown>
          : null;
        const status = typeof error?.status === "number" ? error.status : 500;
        const code = typeof error?.code === "string" ? error.code : "";
        const errorSummary =
          code === "DISH_NOT_FOUND"
            ? "This dish is not listed as available. No substitute was added."
            : code === "RESTAURANT_CLOSED"
              ? "This restaurant cannot accept orders right now."
              : status < 500 && typeof error?.message === "string"
                ? error.message
                : "This action could not be completed.";
        const items = Array.isArray(result?.items)
          ? result.items.flatMap((item) => {
              if (!item || typeof item !== "object") return [];
              const cartItem = item as Record<string, unknown>;
              if (typeof cartItem.name !== "string" || typeof cartItem.quantity !== "number") return [];
              return [`${cartItem.quantity} × ${cartItem.name}`];
            })
          : null;
        const unavailableItems = Array.isArray(result?.items)
          ? result.items.flatMap((item) => {
              if (!item || typeof item !== "object") return [];
              const cartItem = item as Record<string, unknown>;
              return cartItem.available === false && typeof cartItem.name === "string"
                ? [cartItem.name]
                : [];
            })
          : [];
        const operation = result?.cart_operation && typeof result.cart_operation === "object"
            ? result.cart_operation as Record<string, unknown>
            : null;
        const isCartResult = [
          "add_to_cart",
          "set_cart_item_quantity",
          "adjust_cart_item_quantity",
          "remove_from_cart",
          "view_cart",
        ].includes(tool.name);
        const operationSummary = isCartResult && operation &&
          typeof operation.name === "string" &&
          typeof operation.previousQuantity === "number" &&
          typeof operation.quantity === "number"
          ? operation.type === "removed" || operation.quantity === 0
            ? `Removed ${operation.previousQuantity} × ${operation.name}.`
            : operation.type === "added"
              ? `Added ${operation.quantity - operation.previousQuantity} × ${operation.name}.`
              : operation.type === "quantity_set"
                ? `Set ${operation.name} to ${operation.quantity} ×.`
                : `Changed ${operation.name} from ${operation.previousQuantity} to ${operation.quantity} ×.`
          : null;
        const summary = error
          ? errorSummary
          : operationSummary
            ? `${operationSummary}${items?.length ? ` Cart: ${items.join(", ")}.` : " The cart is now empty."}`
          : isCartResult && items
            ? items.length
              ? `Cart now contains ${items.join(", ")}.${unavailableItems.length ? ` Unavailable: ${unavailableItems.join(", ")}.` : ""}`
              : "The cart is empty."
            : null;

        return (
          <div className={`tool-row tool-${tool.status}`} key={tool.id}>
            {tool.status === "running" ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}
            <span>
              {tool.status === "running" ? "Working on" : "Finished"} <strong>{tool.name.replaceAll("_", " ")}</strong>
              {tool.status === "complete" && summary && <small className="tool-result-summary">{summary}</small>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function OrderPlacedCard({ order }: { order: OrderReceipt }) {
  return (
    <div className="order-placed-card" role="status">
      <span className="order-success-icon"><Check size={18} /></span>
      <div>
        <strong>Order placed with {order.restaurant_name}</strong>
        <span>Order {order.order_id} · {money(order.pricing.total)}</span>
      </div>
    </div>
  );
}

export function ChatBubble({ message, children }: {
  message: GenieChatMessage;
  children?: React.ReactNode;
}) {
  const [time] = useState(() => new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(message.createdAt)));
  return (
    <article className={`chat-message message-${message.role}`}>
      <div className="message-avatar">{message.role === "assistant" ? <span className="genie-avatar">✳</span> : "Y"}</div>
      <div className="message-content">
        <div className="message-meta">
          <strong>{message.role === "assistant" ? "Genie" : "You"}</strong>
          <time>{time}</time>
        </div>
        {message.content && <MessageBody content={message.content} />}
        {message.streaming && !message.content && <span className="typing-dots" aria-label="Genie is thinking"><i /><i /><i /></span>}
        {message.tools && <ToolActivityList tools={message.tools} />}
        {message.preview && children}
        {message.placedOrder && <OrderPlacedCard order={message.placedOrder} />}
      </div>
    </article>
  );
}
