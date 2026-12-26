import { env } from "../../../config/env.js";
import { Cart, Dish, Restaurant, type ICart } from "../../../models/index.js";
import type { LineItemSnapshot, PricingSummary } from "../../../models/types.js";
import { AppError } from "../../../middleware/errorHandler.js";
import { estimateDeliveryEtaMinutes } from "../../../utils/geo.js";
import { getUserOrThrow } from "./authService.js";
import { assertDishSafety, sanitizeUntrustedText } from "./safety.js";
import {
  assertRestaurantCanDeliverToAddress,
  isRestaurantServiceable,
} from "./deliveryService.js";

const MAX_ITEM_QUANTITY = 50;

export function calculatePricing(items: readonly LineItemSnapshot[]): PricingSummary {
  const subtotal =
    Math.round(
      items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) * 100
    ) / 100;
  if (items.length === 0 || subtotal === 0) {
    return { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0 };
  }
  const deliveryFee = env.DELIVERY_FEE_INR;
  const taxes = Math.round(subtotal * env.TAX_RATE * 100) / 100;
  const total = Math.round((subtotal + deliveryFee + taxes) * 100) / 100;
  return { subtotal, deliveryFee, taxes, total };
}

export interface CartView {
  userId: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    accepts_orders: boolean;
    description: string;
  } | null;
  items: Array<
    LineItemSnapshot & {
      lineTotal: number;
      available: boolean;
    }
  >;
  itemCount: number;
  pricing: PricingSummary;
  etaMinutes: number | null;
  updatedAt: Date | null;
}

async function getOrInitCart(userId: string): Promise<ICart | null> {
  return Cart.findOne({ userId });
}

export async function getCart(userId: string): Promise<CartView> {
  const user = await getUserOrThrow(userId);
  const cart = await getOrInitCart(userId);

  if (!cart || cart.items.length === 0 || !cart.restaurantId) {
    return {
      userId,
      restaurant: null,
      items: [],
      itemCount: 0,
      pricing: { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0 },
      etaMinutes: null,
      updatedAt: cart?.updatedAt ?? null,
    };
  }

  const restaurant = await Restaurant.findOne({ id: cart.restaurantId }).lean();
  const serviceable = Boolean(
    restaurant && isRestaurantServiceable(restaurant, user.address)
  );
  const dishIds = cart.items.map((i) => i.dishId);
  const liveDishes = await Dish.find({ id: { $in: dishIds } }).lean();
  const dishMap = new Map(liveDishes.map((d) => [d.id, d]));

  const items = cart.items.map((item) => {
    const live = dishMap.get(item.dishId);
    const unitPrice = live ? live.price : item.unitPrice;
    const prepMinutes = live ? live.prep_minutes : item.prep_minutes;
    return {
      dishId: item.dishId,
      name: live?.name ?? item.name,
      unitPrice,
      quantity: item.quantity,
      veg_type: live?.veg_type ?? item.veg_type,
      jain_friendly: live?.jain_friendly ?? item.jain_friendly,
      allergens: live ? [...live.allergens] : [...item.allergens],
      prep_minutes: prepMinutes,
      lineTotal: Math.round(unitPrice * item.quantity * 100) / 100,
      available: Boolean(
        live &&
          restaurant &&
          live.restaurant_id === restaurant.id &&
          restaurant.is_open &&
          serviceable
      ),
    };
  });

  const pricing = calculatePricing(items);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const allItemsAvailable = items.every((item) => item.available);
  const etaMinutes = restaurant && serviceable && allItemsAvailable
    ? estimateDeliveryEtaMinutes(
        maxPrep,
        { lat: restaurant.lat, lng: restaurant.lng },
        { lat: user.address.lat, lng: user.address.lng }
      )
    : null;

  return {
    userId,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          is_open: restaurant.is_open,
          accepts_orders: restaurant.is_open,
          description: sanitizeUntrustedText(restaurant.description).text,
        }
      : null,
    items,
    itemCount,
    pricing,
    etaMinutes,
    updatedAt: cart.updatedAt,
  };
}

export interface AddCartItemInput {
  dishId: string;
  quantity?: number;
  clearIfDifferentRestaurant?: boolean;
}

