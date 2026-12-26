import crypto from "node:crypto";
import { env } from "../../../config/env.js";
import {
  CANCELLABLE_STATUSES,
  Cart,
  Dish,
  Order,
  OrderConfirmation,
  Restaurant,
  type AddressSnapshot,
  type IOrder,
  type LineItemSnapshot,
  type OrderStatus,
  type PricingSummary,
  type StatusHistoryEntry,
} from "../../../models/index.js";
import { AppError } from "../../../middleware/errorHandler.js";
import { estimateDeliveryEtaMinutes } from "../../../utils/geo.js";
import { getUserOrThrow } from "./authService.js";
import { calculatePricing } from "./cartService.js";
import { orderSimulator } from "./orderSimulator.js";
import { assertDishSafety, sanitizeUntrustedText } from "./safety.js";
import { assertRestaurantCanDeliverToAddress } from "./deliveryService.js";

function computeCartVersionHash(params: {
  userId: string;
  restaurantId: string;
  items: readonly LineItemSnapshot[];
  deliveryAddress: AddressSnapshot;
}): string {
  const sortedItems = [...params.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}:${i.unitPrice}`);

  const payload = JSON.stringify({
    userId: params.userId,
    restaurantId: params.restaurantId,
    items: sortedItems,
    addr: {
      street: params.deliveryAddress.street.trim(),
      city: params.deliveryAddress.city.trim(),
      lat: params.deliveryAddress.lat,
      lng: params.deliveryAddress.lng,
    },
  });

  return crypto.createHash("sha256").update(payload).digest("hex");
}

function getHighValueThreshold(): number {
  const val = Number(process.env.HIGH_VALUE_THRESHOLD_INR);
  return Number.isFinite(val) && val > 0 ? val : env.HIGH_VALUE_THRESHOLD_INR;
}

function getConfirmationTtlSeconds(): number {
  const val = Number(process.env.CONFIRMATION_TTL_SECONDS);
  return Number.isFinite(val) && val > 0 ? val : env.CONFIRMATION_TTL_SECONDS;
}

export interface OrderPreviewResult {
  confirmation_id: string;
  expires_at: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    description: string;
  };
  delivery_address: AddressSnapshot;
  items: Array<LineItemSnapshot & { lineTotal: number }>;
  pricing: PricingSummary;
  eta_minutes: number;
  requires_high_value_reconfirm: boolean;
  exceeds_user_budget: boolean;
  user_budget_inr: number | null;
  warnings: string[];
  message: string;
}

/**
 * Generates an expiring, user-bound, single-use confirmation ID after revalidating
 * cart items, live DB prices, restaurant open status, and dietary/allergen safety.
 */
export async function previewOrder(
  userId: string,
  options: { deliveryAddress?: Partial<AddressSnapshot> } = {}
): Promise<OrderPreviewResult> {
  const user = await getUserOrThrow(userId);
  const cart = await Cart.findOne({ userId });

  if (!cart || cart.items.length === 0 || !cart.restaurantId) {
    throw new AppError(400, "EMPTY_CART", "Cannot preview an empty cart");
  }

  const restaurant = await Restaurant.findOne({ id: cart.restaurantId }).lean();
  if (!restaurant) {
    throw new AppError(
      404,
      "RESTAURANT_NOT_FOUND",
      `Restaurant '${cart.restaurantId}' not found`
    );
  }
  if (!restaurant.is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders`
    );
  }

  const dishIds = cart.items.map((i) => i.dishId);
  const liveDishes = await Dish.find({ id: { $in: dishIds } }).lean();
  const dishMap = new Map(liveDishes.map((d) => [d.id, d]));

  const validatedItems: LineItemSnapshot[] = [];
  let priceChanged = false;

  for (const cartItem of cart.items) {
    const live = dishMap.get(cartItem.dishId);
    if (!live || live.restaurant_id !== restaurant.id) {
      throw new AppError(
        409,
        "ITEM_UNAVAILABLE",
        `Dish '${cartItem.name}' (${cartItem.dishId}) is no longer available at ${restaurant.name}`
      );
    }
    assertDishSafety(live, user.profile);

    if (live.price !== cartItem.unitPrice) {
      priceChanged = true;
      cartItem.unitPrice = live.price;
      cartItem.name = live.name;
      cartItem.prep_minutes = live.prep_minutes;
      cartItem.veg_type = live.veg_type;
      cartItem.jain_friendly = live.jain_friendly;
      cartItem.allergens = [...live.allergens];
    }

    validatedItems.push({
      dishId: live.id,
      name: live.name,
      unitPrice: live.price,
      quantity: cartItem.quantity,
      veg_type: live.veg_type,
      jain_friendly: live.jain_friendly,
      allergens: [...live.allergens],
      prep_minutes: live.prep_minutes,
    });
  }

  if (priceChanged) {
    cart.markModified("items");
    await cart.save();
  }

  // Delivery address comes strictly from user profile or explicit authenticated request override —
  // never from untrusted restaurant descriptions.
  const deliveryAddress: AddressSnapshot = {
    label: options.deliveryAddress?.label?.trim() || user.address.label,
    street: options.deliveryAddress?.street?.trim() || user.address.street,
    city: options.deliveryAddress?.city?.trim() || user.address.city,
    lat: options.deliveryAddress?.lat ?? user.address.lat,
    lng: options.deliveryAddress?.lng ?? user.address.lng,
  };

  const changesDeliveryCity =
    options.deliveryAddress?.city !== undefined &&
    options.deliveryAddress.city.trim().toLocaleLowerCase("en-IN") !==
      user.address.city.trim().toLocaleLowerCase("en-IN");
  if (
    changesDeliveryCity &&
    (options.deliveryAddress?.street === undefined ||
      options.deliveryAddress.lat === undefined ||
      options.deliveryAddress.lng === undefined)
  ) {
    throw new AppError(
      400,
      "COMPLETE_DELIVERY_ADDRESS_REQUIRED",
      "Changing delivery cities requires a complete address. Update your saved delivery address in Preferences or choose a restaurant in your saved delivery city."
    );
  }
  assertRestaurantCanDeliverToAddress(restaurant, deliveryAddress);

  const pricing = calculatePricing(validatedItems);
  const maxPrep = Math.max(...validatedItems.map((i) => i.prep_minutes));
  const etaMinutes = estimateDeliveryEtaMinutes(
    maxPrep,
    { lat: restaurant.lat, lng: restaurant.lng },
    { lat: deliveryAddress.lat, lng: deliveryAddress.lng }
  );

  const highValueThreshold = getHighValueThreshold();
  const requiresHighValueReconfirm = pricing.total > highValueThreshold;
  const exceedsUserBudget =
    user.profile.budget != null && pricing.total > user.profile.budget;

  const warnings: string[] = [];
  if (priceChanged) {
    warnings.push("One or more item prices were updated to current menu prices.");
  }
  if (exceedsUserBudget) {
    warnings.push(
      `Order total ₹${pricing.total} exceeds your budget of ₹${user.profile.budget}.`
    );
  }
  if (requiresHighValueReconfirm) {
    warnings.push(
      `Order total ₹${pricing.total} exceeds ₹${highValueThreshold}. Explicit reconfirmation (high_value_confirmed: true) is required to place this order.`
    );
  }

  const cartVersionHash = computeCartVersionHash({
    userId,
    restaurantId: restaurant.id,
    items: validatedItems,
    deliveryAddress,
  });

  const confirmationId = `cnf_${crypto.randomUUID()}`;
  const ttlSeconds = getConfirmationTtlSeconds();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  await OrderConfirmation.create({
    confirmationId,
    userId: user._id,
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    items: validatedItems,
    cartVersionHash,
    deliveryAddress,
    pricing,
    etaMinutes,
    requiresHighValueReconfirm,
    used: false,
    usedAt: null,
    expiresAt,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      description: sanitizeUntrustedText(restaurant.description).text,
    },
    delivery_address: deliveryAddress,
    items: validatedItems.map((item) => ({
      ...item,
      lineTotal: Math.round(item.unitPrice * item.quantity * 100) / 100,
    })),
    pricing,
    eta_minutes: etaMinutes,
    requires_high_value_reconfirm: requiresHighValueReconfirm,
    exceeds_user_budget: exceedsUserBudget,
    user_budget_inr: user.profile.budget ?? null,
    warnings,
    message: requiresHighValueReconfirm
      ? `Total is ₹${pricing.total} (above ₹${highValueThreshold}). Please explicitly confirm before placing the order.`
      : `Order preview ready. Confirm with confirmation_id '${confirmationId}' before ${expiresAt.toISOString()}.`,
  };
}

