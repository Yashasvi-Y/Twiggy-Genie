import { useEffect, useState } from "react";
import { ArrowLeft, MapPin, PackageCheck, RefreshCw, XCircle } from "lucide-react";
import { api } from "../lib/api";
import { streamOrderEvents } from "../lib/sse";
import type { Order, OrderStatus } from "../lib/types";

const ORDER_FLOW: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const TERMINAL: OrderStatus[] = ["DELIVERED", "CANCELLED"];
const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING"];

function money(value: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
}

function statusLabel(status: OrderStatus) {
  return status.toLowerCase().replaceAll("_", " ");
}

export function OrderHistory({
  token,
  onBack,
}: {
  token: string;
  onBack: () => void;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadOrders() {
    setLoading(true);
    try {
      const result = await api.orders(token);
      setOrders(result.orders);
      setError(null);
      if (selectedId) {
        const refreshed = result.orders.find((order) => order.order_id === selectedId);
        if (refreshed) setSelected(refreshed);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load order history.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOrders();
  }, [token]);

  useEffect(() => {
    if (!selectedId) {
      setSelected(null);
      return;
    }
    let active = true;
    api.order(token, selectedId).then(({ order }) => {
      if (active) setSelected(order);
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Unable to load order details.");
    });
    return () => { active = false; };
  }, [token, selectedId]);

  useEffect(() => {
    if (!selectedId || !selected || TERMINAL.includes(selected.status)) return;
    const controller = new AbortController();
    void streamOrderEvents({
      token,
      orderId: selectedId,
      signal: controller.signal,
      onStatus: (status) => {
        setSelected((current) => current ? { ...current, status } : current);
        setOrders((current) => current.map((order) =>
          order.order_id === selectedId ? { ...order, status } : order
        ));
      },
      onError: (cause) => setError(cause.message),
    });
    return () => controller.abort();
  }, [token, selectedId, selected?.status]);

  async function cancelSelected() {
    if (!selected || !window.confirm(`Cancel your order from ${selected.restaurant_name}?`)) return;
    setBusy(true);
    try {
      const { order } = await api.cancelOrder(token, selected.order_id);
      setSelected(order);
      setOrders((current) => current.map((item) => item.order_id === order.order_id ? order : item));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to cancel this order.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="orders-page">
      <header className="page-heading">
        <button className="back-link" onClick={onBack}><ArrowLeft size={16} /> Back to chat</button>
        <span className="eyebrow">YOUR FOOD JOURNAL</span>
        <h1>{selected ? "Order details" : "Order history"}</h1>
        <p>{selected ? `A little update on your order from ${selected.restaurant_name}.` : "Every good meal has a story. Here are a few of yours."}</p>
      </header>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {selected ? (
        <div className="order-detail-card">
          <button className="back-link order-back" onClick={() => setSelectedId(null)}><ArrowLeft size={15} /> All orders</button>
          <div className="order-detail-head">
            <span className="order-detail-icon"><PackageCheck size={23} /></span>
            <div>
              <span className="eyebrow">ORDER {selected.order_id}</span>
              <h2>{selected.restaurant_name}</h2>
              <span className={`status-pill status-${selected.status.toLowerCase()}`}>{statusLabel(selected.status)}</span>
            </div>
            {!TERMINAL.includes(selected.status) && <span className="tracking-live"><i /> Live updates</span>}
          </div>
          <div className={`order-lifecycle ${selected.status === "CANCELLED" ? "is-cancelled" : ""}`}>
            {ORDER_FLOW.map((step, index) => {
              const currentIndex = ORDER_FLOW.indexOf(selected.status);
              const done = currentIndex >= index && selected.status !== "CANCELLED";
              return <div className={`lifecycle-step ${done ? "done" : ""} ${selected.status === step ? "current" : ""}`} key={step}>
                <span className="lifecycle-dot">{done ? "✓" : index + 1}</span>
                <span>{statusLabel(step)}</span>
              </div>;
            })}
          </div>
          {selected.status === "CANCELLED" && <div className="cancelled-note"><XCircle size={16} /> This order was cancelled{selected.cancel_reason ? `: ${selected.cancel_reason}` : "."}</div>}
          <div className="order-detail-section">
            <h3>What’s in the bag</h3>
            {selected.items.map((item) => (
              <div className="order-line" key={item.dishId}>
                <span>{item.quantity}× {item.name}</span>
                <b>{money(item.lineTotal)}</b>
              </div>
            ))}
            <div className="order-line order-line-total"><span>Total paid</span><b>{money(selected.pricing.total)}</b></div>
          </div>
          <div className="order-detail-section delivery-summary">
            <h3><MapPin size={16} /> Delivery</h3>
            <p><strong>{selected.delivery_address.label}</strong><br />{selected.delivery_address.street}, {selected.delivery_address.city}</p>
            <span>Estimated delivery · {selected.eta_minutes} minutes</span>
          </div>
          {CANCELLABLE.includes(selected.status) && (
            <button className="cancel-order-button" disabled={busy} onClick={() => void cancelSelected()}>
              <XCircle size={16} /> {busy ? "Cancelling…" : "Cancel order"}
            </button>
          )}
        </div>
      ) : loading ? (
        <div className="orders-empty">Loading your orders…</div>
      ) : orders.length === 0 ? (
        <div className="orders-empty"><span className="empty-bag"><PackageCheck size={25} /></span><h3>Your next favorite is waiting.</h3><p>Once you place an order with Genie, it will show up here.</p><button className="primary-button" onClick={onBack}>Find something delicious</button></div>
      ) : (
        <div className="orders-list">
          <div className="orders-list-top"><span>{orders.length} {orders.length === 1 ? "order" : "orders"}</span><button className="icon-button" aria-label="Refresh orders" onClick={() => void loadOrders()}><RefreshCw size={15} /></button></div>
          {orders.map((order) => (
            <button className="order-list-card" key={order.order_id} onClick={() => setSelectedId(order.order_id)}>
              <span className="order-list-icon"><PackageCheck size={18} /></span>
              <span className="order-list-main"><strong>{order.restaurant_name}</strong><small>{order.items.map((item) => item.name).join(", ")}</small><small>{new Date(order.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</small></span>
              <span className="order-list-right"><strong>{money(order.pricing.total)}</strong><span className={`status-pill status-${order.status.toLowerCase()}`}>{statusLabel(order.status)}</span></span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
