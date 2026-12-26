import type {
  Cart,
  ConversationDetail,
  ConversationSummary,
  Order,
  User,
} from "./types";

const API_BASE = (import.meta.env?.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(
  path: string,
  token?: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const error = body && typeof body === "object" ? body as {
      error?: { message?: string; code?: string };
    } : null;
    throw new ApiError(
      error?.error?.message ?? `Request failed (${response.status})`,
      response.status,
      error?.error?.code
    );
  }
  return response.json() as Promise<T>;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const api = {
  login: (email: string, password: string) =>
    request<{ user: User; token: string }>("/api/auth/login", undefined, json("POST", { email, password })),
  signup: (input: {
    name: string;
    email: string;
    password: string;
    city: string;
  }) =>
    request<{ user: User; token: string }>("/api/auth/signup", undefined, json("POST", input)),
  me: (token: string) => request<{ user: User }>("/api/auth/me", token),
  updateProfile: (token: string, input: {
    name: string;
    city: string;
    diet: User["profile"]["diet"];
    allergens: string[];
    budget: number | null;
    address: Pick<User["address"], "label" | "street" | "city">;
  }) =>
    request<{ user: User }>("/api/auth/profile", token, json("PATCH", input)),
  conversations: (token: string) =>
    request<{ conversations: ConversationSummary[] }>("/api/genie/conversations", token),
  conversation: (token: string, id: string) =>
    request<ConversationDetail>(`/api/genie/conversations/${encodeURIComponent(id)}`, token),
  cart: (token: string) => request<Cart>("/api/cart", token),
  updateCartQuantity: (token: string, dishId: string, quantity: number) =>
    request<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`, token, json("PATCH", { quantity })),
  removeCartItem: (token: string, dishId: string) =>
    request<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`, token, { method: "DELETE" }),
  orders: (token: string) => request<{ orders: Order[] }>("/api/orders", token),
  order: (token: string, orderId: string) =>
    request<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}`, token),
  cancelOrder: (token: string, orderId: string) =>
    request<{ order: Order }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, token, json("POST")),
};