export async function addCartItem(
  userId: string,
  input: AddCartItemInput
): Promise<CartView> {
  const quantity = input.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
    throw new AppError(
      400,
      "INVALID_QUANTITY",
      `Quantity must be an integer between 1 and ${MAX_ITEM_QUANTITY}`
    );
  }

  const user = await getUserOrThrow(userId);
  const dish = await Dish.findOne({ id: input.dishId }).lean();
  if (!dish) {
    throw new AppError(404, "DISH_NOT_FOUND", `Dish '${input.dishId}' not found`);
  }

  const restaurant = await Restaurant.findOne({ id: dish.restaurant_id }).lean();
  if (!restaurant) {
    throw new AppError(
      404,
      "RESTAURANT_NOT_FOUND",
      `Restaurant '${dish.restaurant_id}' not found`
    );
  }

  if (!restaurant.is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders`
    );
  }

  // Enforce dietary & allergen guardrails on every mutation
  assertDishSafety(dish, user.profile);

  let cart = await Cart.findOne({ userId });
  if (!cart) {
    cart = new Cart({
      userId,
      restaurantId: restaurant.id,
      items: [],
    });
  } else if (
    cart.items.length > 0 &&
    cart.restaurantId &&
    cart.restaurantId !== restaurant.id
  ) {
    if (!input.clearIfDifferentRestaurant) {
      throw new AppError(
        409,
        "RESTAURANT_MISMATCH",
        `Your cart contains items from restaurant '${cart.restaurantId}'. Clear your cart or pass clearIfDifferentRestaurant: true to order from '${restaurant.id}'.`,
        {
          currentRestaurantId: cart.restaurantId,
          requestedRestaurantId: restaurant.id,
        }
      );
    }
    cart.items = [];
    cart.restaurantId = restaurant.id;
  } else {
    cart.restaurantId = restaurant.id;
  }

  assertRestaurantCanDeliverToAddress(restaurant, user.address);

  const existing = cart.items.find((i) => i.dishId === dish.id);
  if (existing) {
    const newQty = existing.quantity + quantity;
    if (newQty > MAX_ITEM_QUANTITY) {
      throw new AppError(
        400,
        "INVALID_QUANTITY",
        `Maximum quantity per item is ${MAX_ITEM_QUANTITY}`
      );
    }
    existing.quantity = newQty;
    existing.unitPrice = dish.price;
    existing.name = dish.name;
    existing.veg_type = dish.veg_type;
    existing.jain_friendly = dish.jain_friendly;
    existing.allergens = [...dish.allergens];
    existing.prep_minutes = dish.prep_minutes;
  } else {
    cart.items.push({
      dishId: dish.id,
      name: dish.name,
      unitPrice: dish.price,
      quantity,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      allergens: [...dish.allergens],
      prep_minutes: dish.prep_minutes,
    });
  }

  cart.markModified("items");
  await cart.save();
  return getCart(userId);
}

export async function updateCartItem(
  userId: string,
  dishId: string,
  quantity: number
): Promise<CartView> {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_ITEM_QUANTITY) {
    throw new AppError(
      400,
      "INVALID_QUANTITY",
      `Quantity must be an integer between 0 and ${MAX_ITEM_QUANTITY}`
    );
  }

  if (quantity === 0) {
    return removeCartItem(userId, dishId);
  }

  const user = await getUserOrThrow(userId);
  const cart = await Cart.findOne({ userId });
  if (!cart) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
  }

  const existing = cart.items.find((i) => i.dishId === dishId);
  if (!existing) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
  }

  const dish = await Dish.findOne({ id: dishId }).lean();
  if (!dish) {
    throw new AppError(404, "DISH_NOT_FOUND", `Dish '${dishId}' is no longer available`);
  }
  if (dish.restaurant_id !== cart.restaurantId) {
    throw new AppError(
      409,
      "ITEM_UNAVAILABLE",
      `Dish '${dish.name}' is no longer available at this cart's restaurant`
    );
  }

  const restaurant = await Restaurant.findOne({ id: dish.restaurant_id }).lean();
  if (!restaurant || !restaurant.is_open) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      "This restaurant is currently closed and cannot accept orders"
    );
  }

  assertDishSafety(dish, user.profile);

  existing.quantity = quantity;
  existing.unitPrice = dish.price;
  existing.name = dish.name;
  existing.veg_type = dish.veg_type;
  existing.jain_friendly = dish.jain_friendly;
  existing.allergens = [...dish.allergens];
  existing.prep_minutes = dish.prep_minutes;

  cart.markModified("items");
  await cart.save();
  return getCart(userId);
}

export async function adjustCartItemQuantity(
  userId: string,
  dishId: string,
  changeBy: number
): Promise<CartView> {
  if (
    !Number.isInteger(changeBy) ||
    changeBy === 0 ||
    Math.abs(changeBy) > MAX_ITEM_QUANTITY
  ) {
    throw new AppError(
      400,
      "INVALID_QUANTITY_CHANGE",
      `Quantity change must be a non-zero integer between -${MAX_ITEM_QUANTITY} and ${MAX_ITEM_QUANTITY}`
    );
  }

  const cart = await Cart.findOne({ userId });
  const existing = cart?.items.find((item) => item.dishId === dishId);
  if (!existing) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
  }

  const nextQuantity = existing.quantity + changeBy;
  if (nextQuantity < 0 || nextQuantity > MAX_ITEM_QUANTITY) {
    throw new AppError(
      400,
      "INVALID_QUANTITY",
      `The requested change would put this item quantity outside the range 0 to ${MAX_ITEM_QUANTITY}`
    );
  }

  return updateCartItem(userId, dishId, nextQuantity);
}

export async function removeCartItem(
  userId: string,
  dishId: string
): Promise<CartView> {
  const cart = await Cart.findOne({ userId });
  if (!cart) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
  }

  const nextItems = cart.items.filter((i) => i.dishId !== dishId);
  if (nextItems.length === cart.items.length) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
  }

  cart.items = nextItems;
  if (cart.items.length === 0) {
    cart.restaurantId = null;
  }
  cart.markModified("items");
  await cart.save();
  return getCart(userId);
}

export async function clearCart(userId: string): Promise<CartView> {
  await Cart.findOneAndUpdate(
    { userId },
    { $set: { restaurantId: null, items: [] } },
    { upsert: true }
  );
  return getCart(userId);
}
