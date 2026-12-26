export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface Address {
  label: string;
  street: string;
  city: string;
  lat: number;
  lng: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  profile: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget: number | null;
  };
  address: Address;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  lastMessagePreview: string;
}

export interface ConfirmationState {
  confirmationId: string;
  total: number;
  expiresAt: string;
  requiresHighValueReconfirm: boolean;
  userBudget: number | null;
  exceedsUserBudget: boolean;
  budgetConfirmed: boolean;
}

export interface StoredMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  toolName: string | null;
  data: unknown;
  createdAt: string;
}

export interface ConversationDetail {
  conversation: {
    id: string;
    title: string;
    pendingConfirmation: ConfirmationState | null;
    updatedAt: string;
  };
  messages: StoredMessage[];
}

export interface CartItem {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
  prep_minutes: number;
  lineTotal: number;
  available: boolean;
}

export interface Cart {
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    accepts_orders: boolean;
    description: string;
  } | null;
  items: CartItem[];
  itemCount: number;
  pricing: {
    subtotal: number;
    deliveryFee: number;
    taxes: number;
    total: number;
  };
  etaMinutes: number | null;
}

export interface Order {
  order_id: string;
  restaurant_name: string;
  items: Array<{
    dishId: string;
    name: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  delivery_address: Address;
  pricing: Cart["pricing"];
  eta_minutes: number;
  status: OrderStatus;
  status_history: Array<{ status: OrderStatus; timestamp: string; note?: string }>;
  cancel_reason: string | null;
  created_at: string;
}

export type GenieEvent =
  | { type: "conversation"; conversationId: string }
  | { type: "assistant_delta"; text: string }
  | { type: "tool_start"; toolName: string; toolCallId?: string }
  | { type: "tool_result"; toolName: string; toolCallId?: string; result: unknown }
  | { type: "assistant_complete"; text: string }
  | { type: "error"; code?: string; message: string };

export interface GenieToolActivity {
  id: string;
  name: string;
  status: "running" | "complete" | "error";
  result?: unknown;
}

export interface GenieChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  streaming?: boolean;
  tools?: GenieToolActivity[];
  preview?: OrderPreview;
  placedOrder?: OrderReceipt;
}

export interface OrderReceipt {
  order_id: string;
  restaurant_name: string;
  pricing: Cart["pricing"];
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  restaurant: { name: string; city: string };
  delivery_address: Address;
  items: Array<{
    dishId: string;
    name: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  pricing: Cart["pricing"];
  eta_minutes: number;
  requires_high_value_reconfirm: boolean;
  exceeds_user_budget: boolean;
  user_budget_inr: number | null;
  warnings: string[];
}
