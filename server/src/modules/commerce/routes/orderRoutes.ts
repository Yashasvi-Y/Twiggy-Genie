import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../../../middleware/auth.js";
import { requireDatabase } from "../../../middleware/requireDatabase.js";
import {
  cancelOrder,
  getOrder,
  listOrders,
  placeOrder,
  previewOrder,
} from "../services/orderService.js";
import { orderSimulator, type OrderEventPayload } from "../services/orderSimulator.js";

const previewSchema = z
  .object({
    deliveryAddress: z
      .object({
        label: z.string().min(1).max(60).optional(),
        street: z.string().min(1).max(200).optional(),
        city: z.string().min(1).max(80).optional(),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
      })
      .optional(),
  })
  .optional()
  .default({});

const placeOrderSchema = z.object({
  confirmationId: z.string().optional(),
  confirmation_id: z.string().optional(),
  highValueConfirmed: z.boolean().optional(),
  high_value_confirmed: z.boolean().optional(),
  budgetConfirmed: z.boolean().optional(),
  budget_confirmed: z.boolean().optional(),
});

const cancelOrderSchema = z
  .object({
    reason: z.string().max(300).optional(),
  })
  .optional()
  .default({});

export const orderRouter = Router();

orderRouter.use(requireAuth, requireDatabase);

orderRouter.post("/preview", async (req, res) => {
  const body = previewSchema.parse(req.body ?? {});
  const preview = await previewOrder(req.user!.id, {
    deliveryAddress: body.deliveryAddress,
  });
  res.status(201).json(preview);
});

orderRouter.post("/", async (req, res) => {
  const body = placeOrderSchema.parse(req.body ?? {});
  const confirmationId = body.confirmationId ?? body.confirmation_id ?? "";
  const highValueConfirmed =
    body.highValueConfirmed ?? body.high_value_confirmed ?? false;
  const budgetConfirmed =
    body.budgetConfirmed ?? body.budget_confirmed ?? false;

  const order = await placeOrder(req.user!.id, {
    confirmationId,
    highValueConfirmed,
    budgetConfirmed,
  });
  res.status(201).json({ order });
});

orderRouter.get("/", async (req, res) => {
  const orders = await listOrders(req.user!.id);
  res.json({ orders });
});

orderRouter.get("/:orderId", async (req, res) => {
  const order = await getOrder(req.user!.id, String(req.params.orderId));
  res.json({ order });
});

orderRouter.post("/:orderId/cancel", async (req, res) => {
  const body = cancelOrderSchema.parse(req.body ?? {});
  const order = await cancelOrder(
    req.user!.id,
    String(req.params.orderId),
    body.reason
  );
  res.json({ order });
});

orderRouter.get("/:orderId/events", async (req, res) => {
  const orderId = String(req.params.orderId);
  // Enforce user ownership before opening SSE stream
  const order = await getOrder(req.user!.id, orderId);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const sendEvent = (payload: OrderEventPayload) => {
    res.write(`event: status\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  sendEvent({
    orderId: order.order_id,
    status: order.status,
    timestamp: new Date().toISOString(),
  });

  if (order.status === "DELIVERED" || order.status === "CANCELLED") {
    res.end();
    return;
  }

  const eventName = `order:${orderId}`;
  const listener = (payload: OrderEventPayload) => {
    sendEvent(payload);
    if (payload.status === "DELIVERED" || payload.status === "CANCELLED") {
      res.end();
    }
  };

  orderSimulator.events.on(eventName, listener);
  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 15000);
  keepAlive.unref();

  req.on("close", () => {
    clearInterval(keepAlive);
    orderSimulator.events.off(eventName, listener);
  });
});
