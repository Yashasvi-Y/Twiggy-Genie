import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import express from "express";
import type { Server } from "node:http";
import { errorHandler } from "../src/middleware/errorHandler.js";
import {
  cleanupExpiredRateLimitEntries,
  createRateLimiter,
  type RateLimitEntry,
} from "../src/middleware/rateLimit.js";
import { isolatedTestMongoUri } from "./testDatabase.js";

describe("in-memory rate limiter", () => {
  it("derives distinct databases when suites share a test MongoDB URI", () => {
    const previousUri = process.env.TEST_MONGODB_URI;
    process.env.TEST_MONGODB_URI = "mongodb://127.0.0.1:27017/test_suite?retryWrites=true";
    try {
      assert.equal(
        new URL(
          isolatedTestMongoUri(
            "commerce",
            "COMMERCE_TEST_MONGODB_URI",
            "mongodb://127.0.0.1:27017/default"
          )
        ).pathname,
        "/test_suite_commerce_test"
      );
      assert.equal(
        new URL(
          isolatedTestMongoUri(
            "mcp",
            "MCP_TEST_MONGODB_URI",
            "mongodb://127.0.0.1:27017/default"
          )
        ).pathname,
        "/test_suite_mcp_test"
      );
    } finally {
      if (previousUri === undefined) {
        delete process.env.TEST_MONGODB_URI;
      } else {
        process.env.TEST_MONGODB_URI = previousUri;
      }
    }
  });

  const entries = new Map<string, RateLimitEntry>([
    ["expired", { startedAt: 100, count: 1 }],
    ["active", { startedAt: 150, count: 2 }],
  ]);

  it("removes expired keys while retaining current-window keys", () => {
    assert.equal(cleanupExpiredRateLimitEntries(entries, 100, 200), 1);
    assert.equal(entries.has("expired"), false);
    assert.equal(entries.has("active"), true);
  });

  describe("request middleware", () => {
    let server: Server;
    let baseUrl: string;

    before(async () => {
      const app = express();
      app.get(
        "/",
        createRateLimiter({
          windowMs: 80,
          max: 2,
          keyGenerator: (request) => request.get("x-test-client") ?? "unknown",
        }),
        (_request, response) => response.json({ ok: true })
      );
      app.use(errorHandler);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      baseUrl = `http://127.0.0.1:${address.port}`;
    });

    after(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    });

    it("limits requests by client key and accepts requests after the window expires", async () => {
      const request = (client: string) =>
        fetch(baseUrl, { headers: { "x-test-client": client } });

      assert.equal((await request("first")).status, 200);
      assert.equal((await request("first")).status, 200);
      assert.equal((await request("first")).status, 429);
      assert.equal((await request("second")).status, 200);

      await new Promise((resolve) => setTimeout(resolve, 110));
      assert.equal((await request("first")).status, 200);
    });
  });
});
