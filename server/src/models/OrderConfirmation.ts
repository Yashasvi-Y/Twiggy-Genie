import { Schema, model, type Document, type Types } from "mongoose";
import { lineItemSchema } from "./Cart.js";
import type {
  AddressSnapshot,
  LineItemSnapshot,
  PricingSummary,
} from "./types.js";

export interface IOrderConfirmation extends Document {
  confirmationId: string;
  userId: Types.ObjectId;
  restaurantId: string;
  restaurantName: string;
  items: LineItemSnapshot[];
  cartVersionHash: string;
  deliveryAddress: AddressSnapshot;
  pricing: PricingSummary;
  etaMinutes: number;
  requiresHighValueReconfirm: boolean;
  budgetConfirmed: boolean;
  used: boolean;
  usedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const pricingSchema = new Schema<PricingSummary>(
  {
    subtotal: { type: Number, required: true, min: 0 },
    deliveryFee: { type: Number, required: true, min: 0 },
    taxes: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

export const addressSnapshotSchema = new Schema<AddressSnapshot>(
  {
    label: { type: String, required: true },
    street: { type: String, required: true },
    city: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  { _id: false }
);

const orderConfirmationSchema = new Schema<IOrderConfirmation>(
  {
    confirmationId: { type: String, required: true, unique: true, trim: true },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    restaurantId: { type: String, required: true, trim: true },
    restaurantName: { type: String, required: true, trim: true },
    items: { type: [lineItemSchema], required: true },
    cartVersionHash: { type: String, required: true },
    deliveryAddress: { type: addressSnapshotSchema, required: true },
    pricing: { type: pricingSchema, required: true },
    etaMinutes: { type: Number, required: true, min: 1 },
    requiresHighValueReconfirm: { type: Boolean, default: false },
    budgetConfirmed: { type: Boolean, default: false },
    used: { type: Boolean, default: false },
    usedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  {
    collection: "order_confirmations",
    timestamps: true,
  }
);

// Automatically purge expired confirmations from MongoDB
orderConfirmationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OrderConfirmation = model<IOrderConfirmation>(
  "OrderConfirmation",
  orderConfirmationSchema
);