export interface PlaceOrderInput {
  confirmationId: string;
  highValueConfirmed?: boolean;
  budgetConfirmed?: boolean;
}

export async function confirmOrderBudget(
  userId: string,
  confirmationId: string
): Promise<void> {
  const user = await getUserOrThrow(userId);
  const confirmation = await OrderConfirmation.findOne({
    confirmationId,
    userId: user._id,
  });
  if (!confirmation) {
    throw new AppError(
      404,
      "INVALID_CONFIRMATION_ID",
      "Confirmation ID is invalid or does not belong to this user"
    );
  }
  if (confirmation.used) {
    throw new AppError(
      409,
      "CONFIRMATION_ALREADY_USED",
      "This confirmation ID has already been used."
    );
  }
  if (confirmation.expiresAt.getTime() <= Date.now()) {
    throw new AppError(
      410,
      "CONFIRMATION_EXPIRED",
      "This confirmation ID has expired. Please preview the order again."
    );
  }
  if (
    user.profile.budget == null ||
    confirmation.pricing.total <= user.profile.budget
  ) {
    throw new AppError(
      409,
      "BUDGET_CONFIRMATION_NOT_REQUIRED",
      "The order does not exceed the user's saved budget."
    );
  }

  const updated = await OrderConfirmation.findOneAndUpdate(
    {
      confirmationId,
      userId: user._id,
      used: false,
      expiresAt: { $gt: new Date() },
    },
    { $set: { budgetConfirmed: true } },
    { returnDocument: "after" }
  );
  if (!updated) {
    throw new AppError(
      409,
      "CONFIRMATION_EXPIRED",
      "This confirmation ID expired or was already used."
    );
  }
}

