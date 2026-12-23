import { Schema, model, type Document, type Types } from "mongoose";
import { VEG_TYPES, type LineItemSnapshot } from "./types.js";

export interface ICart extends Document {
  userId: Types.ObjectId;
  restaurantId: string | null;
  items: LineItemSnapshot[];
  createdAt: Date;
  updatedAt: Date;
}

export const lineItemSchema = new Schema<LineItemSnapshot>(
  {
    dishId: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    unitPrice: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1, max: 50 },
    veg_type: { type: String, enum: VEG_TYPES, required: true },
    jain_friendly: { type: Boolean, default: false },
    allergens: { type: [String], default: [] },
    prep_minutes: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const cartSchema = new Schema<ICart>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    restaurantId: { type: String, default: null, trim: true },
    items: { type: [lineItemSchema], default: [] },
  },
  { timestamps: true }
);

export const Cart = model<ICart>("Cart", cartSchema);
