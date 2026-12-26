import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { startDatabaseReconnect } from "../src/config/databaseReconnect.js";

describe("database connection retry", () => {
  it("retries after a transient startup failure and stops after reconnecting", async () => {
    let attempts = 0;
    let failures = 0;
    let resolveConnected!: () => void;
    const connected = new Promise<void>((resolve) => {
      resolveConnected = resolve;
    });
    const stop = startDatabaseReconnect(
      async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("transient connection failure");
        }
        resolveConnected();
      },
      () => {
        failures += 1;
      },
      { initialDelayMs: 5, maxDelayMs: 10 }
    );

    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        connected,
        new Promise<never>((_resolve, reject) => {
          deadline = setTimeout(
            () => reject(new Error("Database reconnect did not complete")),
            1_000
          );
        }),
      ]);
      assert.equal(attempts, 2);
      assert.equal(failures, 1);
    } finally {
      if (deadline) {
        clearTimeout(deadline);
      }
      stop();
    }
  });
});
