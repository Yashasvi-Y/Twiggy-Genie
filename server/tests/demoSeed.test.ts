import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { isolatedTestMongoUri } from "./testDatabase.js";

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = isolatedTestMongoUri(
  "demo-seed",
  "DEMO_SEED_TEST_MONGODB_URI",
  "mongodb://127.0.0.1:27017/twiggy_genie_demo_seed_test"
);
process.env.JWT_SECRET =
  process.env.JWT_SECRET ?? "test-jwt-secret-key-at-least-32-characters";

const { connectDatabase, disconnectDatabase } = await import(
  "../src/config/db.js"
);
const { User } = await import("../src/models/User.js");
const { seedDemoUser } = await import("../src/scripts/seedDemoUser.js");
const { signup } = await import(
  "../src/modules/commerce/services/authService.js"
);

describe("demo-user seeding", () => {
  before(async () => {
    await connectDatabase();
    await mongoose.connection.dropDatabase();
  });

  beforeEach(async () => {
    await User.deleteMany({});
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  it("creates one normal demo user and never overwrites it on a repeated run", async () => {
    const config = {
      name: "Twiggy Demo",
      email: "DEMO@EXAMPLE.TEST",
      password: "DemoPassword-Unique-2026",
    };
    assert.deepEqual(await seedDemoUser(config), { created: true });

    const created = await User.findOne({ email: "demo@example.test" }).select(
      "+passwordHash"
    );
    assert.ok(created);
    assert.equal(created.role, "user");
    assert.equal(created.isDemoUser, true);
    assert.equal(created.isEvalUser, false);
    assert.equal(await bcrypt.compare(config.password, created.passwordHash), true);
    const originalHash = created.passwordHash;

    assert.deepEqual(
      await seedDemoUser({ ...config, password: "DifferentDemoPassword-2026" }),
      { created: false }
    );
    const unchanged = await User.findById(created._id).select("+passwordHash");
    assert.equal(unchanged?.passwordHash, originalHash);
    assert.equal(unchanged?.role, "user");
  });

  it("refuses to modify a pre-existing non-demo account using the configured email", async () => {
    const email = "existing@example.test";
    await signup({
      name: "Existing User",
      email,
      password: "ExistingPassword-2026",
    });
    const original = await User.findOne({ email }).select("+passwordHash");
    assert.ok(original);
    const originalHash = original.passwordHash;

    await assert.rejects(
      seedDemoUser({
        name: "Twiggy Demo",
        email,
        password: "DemoPassword-Unique-2026",
      }),
      /already in use by a non-demo account/
    );

    const unchanged = await User.findOne({ email }).select("+passwordHash");
    assert.equal(unchanged?.name, "Existing User");
    assert.equal(unchanged?.role, "user");
    assert.equal(unchanged?.isDemoUser, false);
    assert.equal(unchanged?.passwordHash, originalHash);
  });
});
