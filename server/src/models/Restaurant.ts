import { Schema, model, type Document } from "mongoose";

export interface IRestaurant extends Document {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  location: {
    type: "Point";
    coordinates: [number, number];
  };
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  createdAt: Date;
  updatedAt: Date;
}

const restaurantSchema = new Schema<IRestaurant>(
  {
    id: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true, index: true },
    cuisine: { type: String, required: true, trim: true, index: true },
    description: { type: String, default: "" },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    location: {
      type: {
        type: String,
        enum: ["Point"],
        default: "Point",
        required: true,
      },
      coordinates: {
        type: [Number],
        required: true,
      },
    },
    rating: { type: Number, min: 0, max: 5, default: 0, index: true },
    open_hours: { type: String, default: "10:00-23:00" },
    is_open: { type: Boolean, default: true, index: true },
    price_band: { type: Number, min: 1, max: 4, default: 2, index: true },
  },
  { timestamps: true }
);

restaurantSchema.index({ location: "2dsphere" });
restaurantSchema.index({ name: "text", cuisine: "text" });

export const Restaurant = model<IRestaurant>("Restaurant", restaurantSchema);
