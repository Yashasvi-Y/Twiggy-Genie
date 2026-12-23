import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

export type DbStatus = "disconnected" | "connected" | "connecting" | "disconnecting";

const STATE_MAP: Record<number, DbStatus> = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

export function getDbStatus(): DbStatus {
  return STATE_MAP[mongoose.connection.readyState] ?? "disconnected";
}

export async function connectDatabase(): Promise<void> {
  mongoose.connection.on("error", (err) => {
    logger.error("MongoDB connection error", { message: err.message });
  });

  mongoose.connection.on("disconnected", () => {
    logger.warn("MongoDB disconnected");
  });

  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
  });

  logger.info("MongoDB connected", {
    db: mongoose.connection.name,
  });
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info("MongoDB connection closed");
  }
}
