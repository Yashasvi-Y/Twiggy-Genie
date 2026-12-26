import { useState } from "react";
import { ChevronDown, ChevronUp, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import type { Cart, User } from "../lib/types";

function money(value: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
}

export function CartPanel({
  cart,
  user,
  busyDish,
  error,
  onQuantity,
  onRemove,
}: {
  cart: Cart | null;
  user: User;
  busyDish: string | null;
  error: string | null;
  onQuantity: (dishId: string, quantity: number) => void;
  onRemove: (dishId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const itemCount = cart?.itemCount ?? 0;
  const deliveryCityMismatch = Boolean(
    cart?.restaurant &&
    cart.restaurant.city.trim().toLocaleLowerCase("en-IN") !==
      user.address.city.trim().toLocaleLowerCase("en-IN")
  );
  return (
    <aside className={`cart-panel ${open ? "cart-open" : ""}`}>
      <button className="cart-mobile-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span><ShoppingBag size={18} /> Your bag <b>{itemCount}</b></span>
        {open ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
      </button>
      <div className="cart-panel-inner">
        <div className="cart-heading">
          <div>
            <span className="eyebrow">READY WHEN YOU ARE</span>
            <h2>Your bag <span>{itemCount}</span></h2>
          </div>
          <ShoppingBag className="cart-heading-icon" size={20} />
        </div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        {!cart ? (
          <div className="cart-empty"><span className="empty-bag"><ShoppingBag size={24} /></span><strong>Checking your bag…</strong></div>
        ) : cart.items.length === 0 ? (
          <div className="cart-empty">
            <span className="empty-bag"><ShoppingBag size={24} /></span>
            <strong>Your bag is taking a breather.</strong>
            <p>Ask Genie to find something delicious.</p>
          </div>
        ) : (
          <>
            {cart.restaurant && (
              <div className="cart-restaurant">
                <span className="restaurant-dot" />
                <div><strong>{cart.restaurant.name}</strong><small>{cart.restaurant.city}</small></div>
              </div>
            )}
            {deliveryCityMismatch && cart.restaurant && (
              <p className="inline-error" role="alert">
                {cart.restaurant.name} serves {cart.restaurant.city}, but your saved delivery address is in {user.address.city}. Update your delivery address or choose a restaurant in {user.address.city} before previewing an order.
              </p>
            )}
            <div className="cart-items">
              {cart.items.map((item) => (
                <div className="cart-item" key={item.dishId}>
                  <div className="cart-item-main">
                    <span className={`food-dot food-${item.veg_type}`} aria-label={item.veg_type} />
                    <div className="cart-item-copy">
                      <strong>{item.name}</strong>
                      <span>{money(item.unitPrice)} each</span>
                      {!item.available && (
                        <small className="inline-error">Not currently available for this cart.</small>
                      )}
                    </div>
                    <button className="icon-button remove-item" title={`Remove ${item.name}`} aria-label={`Remove ${item.name}`} disabled={busyDish === item.dishId} onClick={() => onRemove(item.dishId)}><Trash2 size={15} /></button>
                  </div>
                  <div className="cart-item-bottom">
                    <div className="quantity-stepper">
                      <button aria-label={`Decrease ${item.name}`} disabled={busyDish === item.dishId || item.quantity <= 1} onClick={() => onQuantity(item.dishId, item.quantity - 1)}><Minus size={13} /></button>
                      <span>{item.quantity}</span>
                      <button aria-label={`Increase ${item.name}`} disabled={busyDish === item.dishId || item.quantity >= 50} onClick={() => onQuantity(item.dishId, item.quantity + 1)}><Plus size={13} /></button>
                    </div>
                    <strong>{money(item.lineTotal)}</strong>
                  </div>
                </div>
              ))}
            </div>
            <div className="cart-delivery">
              <span>Delivering to</span>
              <strong>{user.address.label}</strong>
              <p>{user.address.street}, {user.address.city}</p>
              {cart.etaMinutes && <small>Estimated arrival · {cart.etaMinutes} min</small>}
            </div>
            <div className="cart-totals">
              <span>Subtotal <b>{money(cart.pricing.subtotal)}</b></span>
              <span>Delivery <b>{money(cart.pricing.deliveryFee)}</b></span>
              <span>Taxes <b>{money(cart.pricing.taxes)}</b></span>
              <span className="cart-total">Total <b>{money(cart.pricing.total)}</b></span>
            </div>
            <p className="cart-confirm-note">When your order is ready, Genie will show you a full preview before anything is placed.</p>
          </>
        )}
      </div>
    </aside>
  );
}
