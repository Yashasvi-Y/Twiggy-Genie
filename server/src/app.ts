import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env.js";
import { commerceRouter } from "./modules/commerce/routes/index.js";
import { mcpRouter } from "./modules/mcp/mcpRouter.js";
import { createGenieRouter, type GenieRouterOptions } from "./modules/genie/routes/index.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";

export function createApp(options: { genie?: GenieRouterOptions } = {}) {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
      credentials: true,
    })
  );
  app.use(express.json({ limit: "1mb" }));

  // Logically separated modules:
  // 1. Commerce REST API
  app.use("/api", commerceRouter);
  // 2. Genie AI Orchestrator API
  app.use("/api/genie", createGenieRouter(options.genie));
  // 3. Official MCP Server (Streamable HTTP + Bearer auth)
  app.use("/mcp", mcpRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
