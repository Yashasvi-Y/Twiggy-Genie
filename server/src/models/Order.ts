import { Schema, model, type Document, type Types } from "mongoose";
import { lineItemSchema } from "./Cart.js";
import { addressSnapshotSchema, pricingSchema } from "./OrderConfirmation.js";
import {
  ORDER_STATUSES,
  type AddressSnapshot,
  type LineItemSnapshot,
  type OrderStatus,
  type PricingSummary,
} from "./types.js";

export interface StatusHistoryEntry {
  status: OrderStatus;
  timestamp: Date;
  note?: string;
}

export interface IOrder extends Document {
  orderId: string;
  userId: Types.ObjectId;
  restaurantId: string;
  restaurantName: string;
  confirmationId: string;
  items: LineItemSnapshot[];
  deliveryAddress: AddressSnapshot;
  pricing: PricingSummary;
  etaMinutes: number;
  status: OrderStatus;
  statusHistory: StatusHistoryEntry[];
  cancelReason: string | null;
  highValueConfirmed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const statusHistorySchema = new Schema<StatusHistoryEntry>(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    timestamp: { type: Date, required: true, default: Date.now },
    note: { type: String, trim: true },
  },
  { _id: false }
);

const orderSchema = new Schema<IOrder>(
  {
    orderId: { type: String, required: true, unique: true, trim: true },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    restaurantId: { type: String, required: true, trim: true, index: true },
    restaurantName: { type: String, required: true, trim: true },
    confirmationId: { type: String, required: true, unique: true, trim: true },
    items: { type: [lineItemSchema], required: true },
    deliveryAddress: { type: addressSnapshotSchema, required: true },
    pricing: { type: pricingSchema, required: true },
    etaMinutes: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: "PLACED",
      required: true,
      index: true,
    },
    statusHistory: { type: [statusHistorySchema], default: [] },
    cancelReason: { type: String, default: null },
    highValueConfirmed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

orderSchema.index({ userId: 1, createdAt: -1 });

export const Order = model<IOrder>("Order", orderSchema);
