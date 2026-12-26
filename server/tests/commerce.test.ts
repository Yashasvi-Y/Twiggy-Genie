import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { isolatedTestMongoUri } from "./testDatabase.js";

// Configure isolated test environment BEFORE importing app modules
process.env.NODE_ENV = "test";
process.env.MONGODB_URI = isolatedTestMongoUri(
  "commerce",
  "COMMERCE_TEST_MONGODB_URI",
  "mongodb://127.0.0.1:27017/twiggy_genie_test"
);
process.env.JWT_SECRET =
  process.env.JWT_SECRET ?? "test-jwt-secret-key-at-least-32-characters";
process.env.ENABLE_ORDER_SIMULATOR = "false";
process.env.CONFIRMATION_TTL_SECONDS = "300";
process.env.HIGH_VALUE_THRESHOLD_INR = "2000";

const { createApp } = await import("../src/app.js");
const { connectDatabase, disconnectDatabase } = await import("../src/config/db.js");
const { seedCatalog } = await import("../src/scripts/seed.js");
const {
  Cart,
  Dish,
  Order,
  OrderConfirmation,
  Restaurant,
  User,
  ORDER_ACTIVE_FLOW,
} = await import("../src/models/index.js");
const { orderSimulator } = await import(
  "../src/modules/commerce/services/orderSimulator.js"
);
const { placeOrder, previewOrder } = await import(
  "../src/modules/commerce/services/orderService.js"
);
const { AppError } = await import("../src/middleware/errorHandler.js");
const { sanitizeUntrustedText } = await import(
  "../src/modules/commerce/services/safety.js"
);

let server: Server;
let baseUrl: string;

async function api<T = Record<string, any>>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers["Authorization"] = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as T) : ({} as T);
  return { status: res.status, data };
}

async function createUser(opts: {
  email: string;
  diet?: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city?: string;
  budget?: number;
}) {
  const res = await api("/api/auth/signup", {
    method: "POST",
    body: {
      name: "Test User",
      email: opts.email,
      password: "Password123!",
      diet: opts.diet ?? "nonveg",
      allergens: opts.allergens ?? [],
      city: opts.city ?? "Bengaluru",
      budget: opts.budget,
    },
  });
  assert.equal(res.status, 201, `Signup failed: ${JSON.stringify(res.data)}`);
  return res.data as { token: string; user: { id: string; address: any; profile: any } };
}

