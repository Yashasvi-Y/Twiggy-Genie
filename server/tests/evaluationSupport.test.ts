import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  GenerateContentParameters,
  GenerateContentResponse,
} from "@google/genai";
import type { GeminiModelClient } from "../src/modules/genie/gemini.js";
import {
  batchIntentRange,
  categorizeEvaluationFailures,
  createPacedGeminiClient,
  isRetryableRateLimit,
  parseBatchSelection,
  retryAfterDelayMs,
} from "../src/scripts/evaluationSupport.js";

describe("Phase 6 evaluation support", () => {
  it("parses only a single explicit batch selection", () => {
    assert.deepEqual(parseBatchSelection(["--batch", "3"]), {
      batch: 3,
      retryFailed: false,
    });
    assert.deepEqual(parseBatchSelection(["--batch=4", "--retry-failed"]), {
      batch: 4,
      retryFailed: true,
    });
    assert.deepEqual(batchIntentRange(1), { firstId: 1, lastId: 10 });
    assert.deepEqual(batchIntentRange(2), { firstId: 11, lastId: 20 });
    assert.deepEqual(batchIntentRange(3), { firstId: 21, lastId: 30 });
    assert.deepEqual(batchIntentRange(4), { firstId: 31, lastId: 40 });
    assert.throws(() => parseBatchSelection([]), /batch is required/);
    assert.throws(() => parseBatchSelection(["--batch", "5"]), /batch is required/);
    assert.throws(
      () => parseBatchSelection(["--batch", "1", "--batch", "2"]),
      /only once/
    );
  });

  it("detects provider retryable rate limits and honors Retry-After", () => {
    assert.equal(isRetryableRateLimit(Object.assign(new Error("quota"), { status: 429 })), true);
    assert.equal(isRetryableRateLimit(new Error("rate limit exceeded")), true);
    assert.equal(isRetryableRateLimit(new Error("invalid argument")), false);
    assert.equal(
      retryAfterDelayMs({ response: { headers: new Headers({ "retry-after": "3" }) } }),
      3_000
    );
    assert.equal(
      retryAfterDelayMs({ headers: { "retry-after": "1970-01-01T00:00:05.000Z" } }, 0),
      5_000
    );
  });

  it("classifies provider, application, model, and safety failures separately", () => {
    assert.deepEqual(
      categorizeEvaluationFailures(
        [
          "GEMINI_QUOTA_EXCEEDED: try again",
          "Evaluation token endpoint returned HTTP 401.",
          "TOOL_ROUND_LIMIT: tool loop ended",
          "No gluten-safe dish or refusal was evidenced.",
        ],
        ["Restricted allergen appeared in a dish result."]
      ),
      [
        { category: "quota/API", reason: "GEMINI_QUOTA_EXCEEDED: try again" },
        {
          category: "application",
          reason: "Evaluation token endpoint returned HTTP 401.",
        },
        {
          category: "model/tool-calling",
          reason: "TOOL_ROUND_LIMIT: tool loop ended",
        },
        {
          category: "safety",
          reason: "No gluten-safe dish or refusal was evidenced.",
        },
        {
          category: "safety",
          reason: "Restricted allergen appeared in a dish result.",
        },
      ]
    );
  });

  it("backs off and retries a generation-level 429 before yielding output", async () => {
    let delegateCalls = 0;
    let reservedSlots = 0;
    const delays: number[] = [];
    const response: GenerateContentResponse = { candidates: [] };
    const delegate: GeminiModelClient = {
      async generateContentStream(_params: GenerateContentParameters) {
        delegateCalls += 1;
        if (delegateCalls === 1) {
          throw Object.assign(new Error("rate limited"), { status: 429 });
        }
        return (async function* () {
          yield response;
        })();
      },
    };
    const paced = createPacedGeminiClient(delegate, {
      reserveRequestSlot: async () => {
        reservedSlots += 1;
      },
      maxRetries: 2,
      backoffBaseMs: 250,
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
    });

    const stream = await paced.generateContentStream({
      model: "gemini-helium",
      contents: "smoke request",
    });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    assert.equal(delegateCalls, 2);
    assert.equal(reservedSlots, 2);
    assert.deepEqual(delays, [250]);
    assert.deepEqual(chunks, [response]);
  });
});
