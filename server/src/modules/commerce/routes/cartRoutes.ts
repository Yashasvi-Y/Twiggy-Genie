import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../../../middleware/auth.js";
import { requireDatabase } from "../../../middleware/requireDatabase.js";
import {
  addCartItem,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItem,
} from "../services/cartService.js";

const addItemSchema = z.object({
  dishId: z.string().min(1).optional(),
  dish_id: z.string().min(1).optional(),
  quantity: z.number().int().min(1).max(50).optional().default(1),
  clearIfDifferentRestaurant: z.boolean().optional().default(false),
});

const updateItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export const cartRouter = Router();

cartRouter.use(requireAuth, requireDatabase);

cartRouter.get("/", async (req, res) => {
  const cart = await getCart(req.user!.id);
  res.json(cart);
});

cartRouter.post("/items", async (req, res) => {
  const body = addItemSchema.parse(req.body);
  const dishId = body.dishId ?? body.dish_id;
  if (!dishId) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "dishId (or dish_id) is required",
      },
    });
    return;
  }
  const cart = await addCartItem(req.user!.id, {
    dishId,
    quantity: body.quantity,
    clearIfDifferentRestaurant: body.clearIfDifferentRestaurant,
  });
  res.status(201).json(cart);
});

cartRouter.patch("/items/:dishId", async (req, res) => {
  const body = updateItemSchema.parse(req.body);
  const cart = await updateCartItem(
    req.user!.id,
    String(req.params.dishId),
    body.quantity
  );
  res.json(cart);
});

cartRouter.delete("/items/:dishId", async (req, res) => {
  const cart = await removeCartItem(req.user!.id, String(req.params.dishId));
  res.json(cart);
});

cartRouter.delete("/", async (req, res) => {
  const cart = await clearCart(req.user!.id);
  res.json(cart);
});