export interface OrderView {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  items: Array<LineItemSnapshot & { lineTotal: number }>;
  delivery_address: AddressSnapshot;
  pricing: PricingSummary;
  eta_minutes: number;
  status: OrderStatus;
  status_history: StatusHistoryEntry[];
  cancel_reason: string | null;
  high_value_confirmed: boolean;
  created_at: Date;
  updated_at: Date;
}

export function toOrderView(order: IOrder): OrderView {
  return {
    order_id: order.orderId,
    restaurant_id: order.restaurantId,
    restaurant_name: order.restaurantName,
    confirmation_id: order.confirmationId,
    items: order.items.map((item) => ({
      dishId: item.dishId,
      name: item.name,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      veg_type: item.veg_type,
      jain_friendly: item.jain_friendly,
      allergens: [...item.allergens],
      prep_minutes: item.prep_minutes,
      lineTotal: Math.round(item.unitPrice * item.quantity * 100) / 100,
    })),
    delivery_address: {
      label: order.deliveryAddress.label,
      street: order.deliveryAddress.street,
      city: order.deliveryAddress.city,
      lat: order.deliveryAddress.lat,
      lng: order.deliveryAddress.lng,
    },
    pricing: {
      subtotal: order.pricing.subtotal,
      deliveryFee: order.pricing.deliveryFee,
      taxes: order.pricing.taxes,
      total: order.pricing.total,
    },
    eta_minutes: order.etaMinutes,
    status: order.status,
    status_history: order.statusHistory.map((h) => ({
      status: h.status,
      timestamp: h.timestamp,
      ...(h.note ? { note: h.note } : {}),
    })),
    cancel_reason: order.cancelReason ?? null,
    high_value_confirmed: order.highValueConfirmed,
    created_at: order.createdAt,
    updated_at: order.updatedAt,
  };
}

/**
 * Places an order ONLY when given a valid, unexpired, unused, user-bound confirmationId
 * generated by previewOrder. Atomically marks the confirmation as used.
 */
