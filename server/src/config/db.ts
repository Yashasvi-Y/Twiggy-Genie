import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

mongoose.plugin((schema) => schema.set("bufferCommands", false));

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

mongoose.connection.on("error", (err: Error & { code?: string | number }) => {
  logger.error("MongoDB connection error", {
    errorName: err.name,
    ...(err.code !== undefined ? { errorCode: err.code } : {}),
  });
});

mongoose.connection.on("disconnected", () => {
  logger.warn("MongoDB disconnected");
});

let connectionAttempt: Promise<void> | null = null;

export async function connectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 1) {
    return;
  }
  if (connectionAttempt) {
    return connectionAttempt;
  }
  if (mongoose.connection.readyState === 2) {
    await mongoose.connection.asPromise();
    return;
  }

  const attempt = mongoose.connect(env.MONGODB_URI).then(() => {
    logger.info("MongoDB connected", {
      db: mongoose.connection.name,
    });
  });
  connectionAttempt = attempt;
  try {
    await attempt;
  } finally {
    if (connectionAttempt === attempt) {
      connectionAttempt = null;
    }
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info("MongoDB connection closed");
  }
}
