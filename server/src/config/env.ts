import fs from "node:fs";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "../../../.env");
const localEnvPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
}

const booleanFromEnv = z
  .enum(["true", "false"])
  .default("true")
  .transform((val) => val === "true");

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_ORIGIN: z.string().min(1).default("http://localhost:5173"),

  MONGODB_URI: z
    .string()
    .min(1)
    .default("mongodb://localhost:27017/twiggy_genie"),

  // Optional in Phase 1 bootstrap; Phase 2 auth enforces presence before signing/verifying
  JWT_SECRET: z.string().min(16).optional(),
  JWT_EXPIRES_IN: z.string().min(1).default("24h"),

  // Optional until Phase 4 Genie AI integration
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).default("gemini-2.5-flash"),

  HIGH_VALUE_THRESHOLD_INR: z.coerce.number().positive().default(2000),
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  DELIVERY_FEE_INR: z.coerce.number().min(0).default(30),
  TAX_RATE: z.coerce.number().min(0).max(1).default(0.05),
  ENABLE_ORDER_SIMULATOR: booleanFromEnv,
  SIMULATOR_STEP_MS: z.coerce.number().int().min(1000).default(15000),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment configuration:", z.treeifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
