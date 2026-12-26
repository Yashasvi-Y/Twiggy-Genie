import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Cart } from "../lib/types";

export function useCart(token: string | null) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyDish, setBusyDish] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const next = await api.cart(token);
      setCart(next);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load your cart.");
    }
  }, [token]);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => void refresh(), 20_000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  const setQuantity = useCallback(async (dishId: string, quantity: number) => {
    if (!token) return;
    setBusyDish(dishId);
    try {
      setCart(await api.updateCartQuantity(token, dishId, quantity));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update your cart.");
    } finally {
      setBusyDish(null);
    }
  }, [token]);

  const remove = useCallback(async (dishId: string) => {
    if (!token) return;
    setBusyDish(dishId);
    try {
      setCart(await api.removeCartItem(token, dishId));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to remove this item.");
    } finally {
      setBusyDish(null);
    }
  }, [token]);

  return { cart, error, busyDish, refresh, setQuantity, remove };
}
