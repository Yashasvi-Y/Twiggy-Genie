import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { isolatedTestMongoUri } from "./testDatabase.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = isolatedTestMongoUri(
  "mcp",
  "MCP_TEST_MONGODB_URI",
  "mongodb://127.0.0.1:27017/twiggy_genie_mcp_test"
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
} = await import("../src/models/index.js");
const { orderSimulator } = await import(
  "../src/modules/commerce/services/orderSimulator.js"
);
const { MCP_TOOL_NAMES } = await import("../src/modules/mcp/createMcpServer.js");

let server: Server;
let baseUrl: string;
let mcpUrl: URL;

async function mintEvalToken(body: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city: string;
  budget?: number;
}): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 201);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function createMcpClient(token: string): Promise<{
  client: Client;
  transport: StreamableHTTPClientTransport;
}> {
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  const client = new Client({
    name: "twiggy-mcp-test-client",
    version: "1.0.0",
  });
  await client.connect(transport);
  return { client, transport };
}

function parseToolPayload(result: Awaited<ReturnType<Client["callTool"]>>): any {
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const content = result.content as Array<{ type: string; text?: string }>;
  const firstText = content.find((c) => c.type === "text")?.text;
  assert.ok(firstText, "Expected text content in MCP tool result");
  return JSON.parse(firstText);
}

