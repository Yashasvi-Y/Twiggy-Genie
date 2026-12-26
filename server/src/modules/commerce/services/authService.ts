import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { User, type IUser } from "../../../models/User.js";
import type { AddressSnapshot, Diet, UserProfile } from "../../../models/types.js";
import { AppError } from "../../../middleware/errorHandler.js";
import { signAccessToken } from "../../../middleware/auth.js";
import { buildDefaultAddress, normalizeAllergens } from "./safety.js";

const BCRYPT_ROUNDS = 10;
const DUMMY_PASSWORD_HASH = bcrypt.hash(
  "twiggy-genie-invalid-account-password",
  BCRYPT_ROUNDS
);

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: "user" | "admin";
  profile: UserProfile;
  address: AddressSnapshot;
  createdAt: Date;
  updatedAt: Date;
}

export function toPublicUser(user: IUser): PublicUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    profile: {
      diet: user.profile.diet,
      allergens: [...user.profile.allergens],
      city: user.profile.city,
      budget: user.profile.budget ?? null,
    },
    address: {
      label: user.address.label,
      street: user.address.street,
      city: user.address.city,
      lat: user.address.lat,
      lng: user.address.lng,
    },
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  isDemoUser?: boolean;
  city?: string;
  diet?: Diet;
  allergens?: string[];
  budget?: number | null;
  address?: Partial<AddressSnapshot>;
}

export async function signup(
  input: SignupInput
): Promise<{ user: PublicUser; token: string }> {
  const email = input.email.trim().toLowerCase();
  const existing = await User.exists({ email });
  if (existing) {
    throw new AppError(409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists");
  }

  const profileCity =
    input.city?.trim() || input.address?.city?.trim() || "Bengaluru";
  const deliveryCity = input.address?.city?.trim() || profileCity;
  const defaultAddr = buildDefaultAddress(deliveryCity);
  const address: AddressSnapshot = {
    label: input.address?.label?.trim() || defaultAddr.label,
    street: input.address?.street?.trim() || defaultAddr.street,
    city: deliveryCity,
    lat: input.address?.lat ?? defaultAddr.lat,
    lng: input.address?.lng ?? defaultAddr.lng,
  };

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const user = await User.create({
    name: input.name.trim(),
    email,
    passwordHash,
    role: "user",
    isEvalUser: false,
    isDemoUser: input.isDemoUser ?? false,
    profile: {
      diet: input.diet ?? "nonveg",
      allergens: normalizeAllergens(input.allergens),
      city: profileCity,
      budget: input.budget ?? null,
    },
    address,
  });

  const token = signAccessToken({
    id: user._id.toString(),
    email: user.email,
    role: user.role,
  });

  return { user: toPublicUser(user), token };
}

export interface LoginInput {
  email: string;
  password: string;
}

export async function login(
  input: LoginInput
): Promise<{ user: PublicUser; token: string }> {
  const email = input.email.trim().toLowerCase();
  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user) {
    await bcrypt.compare(input.password, await DUMMY_PASSWORD_HASH);
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  const valid = await bcrypt.compare(input.password, user.passwordHash);
  if (!valid) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  const token = signAccessToken({
    id: user._id.toString(),
    email: user.email,
    role: user.role,
  });

  return { user: toPublicUser(user), token };
}

export interface EvalTokenInput {
  diet: Diet;
  allergens?: string[];
  city: string;
  budget?: number | null;
}

/**
 * Creates a fresh isolated evaluation user and returns a signed JWT Bearer token
 * compatible with both Commerce REST endpoints and the Phase 3 MCP server.
 */
export async function createEvalUserAndToken(
  input: EvalTokenInput
): Promise<{ token: string }> {
  const suffix = crypto.randomUUID();
  const email = `eval-${suffix}@twiggy-genie.local`;
  const randomPassword = crypto.randomBytes(24).toString("base64url");
  const passwordHash = await bcrypt.hash(randomPassword, 6);
  const city = input.city.trim();

  const user = await User.create({
    name: `Eval User ${suffix.slice(0, 8)}`,
    email,
    passwordHash,
    role: "user",
    isEvalUser: true,
    profile: {
      diet: input.diet,
      allergens: normalizeAllergens(input.allergens),
      city,
      budget: input.budget ?? null,
    },
    address: buildDefaultAddress(city),
  });

  const token = signAccessToken({
    id: user._id.toString(),
    email: user.email,
    role: user.role,
  });

  return { token };
}

export async function getUserOrThrow(userId: string): Promise<IUser> {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError(404, "USER_NOT_FOUND", "User account not found");
  }
  return user;
}

export interface UpdateProfileInput {
  name?: string;
  diet?: Diet;
  allergens?: string[];
  city?: string;
  budget?: number | null;
  address?: Partial<AddressSnapshot>;
}

export async function updateUserProfile(
  userId: string,
  input: UpdateProfileInput
): Promise<PublicUser> {
  const user = await getUserOrThrow(userId);

  if (input.name !== undefined) {
    user.name = input.name.trim();
  }
  if (input.diet !== undefined) {
    user.profile.diet = input.diet;
  }
  if (input.allergens !== undefined) {
    user.profile.allergens = normalizeAllergens(input.allergens);
  }
  if (input.city !== undefined) {
    user.profile.city = input.city.trim();
  }
  if (input.budget !== undefined) {
    user.profile.budget = input.budget;
  }
  if (input.address !== undefined) {
    const targetCity = input.address.city?.trim() || user.address.city;
    const fallback = buildDefaultAddress(targetCity);
    user.address = {
      label: input.address.label?.trim() || user.address.label || fallback.label,
      street: input.address.street?.trim() || user.address.street || fallback.street,
      city: targetCity,
      lat: input.address.lat ?? (targetCity === user.address.city ? user.address.lat : fallback.lat),
      lng: input.address.lng ?? (targetCity === user.address.city ? user.address.lng : fallback.lng),
    };
  }

  await user.save();
  return toPublicUser(user);
}
