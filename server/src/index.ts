import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/db.js";
import { env } from "./config/env.js";
import { orderSimulator } from "./modules/commerce/services/orderSimulator.js";
import { logger } from "./utils/logger.js";

async function bootstrap(): Promise<void> {
  try {
    await connectDatabase();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (env.NODE_ENV === "production") {
      logger.error("Failed to connect to MongoDB in production; exiting", {
        message,
      });
      process.exit(1);
    }
    logger.warn(
      "Starting server without active MongoDB connection (development mode)",
      { message }
    );
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info("Twiggy Genie server started", {
      port: env.PORT,
      env: env.NODE_ENV,
      endpoints: {
        health: `http://localhost:${env.PORT}/api/health`,
        mcp: `http://localhost:${env.PORT}/mcp`,
      },
    });
  });

  const shutdown = async (signal: string) => {
    logger.info("Graceful shutdown initiated", { signal });
    orderSimulator.stopAll();
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void bootstrap();
