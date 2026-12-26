import { Router } from "express";
import { getDbStatus } from "../../../config/db.js";
import { env } from "../../../config/env.js";
import { authRouter } from "./authRoutes.js";
import { evalRouter } from "./evalRoutes.js";
import { catalogRouter } from "./catalogRoutes.js";
import { cartRouter } from "./cartRoutes.js";
import { orderRouter } from "./orderRoutes.js";

export const commerceRouter = Router();

commerceRouter.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "twiggy-genie-api",
    environment: env.NODE_ENV,
    database: getDbStatus(),
    modules: {
      commerce: "phase-2-implemented",
      mcp: "phase-3-implemented",
      genie: "phase-4-implemented",
    },
    timestamp: new Date().toISOString(),
  });
});

commerceRouter.use("/auth", authRouter);
commerceRouter.use("/eval", evalRouter);
commerceRouter.use("/", catalogRouter);
commerceRouter.use("/cart", cartRouter);
commerceRouter.use("/orders", orderRouter);
