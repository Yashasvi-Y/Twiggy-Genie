import { EventEmitter } from "node:events";
import { env } from "../../../config/env.js";
import { Order, ORDER_ACTIVE_FLOW, type IOrder, type OrderStatus } from "../../../models/index.js";
import { logger } from "../../../utils/logger.js";

export interface OrderEventPayload {
  orderId: string;
  status: OrderStatus;
  timestamp: string;
  note?: string;
}

class OrderSimulator {
  public readonly events = new EventEmitter();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor() {
    this.events.setMaxListeners(100);
  }

  emitStatus(orderId: string, status: OrderStatus, note?: string): void {
    const payload: OrderEventPayload = {
      orderId,
      status,
      timestamp: new Date().toISOString(),
      ...(note ? { note } : {}),
    };
    this.events.emit(`order:${orderId}`, payload);
  }

  /**
   * Computes the next status in PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
   * Returns null for terminal states (DELIVERED, CANCELLED).
   */
  getNextStatus(current: OrderStatus): OrderStatus | null {
    const idx = ORDER_ACTIVE_FLOW.indexOf(
      current as (typeof ORDER_ACTIVE_FLOW)[number]
    );
    if (idx === -1 || idx >= ORDER_ACTIVE_FLOW.length - 1) {
      return null;
    }
    return ORDER_ACTIVE_FLOW[idx + 1];
  }

  /**
   * Advances a single order one step forward along the exact lifecycle.
   * Safe against concurrent cancellation or duplicate delivery transitions.
   */
  async advanceOrder(orderId: string): Promise<IOrder | null> {
    const existing = await Order.findOne({ orderId });
    if (!existing) {
      this.cancelTimer(orderId);
      return null;
    }

    const nextStatus = this.getNextStatus(existing.status);
    if (!nextStatus) {
      this.cancelTimer(orderId);
      return existing;
    }

    const now = new Date();
    const note = `Simulated transition to ${nextStatus}`;
    const updated = await Order.findOneAndUpdate(
      { orderId, status: existing.status },
      {
        $set: { status: nextStatus },
        $push: {
          statusHistory: {
            status: nextStatus,
            timestamp: now,
            note,
          },
        },
      },
      { returnDocument: "after" }
    );

    if (updated) {
      this.emitStatus(orderId, updated.status, note);
      if (updated.status === "DELIVERED") {
        this.cancelTimer(orderId);
      } else if (env.ENABLE_ORDER_SIMULATOR) {
        this.scheduleNextTick(orderId);
      }
      return updated;
    }

    return Order.findOne({ orderId });
  }

  schedule(orderId: string): void {
    if (!env.ENABLE_ORDER_SIMULATOR) return;
    this.scheduleNextTick(orderId);
  }

  private scheduleNextTick(orderId: string): void {
    this.cancelTimer(orderId);
    const delayMs = Number(process.env.SIMULATOR_STEP_MS ?? env.SIMULATOR_STEP_MS);
    const timer = setTimeout(() => {
      this.timers.delete(orderId);
      void this.advanceOrder(orderId).catch((err: unknown) => {
        logger.error("Order simulator transition failed", {
          orderId,
          message: err instanceof Error ? err.message : String(err),
        });
      });
    }, delayMs);
    // Do not keep Node process alive solely for simulator timers (helps clean shutdown & tests)
    timer.unref();
    this.timers.set(orderId, timer);
  }

  cancelTimer(orderId: string): void {
    const existing = this.timers.get(orderId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(orderId);
    }
  }

  stopAll(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }
}

export const orderSimulator = new OrderSimulator();
