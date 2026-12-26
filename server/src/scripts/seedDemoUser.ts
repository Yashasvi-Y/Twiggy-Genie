import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { User } from "../models/User.js";
import { signup } from "../modules/commerce/services/authService.js";
import { logger } from "../utils/logger.js";

const demoUserConfigSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email(),
  password: z
    .string()
    .min(12)
    .max(72)
    .refine((password) => Buffer.byteLength(password, "utf8") <= 72),
});

export type DemoUserConfig = z.infer<typeof demoUserConfigSchema>;

export function readDemoUserConfig(
  environment: NodeJS.ProcessEnv = process.env
): DemoUserConfig {
  const parsed = demoUserConfigSchema.safeParse({
    name: environment.DEMO_USER_NAME,
    email: environment.DEMO_USER_EMAIL,
    password: environment.DEMO_USER_PASSWORD,
  });
  if (!parsed.success) {
    throw new Error(
      "Set DEMO_USER_NAME, a valid DEMO_USER_EMAIL, and a 12–72 byte DEMO_USER_PASSWORD before seeding."
    );
  }
  return { ...parsed.data, email: parsed.data.email.trim().toLowerCase() };
}

export async function seedDemoUser(config: DemoUserConfig): Promise<{
  created: boolean;
}> {
  const parsed = demoUserConfigSchema.safeParse(config);
  if (!parsed.success) {
    throw new Error("Demo-user seed configuration is invalid.");
  }
  const normalized = {
    ...parsed.data,
    email: parsed.data.email.trim().toLowerCase(),
  };
  const existing = await User.findOne({ email: normalized.email });
  if (existing) {
    if (existing.isDemoUser && existing.role === "user") {
      return { created: false };
    }
    throw new Error(
      "The configured demo email is already in use by a non-demo account; no account was changed."
    );
  }

  try {
    await signup({
      ...normalized,
      isDemoUser: true,
      city: "Bengaluru",
      diet: "veg",
    });
    return { created: true };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      const racedUser = await User.findOne({ email: normalized.email });
      if (racedUser?.isDemoUser && racedUser.role === "user") {
        return { created: false };
      }
    }
    throw error;
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  void (async () => {
    await connectDatabase();
    try {
      const result = await seedDemoUser(readDemoUserConfig());
      logger.info(
        result.created ? "Demo user created" : "Demo user already exists"
      );
    } finally {
      await disconnectDatabase();
    }
  })().catch((error: unknown) => {
    logger.error("Demo-user seed failed", {
      message: error instanceof Error ? error.message : "Unknown error",
    });
    process.exit(1);
  });
}