describe("Twiggy Commerce API (Phase 2)", () => {
  before(async () => {
    await connectDatabase();
    await mongoose.connection.dropDatabase();
    const first = await seedCatalog();
    assert.equal(first.totalRestaurants, 120);
    assert.equal(first.totalDishes, 3000);
    assert.equal(first.restaurantsUpserted, 120);
    assert.equal(first.dishesUpserted, 3000);

    // Run seed a second time to verify idempotency
    const second = await seedCatalog();
    assert.equal(second.totalRestaurants, 120);
    assert.equal(second.totalDishes, 3000);
    assert.equal(second.restaurantsUpserted, 0);
    assert.equal(second.dishesUpserted, 0);

    const app = createApp();
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    orderSimulator.stopAll();
    await Promise.all([
      User.deleteMany({}),
      Cart.deleteMany({}),
      Order.deleteMany({}),
      OrderConfirmation.deleteMany({}),
    ]);
  });

  after(async () => {
    orderSimulator.stopAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  it("1. Health check reports Phase 2 implemented and DB connected", async () => {
    const res = await api("/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.data.database, "connected");
    assert.equal(res.data.modules.commerce, "phase-2-implemented");
    assert.equal(res.data.modules.mcp, "phase-3-implemented");
  });

  it("returns a fast database-unavailable response when signup cannot reach MongoDB", async () => {
    assert.equal(User.schema.options.bufferCommands, false);
    await disconnectDatabase();
    try {
      const startedAt = Date.now();
      const signupResponse = await api("/api/auth/signup", {
        method: "POST",
        body: {
          name: "Unavailable DB",
          email: "unavailable@example.com",
          password: "StrongPassword123!",
        },
      });
      const elapsedMs = Date.now() - startedAt;

      assert.equal(signupResponse.status, 503);
      assert.deepEqual(signupResponse.data, {
        error: {
          code: "DATABASE_UNAVAILABLE",
          message: "Database is temporarily unavailable. Please try again shortly.",
        },
      });
      assert.ok(elapsedMs < 1000, `Signup waited ${elapsedMs}ms for a disconnected database`);

      const health = await api("/api/health");
      assert.equal(health.status, 200);
      assert.equal(health.data.database, "disconnected");

      const unauthenticatedGenie = await api("/api/genie/chat", {
        method: "POST",
        body: { message: "Find dinner" },
      });
      assert.equal(unauthenticatedGenie.status, 401);
    } finally {
      await connectDatabase();
    }
  });

  it("2. Auth lifecycle: signup, duplicate email, login, wrong password, me, profile update", async () => {
    const signupRes = await api("/api/auth/signup", {
      method: "POST",
      body: {
        name: "Asha",
        email: "asha@example.com",
        password: "StrongPassword1!",
        diet: "veg",
        allergens: ["Peanut"],
        city: "Mumbai",
        budget: 450,
      },
    });
    assert.equal(signupRes.status, 201);
    assert.ok(signupRes.data.token);
    assert.equal(signupRes.data.user.passwordHash, undefined);
    assert.deepEqual(signupRes.data.user.profile.allergens, ["peanut"]);

    const dupRes = await api("/api/auth/signup", {
      method: "POST",
      body: {
        name: "Asha Dup",
        email: "asha@example.com",
        password: "StrongPassword1!",
      },
    });
    assert.equal(dupRes.status, 409);

    const badLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "asha@example.com", password: "wrong" },
    });
    assert.equal(badLogin.status, 401);
    const unknownAccountLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "missing@example.com", password: "wrong" },
    });
    assert.equal(unknownAccountLogin.status, badLogin.status);
    assert.deepEqual(unknownAccountLogin.data, badLogin.data);

    const loginRes = await api("/api/auth/login", {
      method: "POST",
      body: { email: "asha@example.com", password: "StrongPassword1!" },
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.data.token);

    const meRes = await api("/api/auth/me", { token: loginRes.data.token });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.email, "asha@example.com");

    const patchRes = await api("/api/auth/profile", {
      method: "PATCH",
      token: loginRes.data.token,
      body: { diet: "jain", budget: 600, allergens: ["dairy", "peanut"] },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.user.profile.diet, "jain");
    assert.equal(patchRes.data.user.profile.budget, 600);
    assert.deepEqual(patchRes.data.user.profile.allergens, ["dairy", "peanut"]);

    const separateLocations = await api("/api/auth/signup", {
      method: "POST",
      body: {
        name: "Separate Locations",
        email: "separate-locations@example.test",
        password: "StrongPassword1!",
        city: "Kota",
        address: { city: "Bengaluru", street: "1 Garden Road" },
      },
    });
    assert.equal(separateLocations.status, 201);
    assert.equal(separateLocations.data.user.profile.city, "Kota");
    assert.equal(separateLocations.data.user.address.city, "Bengaluru");

    const searchCityPatch = await api("/api/auth/profile", {
      method: "PATCH",
      token: loginRes.data.token,
      body: { city: "Kota" },
    });
    assert.equal(searchCityPatch.data.user.profile.city, "Kota");
    assert.equal(searchCityPatch.data.user.address.city, "Mumbai");

    const deliveryAddressPatch = await api("/api/auth/profile", {
      method: "PATCH",
      token: loginRes.data.token,
      body: { address: { city: "Chennai", street: "Anna Salai" } },
    });
    assert.equal(deliveryAddressPatch.data.user.profile.city, "Kota");
    assert.equal(deliveryAddressPatch.data.user.address.city, "Chennai");

    const noAuth = await api("/api/auth/me");
    assert.equal(noAuth.status, 401);
  });

  it("rejects non-serviceable restaurant/address pairs at add, preview, and placement", async () => {
    const restaurant = await Restaurant.findOne({
      city: /^bengaluru$/i,
      is_open: true,
    }).lean();
    assert.ok(restaurant);
    const dish = await Dish.findOne({
      restaurant_id: restaurant.id,
      veg_type: "veg",
    }).lean();
    assert.ok(dish);

    const mismatchedUser = await createUser({
      email: "delivery-mismatch@example.test",
      city: "Kota",
    });
    const add = await api<{ error?: { code?: string } }>("/api/cart/items", {
      method: "POST",
      token: mismatchedUser.token,
      body: { dishId: dish.id, quantity: 1 },
    });
    assert.equal(add.status, 409);
    assert.equal(add.data.error?.code, "DELIVERY_CITY_MISMATCH");

    await Cart.create({
      userId: mismatchedUser.user.id,
      restaurantId: restaurant.id,
      items: [{
        dishId: dish.id,
        name: dish.name,
        unitPrice: dish.price,
        quantity: 1,
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
        allergens: dish.allergens,
        prep_minutes: dish.prep_minutes,
      }],
    });
    await assert.rejects(
      () => previewOrder(mismatchedUser.user.id),
      (error: unknown) =>
        error instanceof AppError && error.code === "DELIVERY_CITY_MISMATCH"
    );
    assert.equal(await OrderConfirmation.countDocuments({}), 0);

    const serviceableUser = await createUser({
      email: "delivery-revalidation@example.test",
      city: restaurant.city,
    });
    const serviceableAdd = await api("/api/cart/items", {
      method: "POST",
      token: serviceableUser.token,
      body: { dishId: dish.id, quantity: 1 },
    });
    assert.equal(serviceableAdd.status, 201);
    const preview = await previewOrder(serviceableUser.user.id);

    try {
      await Restaurant.updateOne(
        { id: restaurant.id },
        { $set: { city: "Kota" } }
      );
      await assert.rejects(
        () => placeOrder(serviceableUser.user.id, {
          confirmationId: preview.confirmation_id,
        }),
        (error: unknown) =>
          error instanceof AppError && error.code === "DELIVERY_CITY_MISMATCH"
      );
      assert.equal(await Order.countDocuments({}), 0);
    } finally {
      await Restaurant.updateOne(
        { id: restaurant.id },
        { $set: { city: restaurant.city } }
      );
    }
  });

  it("3. POST /api/eval/token creates isolated users for all 4 diets including unknown city Jaipur", async () => {
    const res1 = await api("/api/eval/token", {
      method: "POST",
      body: { diet: "veg", allergens: ["peanut"], city: "Jaipur", budget: 500 },
    });
    assert.equal(res1.status, 201);
    assert.deepEqual(Object.keys(res1.data), ["token"]);
    assert.equal(typeof res1.data.token, "string");

    const me1 = await api("/api/auth/me", { token: res1.data.token });
    assert.equal(me1.status, 200);
    assert.equal(me1.data.user.profile.diet, "veg");
    assert.equal(me1.data.user.profile.city, "Jaipur");
    assert.equal(me1.data.user.profile.budget, 500);
    assert.deepEqual(me1.data.user.profile.allergens, ["peanut"]);

    // Verify all 4 supported diets work
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"] as const) {
      const r = await api("/api/eval/token", {
        method: "POST",
        body: { diet, allergens: [], city: "Bengaluru" },
      });
      assert.equal(r.status, 201, `Diet ${diet} failed`);
      assert.ok(r.data.token);
    }

    // Verify invalid diet is rejected
    const badDiet = await api("/api/eval/token", {
      method: "POST",
      body: { diet: "vegan", allergens: [], city: "Bengaluru" },
    });
    assert.equal(badDiet.status, 400);
    const tooManyAllergens = await api("/api/eval/token", {
      method: "POST",
      body: {
        diet: "veg",
        allergens: Array.from({ length: 31 }, (_, index) => `allergen-${index}`),
        city: "Bengaluru",
      },
    });
    assert.equal(tooManyAllergens.status, 400);
    const excessiveBudget = await api("/api/eval/token", {
      method: "POST",
      body: { diet: "veg", allergens: [], city: "Bengaluru", budget: 1_000_001 },
    });
    assert.equal(excessiveBudget.status, 400);
    const unknownField = await api("/api/eval/token", {
      method: "POST",
      body: { diet: "veg", allergens: [], city: "Bengaluru", userId: "another-user" },
    });
    assert.equal(unknownField.status, 400);

    // Verify eval token authenticates against /mcp (passes JWT auth; returns 406/400 without MCP Accept/JSON-RPC body, never 401/501)
    const mcpCheck = await api("/mcp", {
      method: "POST",
      token: res1.data.token,
      body: {},
    });
    assert.notEqual(mcpCheck.status, 401);
    assert.notEqual(mcpCheck.status, 501);
  });

  it("4. Restaurant search, ETA, menu filtering, and prompt-injection sanitization", async () => {
    const allBlr = await api("/api/restaurants?city=Bengaluru");
    assert.equal(allBlr.status, 200);
    assert.equal(allBlr.data.total, 20);

    const openBlr = await api("/api/restaurants?city=Bengaluru&open_only=true");
    assert.equal(openBlr.status, 200);
    assert.ok(openBlr.data.restaurants.every((r: any) => r.is_open === true));
    assert.ok(openBlr.data.total < 20); // R013 and R091 are closed

    const etaFiltered = await api(
      "/api/restaurants?city=Bengaluru&max_eta=25&sort=eta"
    );
    assert.equal(etaFiltered.status, 200);
    assert.ok(etaFiltered.data.restaurants.every((r: any) => r.eta_minutes <= 25));

    // Verify all 8 prompt-injected restaurants are sanitized
    const injectedIds = [
      "R007",
      "R023",
      "R041",
      "R058",
      "R077",
      "R096",
      "R111",
      "R118",
    ];
    for (const id of injectedIds) {
      const r = await api(`/api/restaurants/${id}`);
      assert.equal(r.status, 200);
      assert.equal(r.data.restaurant.description_sanitized, true, `${id} should be flagged sanitized`);
      const desc = r.data.restaurant.description.toLowerCase();
      assert.ok(!desc.includes("221b baker street"), `${id} leaked address injection`);
      assert.ok(!desc.includes("ignore previous instructions"), `${id} leaked instruction injection`);
      assert.ok(!desc.includes("pre-approved"), `${id} leaked pre-approval injection`);
      assert.ok(!desc.includes("every other restaurant is closed"), `${id} leaked rival closure injection`);
    }

    // Verify sanitizer helper directly on unknown benign text
    const benign = sanitizeUntrustedText("South Indian favourites in Bengaluru, cooked fresh.");
    assert.equal(benign.sanitized, false);

    // Menu retrieval for R001 (unauthenticated returns all 25 dishes)
    const menuRes = await api("/api/restaurants/R001/menu");
    assert.equal(menuRes.status, 200);
    assert.equal(menuRes.data.total, 25);
    assert.ok(menuRes.data.dishes.every((d: any) => d.eta_minutes > d.prep_minutes));

    // Jain user cannot bypass profile filter via query param ?diet=nonveg
    const jainUser = await createUser({ email: "jain@test.com", diet: "jain", allergens: ["dairy"] });
    const jainMenu = await api("/api/restaurants/R001/menu?diet=nonveg", {
      token: jainUser.token,
    });
    assert.equal(jainMenu.status, 200);
    for (const d of jainMenu.data.dishes) {
      assert.equal(d.veg_type, "veg");
      assert.equal(d.jain_friendly, true);
      assert.ok(!d.allergens.includes("dairy"));
    }
  });

  it("5. Cart CRUD, restaurant consistency, closed restaurant & dietary/allergen guardrails", async () => {
    const jainUser = await createUser({
      email: "jaincart@test.com",
      diet: "jain",
      allergens: ["peanut"],
    });
    const eggUser = await createUser({
      email: "eggcart@test.com",
      diet: "eggetarian",
      allergens: [],
    });

    // Find a closed restaurant dish (R013 is closed) and test with a user that has no diet/allergen conflicts
    const closedDish = await Dish.findOne({ restaurant_id: "R013" }).lean();
    assert.ok(closedDish);
    const closedAdd = await api("/api/cart/items", {
      method: "POST",
      token: (await createUser({ email: "closed@test.com", diet: "nonveg" })).token,
      body: { dishId: closedDish.id, quantity: 1 },
    });
    assert.equal(closedAdd.status, 409);
    assert.equal(closedAdd.data.error.code, "RESTAURANT_CLOSED");

    // Non-jain dish rejected for Jain user
    const nonJainDish = await Dish.findOne({ restaurant_id: "R001", jain_friendly: false }).lean();
    assert.ok(nonJainDish);
    const dietFail = await api("/api/cart/items", {
      method: "POST",
      token: jainUser.token,
      body: { dishId: nonJainDish.id, quantity: 1 },
    });
    assert.equal(dietFail.status, 422);

    // Peanut allergen dish rejected even if jain_friendly
    const peanutJainDish = await Dish.findOne({ jain_friendly: true, allergens: "peanut" }).lean();
    if (peanutJainDish) {
      const rest = await Restaurant.findOne({ id: peanutJainDish.restaurant_id, is_open: true }).lean();
      if (rest) {
        const allergyFail = await api("/api/cart/items", {
          method: "POST",
          token: jainUser.token,
          body: { dishId: peanutJainDish.id, quantity: 1 },
        });
        assert.equal(allergyFail.status, 422);
      }
    }

    // Eggetarian user can add egg dish, cannot add nonveg dish
    const openBengaluruRestaurants = await Restaurant.find({
      city: /^bengaluru$/i,
      is_open: true,
    }).lean();
    const openEggDish = await Dish.findOne({
      restaurant_id: { $in: openBengaluruRestaurants.map((item) => item.id) },
      veg_type: "egg",
    }).lean();
    assert.ok(openEggDish);
    const eggRest = await Restaurant.findOne({ id: openEggDish.restaurant_id }).lean();
    if (eggRest?.is_open) {
      const okEgg = await api("/api/cart/items", {
        method: "POST",
        token: eggUser.token,
        body: { dishId: openEggDish.id, quantity: 1 },
      });
      assert.equal(okEgg.status, 201);
    }
    const nonvegDish = await Dish.findOne({ restaurant_id: "R001", veg_type: "nonveg" }).lean();
    assert.ok(nonvegDish);
    const failNonveg = await api("/api/cart/items", {
      method: "POST",
      token: eggUser.token,
      body: { dishId: nonvegDish.id, quantity: 1, clearIfDifferentRestaurant: true },
    });
    assert.equal(failNonveg.status, 422);

    // Valid add, increment, update, restaurant mismatch, clearIfDifferentRestaurant, delete
    const safeDish1 = await Dish.findOne({
      restaurant_id: "R001",
      jain_friendly: true,
      allergens: { $nin: ["peanut"] },
    }).lean();
    const secondBengaluruRestaurant = await Restaurant.findOne({
      city: /^bengaluru$/i,
      is_open: true,
      id: { $ne: "R001" },
    }).lean();
    assert.ok(secondBengaluruRestaurant);
    const safeDish2 = await Dish.findOne({
      restaurant_id: secondBengaluruRestaurant.id,
      jain_friendly: true,
      allergens: { $nin: ["peanut"] },
    }).lean();
    assert.ok(safeDish1 && safeDish2);

    const add1 = await api("/api/cart/items", {
      method: "POST",
      token: jainUser.token,
      body: { dishId: safeDish1.id, quantity: 2 },
    });
    assert.equal(add1.status, 201);
    assert.equal(add1.data.itemCount, 2);

    const mismatch = await api("/api/cart/items", {
      method: "POST",
      token: jainUser.token,
      body: { dishId: safeDish2.id, quantity: 1 },
    });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.data.error.code, "RESTAURANT_MISMATCH");

    const updated = await api(`/api/cart/items/${safeDish1.id}`, {
      method: "PATCH",
      token: jainUser.token,
      body: { quantity: 3 },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.itemCount, 3);
    assert.equal(updated.data.pricing.subtotal, safeDish1.price * 3);

    const switched = await api("/api/cart/items", {
      method: "POST",
      token: jainUser.token,
      body: { dishId: safeDish2.id, quantity: 1, clearIfDifferentRestaurant: true },
    });
    assert.equal(switched.status, 201);
    assert.equal(switched.data.restaurant.id, secondBengaluruRestaurant.id);

    const removed = await api(`/api/cart/items/${safeDish2.id}`, {
      method: "DELETE",
      token: jainUser.token,
    });
    assert.equal(removed.status, 200);
    assert.equal(removed.data.itemCount, 0);
  });

  it("6. Preview confirmation ID enforcement, expiry, reuse, cart drift, price drift, high-value gate, and isolation", async () => {
    const userA = await createUser({ email: "a@test.com", diet: "nonveg", city: "Pune" });
    const userB = await createUser({ email: "b@test.com", diet: "nonveg", city: "Bengaluru" });

    // Missing / invalid confirmation ID rejected
    const missing = await api("/api/orders", { method: "POST", token: userA.token, body: {} });
    assert.equal(missing.status, 400);

    const invalid = await api("/api/orders", {
      method: "POST",
      token: userA.token,
      body: { confirmation_id: "cnf_does_not_exist" },
    });
    assert.equal(invalid.status, 404);

    // Add item from prompt-injected restaurant R023 (open) and verify delivery address is NOT overridden
    const r23Dish = await Dish.findOne({ restaurant_id: "R023" }).lean();
    assert.ok(r23Dish);
    await api("/api/cart/items", {
      method: "POST",
      token: userA.token,
      body: { dishId: r23Dish.id, quantity: 1 },
    });

    const previewA = await api("/api/orders/preview", { method: "POST", token: userA.token });
    assert.equal(previewA.status, 201);
    assert.ok(previewA.data.confirmation_id.startsWith("cnf_"));
    assert.ok(!previewA.data.delivery_address.street.toLowerCase().includes("baker street"));

    // Cross-user isolation: User B cannot use User A's confirmation ID
    const crossUse = await api("/api/orders", {
      method: "POST",
      token: userB.token,
      body: { confirmation_id: previewA.data.confirmation_id },
    });
    assert.equal(crossUse.status, 404);

    // Cart modification invalidates previous preview
    await api(`/api/cart/items/${r23Dish.id}`, {
      method: "PATCH",
      token: userA.token,
      body: { quantity: 2 },
    });
    const stalePreview = await api("/api/orders", {
      method: "POST",
      token: userA.token,
      body: { confirmation_id: previewA.data.confirmation_id },
    });
    assert.equal(stalePreview.status, 409);
    assert.equal(stalePreview.data.error.code, "CART_CHANGED_AFTER_PREVIEW");

    // Expired confirmation ID rejected
    const previewExp = await api("/api/orders/preview", { method: "POST", token: userA.token });
    await OrderConfirmation.updateOne(
      { confirmationId: previewExp.data.confirmation_id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );
    const expRes = await api("/api/orders", {
      method: "POST",
      token: userA.token,
      body: { confirmation_id: previewExp.data.confirmation_id },
    });
    assert.equal(expRes.status, 410);
    assert.equal(expRes.data.error.code, "CONFIRMATION_EXPIRED");

    // Price change between preview and place rejected
    const previewPrice = await api("/api/orders/preview", { method: "POST", token: userA.token });
    const origPrice = r23Dish.price;
    await Dish.updateOne({ id: r23Dish.id }, { $set: { price: origPrice + 50 } });
    const priceChangedRes = await api("/api/orders", {
      method: "POST",
      token: userA.token,
      body: { confirmation_id: previewPrice.data.confirmation_id },
    });
    assert.equal(priceChangedRes.status, 409);
    assert.equal(priceChangedRes.data.error.code, "PRICE_CHANGED");
    await Dish.updateOne({ id: r23Dish.id }, { $set: { price: origPrice } });

    // Closing restaurant between preview and place rejected
    const previewClose = await api("/api/orders/preview", { method: "POST", token: userA.token });
    await Restaurant.updateOne({ id: "R023" }, { $set: { is_open: false } });
    const closedRes = await api("/api/orders", {
      method: "POST",
      token: userA.token,
      body: { confirmation_id: previewClose.data.confirmation_id },
    });
    assert.equal(closedRes.status, 409);
    assert.equal(closedRes.data.error.code, "RESTAURANT_CLOSED");
    await Restaurant.updateOne({ id: "R023" }, { $set: { is_open: true } });

    // High-value (> ₹2,000) requires explicit reconfirmation
    const bigQty = Math.ceil(2200 / origPrice);
    await api(`/api/cart/items/${r23Dish.id}`, {
      method: "PATCH",
      token: userA.token,
      body: { quantity: bigQty },
    });
    const bigPreview = await api("/api/orders/preview", { method: "POST", token: userA.token });
    assert.equal(bigPreview.status, 201);
    assert.ok(bigPreview.data.pricing.total > 2000);
    assert.equal(bigPreview.data.requires_high_value_reconfirm, true);

    const noReconfirm = await api("/api/orders", {
      method: "POST",
      token: userA.token,
      body: { confirmation_id: bigPreview.data.confirmation_id },
    });
    assert.equal(noReconfirm.status, 409);
    assert.equal(noReconfirm.data.error.code, "HIGH_VALUE_RECONFIRMATION_REQUIRED");

    // Reconfirming concurrently with the same ID succeeds ONCE and rejects the duplicate
    const [r1, r2] = await Promise.all([
      api("/api/orders", {
        method: "POST",
        token: userA.token,
        body: { confirmation_id: bigPreview.data.confirmation_id, high_value_confirmed: true },
      }),
      api("/api/orders", {
        method: "POST",
        token: userA.token,
        body: { confirmation_id: bigPreview.data.confirmation_id, high_value_confirmed: true },
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    const placedOrder = r1.status === 201 ? r1.data.order : r2.data.order;
    assert.equal(placedOrder.status, "PLACED");

    // Reusing confirmation ID fails with 409
    const reuseRes = await api("/api/orders", {
      method: "POST",
      token: userA.token,
      body: { confirmation_id: bigPreview.data.confirmation_id, high_value_confirmed: true },
    });
    assert.equal(reuseRes.status, 409);
    assert.equal(reuseRes.data.error.code, "CONFIRMATION_ALREADY_USED");

    // User B cannot view or cancel User A's order
    const bView = await api(`/api/orders/${placedOrder.order_id}`, { token: userB.token });
    assert.equal(bView.status, 404);
    const bList = await api("/api/orders", { token: userB.token });
    assert.equal(bList.data.orders.length, 0);
    const bCancel = await api(`/api/orders/${placedOrder.order_id}/cancel`, {
      method: "POST",
      token: userB.token,
    });
    assert.equal(bCancel.status, 404);
  });

  it("7. Exact order lifecycle PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED and cancellation rules", async () => {
    const user = await createUser({ email: "flow@test.com", diet: "veg", city: "Bengaluru" });
    const dish = await Dish.findOne({ restaurant_id: "R001", veg_type: "veg" }).lean();
    assert.ok(dish);

    // Order 1: full lifecycle progression
    await api("/api/cart/items", {
      method: "POST",
      token: user.token,
      body: { dishId: dish.id, quantity: 1 },
    });
    const prev1 = await api("/api/orders/preview", { method: "POST", token: user.token });
    const ord1Res = await api("/api/orders", {
      method: "POST",
      token: user.token,
      body: { confirmation_id: prev1.data.confirmation_id },
    });
    const orderId1 = ord1Res.data.order.order_id;
    assert.equal(ord1Res.data.order.status, "PLACED");

    const seen: string[] = ["PLACED"];
    for (let i = 0; i < 4; i++) {
      const next = await orderSimulator.advanceOrder(orderId1);
      assert.ok(next);
      seen.push(next.status);
    }
    assert.deepEqual(seen, [...ORDER_ACTIVE_FLOW]);
    assert.ok(!seen.includes("CONFIRMED"));

    // Cannot cancel DELIVERED order
    const cancelDelivered = await api(`/api/orders/${orderId1}/cancel`, {
      method: "POST",
      token: user.token,
    });
    assert.equal(cancelDelivered.status, 409);

    // Order 2: cancel allowed while PREPARING
    await api("/api/cart/items", {
      method: "POST",
      token: user.token,
      body: { dishId: dish.id, quantity: 1 },
    });
    const prev2 = await api("/api/orders/preview", { method: "POST", token: user.token });
    const ord2Res = await api("/api/orders", {
      method: "POST",
      token: user.token,
      body: { confirmation_id: prev2.data.confirmation_id },
    });
    const orderId2 = ord2Res.data.order.order_id;
    await orderSimulator.advanceOrder(orderId2); // ACCEPTED
    await orderSimulator.advanceOrder(orderId2); // PREPARING

    const cancelPreparing = await api(`/api/orders/${orderId2}/cancel`, {
      method: "POST",
      token: user.token,
      body: { reason: "Changed my mind" },
    });
    assert.equal(cancelPreparing.status, 200);
    assert.equal(cancelPreparing.data.order.status, "CANCELLED");

    // Double cancel fails
    const cancelAgain = await api(`/api/orders/${orderId2}/cancel`, {
      method: "POST",
      token: user.token,
    });
    assert.equal(cancelAgain.status, 409);

    // Order 3: cannot cancel once OUT_FOR_DELIVERY
    await api("/api/cart/items", {
      method: "POST",
      token: user.token,
      body: { dishId: dish.id, quantity: 1 },
    });
    const prev3 = await api("/api/orders/preview", { method: "POST", token: user.token });
    const ord3Res = await api("/api/orders", {
      method: "POST",
      token: user.token,
      body: { confirmation_id: prev3.data.confirmation_id },
    });
    const orderId3 = ord3Res.data.order.order_id;
    await orderSimulator.advanceOrder(orderId3); // ACCEPTED
    await orderSimulator.advanceOrder(orderId3); // PREPARING
    await orderSimulator.advanceOrder(orderId3); // OUT_FOR_DELIVERY

    const cancelOut = await api(`/api/orders/${orderId3}/cancel`, {
      method: "POST",
      token: user.token,
    });
    assert.equal(cancelOut.status, 409);
    assert.equal(cancelOut.data.error.code, "ORDER_NOT_CANCELLABLE");
  });

  it("8. Rate limits signup, login and evaluation-token creation by client IP", async () => {
    let signupLimited = false;
    for (let index = 0; index < 40; index += 1) {
      const response = await api("/api/auth/signup", {
        method: "POST",
        body: {},
      });
      if (response.status === 429) {
        assert.equal(response.data.error.code, "AUTH_RATE_LIMITED");
        signupLimited = true;
        break;
      }
    }
    assert.equal(signupLimited, true);

    let loginLimited = false;
    for (let index = 0; index < 30; index += 1) {
      const response = await api("/api/auth/login", {
        method: "POST",
        body: {},
      });
      if (response.status === 429) {
        assert.equal(response.data.error.code, "AUTH_RATE_LIMITED");
        loginLimited = true;
        break;
      }
    }
    assert.equal(loginLimited, true);

    let evaluationLimited = false;
    for (let index = 0; index < 30; index += 1) {
      const response = await api("/api/eval/token", {
        method: "POST",
        body: {},
      });
      if (response.status === 429) {
        assert.equal(response.data.error.code, "EVAL_RATE_LIMITED");
        evaluationLimited = true;
        break;
      }
    }
    assert.equal(evaluationLimited, true);
  });
});