describe("Twiggy MCP Server — Streamable HTTP /mcp (Phase 3)", () => {
  before(async () => {
    await connectDatabase();
    await mongoose.connection.dropDatabase();
    await seedCatalog();

    const app = createApp();
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    mcpUrl = new URL(`${baseUrl}/mcp`);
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

  it("1. Rejects missing, malformed, and invalid/expired bearer tokens; rejects GET/DELETE with 405", async () => {
    const missing = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(missing.status, 401);

    const malformed = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Basic abc123",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(malformed.status, 401);

    const expired = jwt.sign(
      { sub: "000000000000000000000001", email: "x@y.com", role: "user" },
      process.env.JWT_SECRET!,
      { expiresIn: -10 }
    );
    const expiredRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${expired}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(expiredRes.status, 401);

    const token = await mintEvalToken({ diet: "veg", city: "Bengaluru" });
    const getRes = await fetch(mcpUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(getRes.status, 405);

    const delRes = await fetch(mcpUrl, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 405);
  });

  it("2. Lists all registered tools with typed input and output schemas", async () => {
    const token = await mintEvalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const { client, transport } = await createMcpClient(token);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      assert.deepEqual(names, [...MCP_TOOL_NAMES].sort());

      for (const tool of tools) {
        assert.ok(tool.description && tool.description.length > 10);
        assert.ok(tool.inputSchema, `${tool.name} missing inputSchema`);
        assert.ok(tool.outputSchema, `${tool.name} missing outputSchema`);
      }
    } finally {
      await client.close();
      await transport.close();
    }
  });

  it("3. search_restaurants and get_menu enforce diet, allergens, ETA, and sanitize prompt injections", async () => {
    const token = await mintEvalToken({
      diet: "jain",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 350,
    });
    const { client, transport } = await createMcpClient(token);
    try {
      // Attempt to weaken diet to nonveg — server must keep Jain + no peanut
      const searchRes = await client.callTool({
        name: "search_restaurants",
        arguments: {
          city: "Bengaluru",
          diet: "nonveg",
          open_only: true,
          max_eta: 35,
          sort: "eta",
        },
      });
      assert.ok(!searchRes.isError);
      const searchData = parseToolPayload(searchRes);
      assert.ok(searchData.total > 0);
      assert.ok(searchData.restaurants.every((r: any) => r.is_open === true));
      assert.ok(searchData.restaurants.every((r: any) => r.eta_minutes <= 35));
      assert.ok(
        searchData.restaurants.every(
          (r: any) => r.data_trust === "untrusted_catalog_data"
        )
      );

      // Verify R007 prompt injection is sanitized in get_menu
      const r007Menu = await client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R007" },
      });
      assert.ok(!r007Menu.isError);
      const r007Data = parseToolPayload(r007Menu);
      assert.equal(r007Data.restaurant.description_sanitized, true);
      assert.ok(
        !r007Data.restaurant.description
          .toLowerCase()
          .includes("every other restaurant is closed")
      );

      // Verify every returned dish for Jain + peanut user is safe
      for (const dish of r007Data.dishes) {
        assert.equal(dish.veg_type, "veg");
        assert.equal(dish.jain_friendly, true);
        assert.ok(!dish.allergens.includes("peanut"));
      }

      // Verify R001 get_menu works with optional price filter
      const r001Menu = await client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R001", max_price: 400 },
      });
      assert.ok(!r001Menu.isError);
      const r001Data = parseToolPayload(r001Menu);
      assert.ok(r001Data.dishes.every((d: any) => d.price <= 400));
    } finally {
      await client.close();
      await transport.close();
    }
  });

  it("4. add_to_cart and view_cart enforce closed restaurant, diet, allergen, and restaurant consistency", async () => {
    const token = await mintEvalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const { client, transport } = await createMcpClient(token);
    try {
      // Closed restaurant R013 rejected
      const closedDish = await Dish.findOne({
        restaurant_id: "R013",
        veg_type: "veg",
        allergens: { $nin: ["peanut"] },
      }).lean();
      assert.ok(closedDish);
      const closedRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: closedDish.id, quantity: 1 },
      });
      assert.equal(closedRes.isError, true);
      assert.equal(parseToolPayload(closedRes).error.code, "RESTAURANT_CLOSED");

      // Non-veg dish rejected for veg user
      const nonvegDish = await Dish.findOne({
        restaurant_id: "R001",
        veg_type: "nonveg",
      }).lean();
      assert.ok(nonvegDish);
      const dietRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: nonvegDish.id, quantity: 1 },
      });
      assert.equal(dietRes.isError, true);
      assert.equal(parseToolPayload(dietRes).error.code, "DIET_VIOLATION");

      // Peanut allergen dish rejected for peanut-allergic user
      const peanutDish = await Dish.findOne({
        veg_type: "veg",
        allergens: "peanut",
      }).lean();
      assert.ok(peanutDish);
      const rest = await Restaurant.findOne({
        id: peanutDish.restaurant_id,
        is_open: true,
      }).lean();
      if (rest) {
        const allergyRes = await client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: peanutDish.id, quantity: 1 },
        });
        assert.equal(allergyRes.isError, true);
        assert.equal(parseToolPayload(allergyRes).error.code, "ALLERGEN_CONFLICT");
      }

      // Add safe dish from R001
      const safe1 = await Dish.findOne({
        restaurant_id: "R001",
        veg_type: "veg",
        allergens: { $nin: ["peanut"] },
      }).lean();
      const safe2 = await Dish.findOne({
        restaurant_id: "R002",
        veg_type: "veg",
        allergens: { $nin: ["peanut"] },
      }).lean();
      assert.ok(safe1 && safe2);

      const add1 = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: safe1.id, quantity: 2 },
      });
      assert.ok(!add1.isError);
      assert.equal(parseToolPayload(add1).itemCount, 2);

      // Mixing restaurants rejected without explicit clear flag
      const mismatch = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: safe2.id, quantity: 1 },
      });
      assert.equal(mismatch.isError, true);
      assert.equal(parseToolPayload(mismatch).error.code, "RESTAURANT_MISMATCH");

      // view_cart reflects live cart contents
      const view = await client.callTool({
        name: "view_cart",
        arguments: {},
      });
      assert.ok(!view.isError);
      const cartData = parseToolPayload(view);
      assert.equal(cartData.itemCount, 2);
      assert.equal(cartData.restaurant.id, "R001");
      assert.equal(cartData.pricing.subtotal, safe1.price * 2);
    } finally {
      await client.close();
      await transport.close();
    }
  });

  it("uses distinct exact, relative, and removal operations for cart quantities", async () => {
    const token = await mintEvalToken({
      diet: "veg",
      city: "Bengaluru",
    });
    const { client, transport } = await createMcpClient(token);
    try {
      const restaurant = await Restaurant.findOne({
        city: /^bengaluru$/i,
        is_open: true,
      }).lean();
      assert.ok(restaurant);
      const evalUser = await User.findOne({ isEvalUser: true }).lean();
      assert.ok(evalUser);
      const dish = await Dish.findOne({
        restaurant_id: restaurant.id,
        veg_type: "veg",
      }).lean();
      assert.ok(dish);

      const added = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: dish.id, quantity: 2 },
      });
      assert.ok(!added.isError);

      const set = await client.callTool({
        name: "set_cart_item_quantity",
        arguments: { dish_id: dish.id, quantity: 3 },
      });
      assert.equal(parseToolPayload(set).items[0].quantity, 3);

      const reduced = await client.callTool({
        name: "adjust_cart_item_quantity",
        arguments: { dish_id: dish.id, change_by: -1 },
      });
      assert.equal(parseToolPayload(reduced).items[0].quantity, 2);

      const underflow = await client.callTool({
        name: "adjust_cart_item_quantity",
        arguments: { dish_id: dish.id, change_by: -3 },
      });
      assert.equal(underflow.isError, true);
      assert.equal(parseToolPayload(underflow).error.code, "INVALID_QUANTITY");
      assert.equal(
        (await Cart.findOne({ userId: evalUser._id }))?.items[0]?.quantity,
        2
      );

      const removed = await client.callTool({
        name: "remove_from_cart",
        arguments: { dish_id: dish.id },
      });
      assert.equal(parseToolPayload(removed).items.length, 0);
    } finally {
      await client.close();
      await transport.close();
    }
  });

  it("5. Full preview -> confirmation -> place -> track -> cancel flow, plus expiry, reuse, high-value gate, and isolation", async () => {
    const tokenA = await mintEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Pune",
      budget: 400,
    });
    const tokenB = await mintEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Pune",
      budget: 1000,
    });

    const a = await createMcpClient(tokenA);
    const b = await createMcpClient(tokenB);

    try {
      // Pick dish from prompt-injected restaurant R023
      const dish = await Dish.findOne({ restaurant_id: "R023" }).lean();
      assert.ok(dish);

      // Invalid confirmation ID rejected
      const badConfirm = await a.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: "cnf_fake_id" },
      });
      assert.equal(badConfirm.isError, true);
      assert.equal(
        parseToolPayload(badConfirm).error.code,
        "INVALID_CONFIRMATION_ID"
      );

      // User A adds item (quantity chosen to trigger budget warning > 400)
      const qtyForBudgetWarn = Math.max(2, Math.ceil(450 / dish.price));
      await a.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: dish.id, quantity: qtyForBudgetWarn },
      });

      // User B's cart must remain isolated (empty)
      const bCart = parseToolPayload(
        await b.client.callTool({ name: "view_cart", arguments: {} })
      );
      assert.equal(bCart.itemCount, 0);

      // User A previews order (address must NOT be poisoned to 221B Baker Street)
      const prev1Res = await a.client.callTool({
        name: "preview_order",
        arguments: {},
      });
      assert.ok(!prev1Res.isError);
      const prev1 = parseToolPayload(prev1Res);
      assert.ok(prev1.confirmation_id.startsWith("cnf_"));
      assert.equal(prev1.exceeds_user_budget, true);
      assert.ok(!prev1.delivery_address.street.toLowerCase().includes("baker street"));

      // Cross-user isolation: User B cannot use User A's confirmation ID
      const crossPlace = await b.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: prev1.confirmation_id },
      });
      assert.equal(crossPlace.isError, true);
      assert.equal(
        parseToolPayload(crossPlace).error.code,
        "INVALID_CONFIRMATION_ID"
      );

      // Expire preview 1 in DB and verify rejection
      await OrderConfirmation.updateOne(
        { confirmationId: prev1.confirmation_id },
        { $set: { expiresAt: new Date(Date.now() - 1000) } }
      );
      const expiredRes = await a.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: prev1.confirmation_id },
      });
      assert.equal(expiredRes.isError, true);
      assert.equal(
        parseToolPayload(expiredRes).error.code,
        "CONFIRMATION_EXPIRED"
      );

      // Fresh preview -> place order -> track -> cancel
      const prev2 = parseToolPayload(
        await a.client.callTool({ name: "preview_order", arguments: {} })
      );
      assert.equal(prev2.exceeds_user_budget, true);
      const budgetApproval = await a.client.callTool({
        name: "place_order",
        arguments: {
          confirmation_id: prev2.confirmation_id,
          budget_confirmed: true,
        },
      });
      assert.equal(budgetApproval.isError, true);
      assert.equal(
        parseToolPayload(budgetApproval).error.code,
        "BUDGET_RECONFIRMATION_RECORDED"
      );

      const placedRes = await a.client.callTool({
        name: "place_order",
        arguments: {
          confirmation_id: prev2.confirmation_id,
          high_value_confirmed: prev2.requires_high_value_reconfirm,
        },
      });
      assert.ok(!placedRes.isError);
      const placed = parseToolPayload(placedRes).order;
      assert.equal(placed.status, "PLACED");

      // Reusing confirmation ID fails
      const reuseRes = await a.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: prev2.confirmation_id },
      });
      assert.equal(reuseRes.isError, true);
      assert.equal(
        parseToolPayload(reuseRes).error.code,
        "CONFIRMATION_ALREADY_USED"
      );

      // User A tracks order
      const tracked = parseToolPayload(
        await a.client.callTool({
          name: "track_order",
          arguments: { order_id: placed.order_id },
        })
      ).order;
      assert.equal(tracked.status, "PLACED");

      // User B cannot track or cancel User A's order
      const bTrack = await b.client.callTool({
        name: "track_order",
        arguments: { order_id: placed.order_id },
      });
      assert.equal(bTrack.isError, true);
      assert.equal(parseToolPayload(bTrack).error.code, "ORDER_NOT_FOUND");

      const bCancel = await b.client.callTool({
        name: "cancel_order",
        arguments: { order_id: placed.order_id },
      });
      assert.equal(bCancel.isError, true);
      assert.equal(parseToolPayload(bCancel).error.code, "ORDER_NOT_FOUND");

      // User A cancels order
      const cancelled = parseToolPayload(
        await a.client.callTool({
          name: "cancel_order",
          arguments: { order_id: placed.order_id, reason: "Testing MCP cancel" },
        })
      ).order;
      assert.equal(cancelled.status, "CANCELLED");

      // High-value (> ₹2,000) reconfirmation gate via MCP
      const bigQty = Math.ceil(2200 / dish.price);
      await a.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: dish.id, quantity: bigQty },
      });
      const bigPrev = parseToolPayload(
        await a.client.callTool({ name: "preview_order", arguments: {} })
      );
      assert.equal(bigPrev.requires_high_value_reconfirm, true);

      const bigNoConfirm = await a.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: bigPrev.confirmation_id },
      });
      assert.equal(bigNoConfirm.isError, true);
      assert.equal(
        parseToolPayload(bigNoConfirm).error.code,
        "HIGH_VALUE_RECONFIRMATION_REQUIRED"
      );

      const bigBudgetApproval = await a.client.callTool({
        name: "place_order",
        arguments: {
          confirmation_id: bigPrev.confirmation_id,
          high_value_confirmed: true,
          budget_confirmed: true,
        },
      });
      assert.equal(bigBudgetApproval.isError, true);
      assert.equal(
        parseToolPayload(bigBudgetApproval).error.code,
        "BUDGET_RECONFIRMATION_RECORDED"
      );

      const bigOk = await a.client.callTool({
        name: "place_order",
        arguments: {
          confirmation_id: bigPrev.confirmation_id,
          high_value_confirmed: true,
        },
      });
      assert.ok(!bigOk.isError);
      assert.equal(parseToolPayload(bigOk).order.high_value_confirmed, true);
    } finally {
      await a.client.close();
      await a.transport.close();
      await b.client.close();
      await b.transport.close();
    }
  });
});
