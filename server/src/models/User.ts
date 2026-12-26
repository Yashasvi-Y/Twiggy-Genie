import { Schema, model, type Document, type Types } from "mongoose";
import { DIETS, type AddressSnapshot, type UserProfile } from "./types.js";

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  role: "user" | "admin";
  isEvalUser: boolean;
  isDemoUser: boolean;
  profile: UserProfile;
  address: AddressSnapshot;
  createdAt: Date;
  updatedAt: Date;
}

const addressSchema = new Schema<AddressSnapshot>(
  {
    label: { type: String, trim: true, default: "Home" },
    street: { type: String, trim: true, default: "City Center" },
    city: { type: String, trim: true, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  { _id: false }
);

const profileSchema = new Schema<UserProfile>(
  {
    diet: { type: String, enum: DIETS, default: "nonveg", required: true },
    allergens: {
      type: [String],
      default: [],
      set: (vals: unknown) =>
        Array.isArray(vals)
          ? [...new Set(vals.map((v) => String(v).trim().toLowerCase()).filter(Boolean))]
          : [],
    },
    city: { type: String, trim: true, required: true, default: "Bengaluru" },
    budget: { type: Number, min: 1, default: null },
  },
  { _id: false }
);

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ["user", "admin"], default: "user" },
    isEvalUser: { type: Boolean, default: false, index: true },
    isDemoUser: { type: Boolean, default: false, index: true },
    profile: { type: profileSchema, required: true },
    address: { type: addressSchema, required: true },
  },
  { timestamps: true }
);

export const User = model<IUser>("User", userSchema);
