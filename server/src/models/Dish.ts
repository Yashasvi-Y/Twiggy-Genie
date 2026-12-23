import { Schema, model, type Document } from "mongoose";
import { VEG_TYPES, type VegType } from "./types.js";

export interface IDish extends Document {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  createdAt: Date;
  updatedAt: Date;
}

const dishSchema = new Schema<IDish>(
  {
    id: { type: String, required: true, unique: true, trim: true },
    restaurant_id: { type: String, required: true, trim: true, index: true },
    name: { type: String, required: true, trim: true },
    veg_type: { type: String, enum: VEG_TYPES, required: true, index: true },
    jain_friendly: { type: Boolean, default: false, index: true },
    // Observed dataset spice_level ranges from 0 to 5 (README notes 1 to 5).
    spice_level: { type: Number, min: 0, max: 5, default: 0, index: true },
    allergens: {
      type: [String],
      default: [],
      index: true,
      set: (vals: unknown) =>
        Array.isArray(vals)
          ? [...new Set(vals.map((v) => String(v).trim().toLowerCase()).filter(Boolean))]
          : [],
    },
    price: { type: Number, required: true, min: 0, index: true },
    prep_minutes: { type: Number, required: true, min: 1, default: 15 },
    rating: { type: Number, min: 0, max: 5, default: 0 },
  },
  { timestamps: true }
);

dishSchema.index({ restaurant_id: 1, veg_type: 1, jain_friendly: 1 });
dishSchema.index({ name: "text" });

export const Dish = model<IDish>("Dish", dishSchema);