export async function placeOrder(
  userId: string,
  input: PlaceOrderInput
): Promise<OrderView> {
  const confirmationId = input.confirmationId?.trim();
  if (!confirmationId) {
    throw new AppError(
      400,
      "CONFIRMATION_REQUIRED",
      "A valid confirmation_id generated by preview_order is required to place an order"
    );
  }

  const user = await getUserOrThrow(userId);
  const confirmation = await OrderConfirmation.findOne({ confirmationId });

  // Return 404 for unknown or cross-user confirmation IDs to prevent enumeration
  if (!confirmation || confirmation.userId.toString() !== user._id.toString()) {
    throw new AppError(
      404,
      "INVALID_CONFIRMATION_ID",
      "Confirmation ID is invalid or does not belong to this user"
    );
  }

  if (confirmation.used) {
    throw new AppError(
      409,
      "CONFIRMATION_ALREADY_USED",
      "This confirmation ID has already been used. Please generate a new order preview."
    );
  }

  if (confirmation.expiresAt.getTime() <= Date.now()) {
    throw new AppError(
      410,
      "CONFIRMATION_EXPIRED",
      "This confirmation ID has expired. Please call preview_order again."
    );
  }

  // Revalidate cart consistency
  const cart = await Cart.findOne({ userId: user._id });
  if (!cart || cart.items.length === 0 || !cart.restaurantId) {
    throw new AppError(
      409,
      "CART_CHANGED_AFTER_PREVIEW",
      "Your cart is empty or changed after preview. Please preview the order again."
    );
  }

  const currentHash = computeCartVersionHash({
    userId,
    restaurantId: cart.restaurantId,
    items: cart.items,
    deliveryAddress: confirmation.deliveryAddress,
  });

  if (currentHash !== confirmation.cartVersionHash) {
    throw new AppError(
      409,
      "CART_CHANGED_AFTER_PREVIEW",
      "Your cart was modified after the order preview. Please preview the order again."
    );
  }

  // Revalidate restaurant open status
  const restaurant = await Restaurant.findOne({ id: confirmation.restaurantId }).lean();
  if (!restaurant || !restaurant.is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      "This restaurant is currently closed and cannot accept orders"
    );
  }
  assertRestaurantCanDeliverToAddress(restaurant, confirmation.deliveryAddress);

  // Revalidate live dish availability, prices, and user dietary/allergen constraints
  const dishIds = confirmation.items.map((i) => i.dishId);
  const liveDishes = await Dish.find({ id: { $in: dishIds } }).lean();
  const dishMap = new Map(liveDishes.map((d) => [d.id, d]));

  for (const item of confirmation.items) {
    const live = dishMap.get(item.dishId);
    if (!live || live.restaurant_id !== restaurant.id) {
      throw new AppError(
        409,
        "ITEM_UNAVAILABLE",
        `Dish '${item.name}' (${item.dishId}) is no longer available`
      );
    }
    if (live.price !== item.unitPrice) {
      throw new AppError(
        409,
        "PRICE_CHANGED",
        `Price for '${live.name}' changed from ₹${item.unitPrice} to ₹${live.price}. Please preview the order again.`
      );
    }
    assertDishSafety(live, user.profile);
  }

  // Revalidate high-value threshold BEFORE consuming the confirmation token
  const highValueThreshold = getHighValueThreshold();
  if (
    confirmation.pricing.total > highValueThreshold &&
    input.highValueConfirmed !== true
  ) {
    throw new AppError(
      409,
      "HIGH_VALUE_RECONFIRMATION_REQUIRED",
      `Order total ₹${confirmation.pricing.total} exceeds ₹${highValueThreshold}. Please explicitly reconfirm with high_value_confirmed: true.`,
      {
        total: confirmation.pricing.total,
        threshold: highValueThreshold,
        confirmation_id: confirmationId,
      }
    );
  }

  if (
    user.profile.budget != null &&
    confirmation.pricing.total > user.profile.budget &&
    confirmation.budgetConfirmed !== true
  ) {
    if (input.budgetConfirmed === true) {
      await confirmOrderBudget(userId, confirmationId);
      throw new AppError(
        409,
        "BUDGET_RECONFIRMATION_RECORDED",
        "Budget confirmation recorded. Submit a separate request to place the order.",
        {
          total: confirmation.pricing.total,
          budget: user.profile.budget,
          confirmation_id: confirmationId,
        }
      );
    }
    throw new AppError(
      409,
      "BUDGET_RECONFIRMATION_REQUIRED",
      `Order total ₹${confirmation.pricing.total} exceeds your saved budget of ₹${user.profile.budget}. Explicit budget confirmation is required.`,
      {
        total: confirmation.pricing.total,
        budget: user.profile.budget,
        confirmation_id: confirmationId,
      }
    );
  }

  // Atomically mark confirmation as used to guarantee single-use under concurrent requests
  const claimed = await OrderConfirmation.findOneAndUpdate(
    {
      confirmationId,
      userId: user._id,
      used: false,
      expiresAt: { $gt: new Date() },
    },
    { $set: { used: true, usedAt: new Date() } },
    { returnDocument: "after" }
  );

  if (!claimed) {
    throw new AppError(
      409,
      "CONFIRMATION_ALREADY_USED",
      "Confirmation ID is expired or was already used"
    );
  }

  const now = new Date();
  const orderId = `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  const order = await Order.create({
    orderId,
    userId: user._id,
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    confirmationId,
    items: confirmation.items,
    deliveryAddress: confirmation.deliveryAddress,
    pricing: confirmation.pricing,
    etaMinutes: confirmation.etaMinutes,
    status: "PLACED",
    statusHistory: [
      {
        status: "PLACED",
        timestamp: now,
        note: "Order placed",
      },
    ],
    cancelReason: null,
    highValueConfirmed: Boolean(input.highValueConfirmed),
  });

  // Clear user cart after successful placement
  await Cart.findOneAndUpdate(
    { userId: user._id },
    { $set: { restaurantId: null, items: [] } }
  );

  orderSimulator.emitStatus(order.orderId, "PLACED", "Order placed");
  orderSimulator.schedule(order.orderId);

  return toOrderView(order);
}

export async function listOrders(userId: string): Promise<OrderView[]> {
  const orders = await Order.find({ userId }).sort({ createdAt: -1 });
  return orders.map(toOrderView);
}

export async function getOrder(userId: string, orderId: string): Promise<OrderView> {
  const order = await Order.findOne({ orderId, userId });
  if (!order) {
    throw new AppError(404, "ORDER_NOT_FOUND", `Order '${orderId}' not found`);
  }
  return toOrderView(order);
}

export async function cancelOrder(
  userId: string,
  orderId: string,
  reason?: string
): Promise<OrderView> {
  const existing = await Order.findOne({ orderId, userId });
  if (!existing) {
    throw new AppError(404, "ORDER_NOT_FOUND", `Order '${orderId}' not found`);
  }

  if (existing.status === "CANCELLED") {
    throw new AppError(409, "ORDER_ALREADY_CANCELLED", `Order '${orderId}' is already cancelled`);
  }

  if (!CANCELLABLE_STATUSES.includes(existing.status)) {
    throw new AppError(
      409,
      "ORDER_NOT_CANCELLABLE",
      `Order '${orderId}' cannot be cancelled once it is '${existing.status}'`
    );
  }

  const now = new Date();
  const cleanReason = reason?.trim() || "Cancelled by user";
  const updated = await Order.findOneAndUpdate(
    {
      orderId,
      userId,
      status: { $in: CANCELLABLE_STATUSES },
    },
    {
      $set: { status: "CANCELLED", cancelReason: cleanReason },
      $push: {
        statusHistory: {
          status: "CANCELLED",
          timestamp: now,
          note: cleanReason,
        },
      },
    },
    { returnDocument: "after" }
  );

  if (!updated) {
    throw new AppError(
      409,
      "ORDER_NOT_CANCELLABLE",
      `Order '${orderId}' status changed and can no longer be cancelled`
    );
  }

  orderSimulator.cancelTimer(orderId);
  orderSimulator.emitStatus(orderId, "CANCELLED", cleanReason);

  return toOrderView(updated);
}
