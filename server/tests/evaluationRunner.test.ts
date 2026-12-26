import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  defaultBatchState,
  estimateCostFromUsage,
  intentIdsToRun,
  loadBatchState,
  previewWasPresentedForConfirmation,
  reportMarkdown,
  sendChatWithBackoff,
  usageFor,
  writeBatchState,
  type ChatTurn,
  type EvaluationAttempt,
  type IntentResult,
} from "../src/scripts/evaluate.js";

function result(id: number, passed: boolean): IntentResult {
  return {
    id,
    prompt: `intent ${id}`,
    evaluationUserId: `user-${id}`,
    passed,
    failures: passed ? [] : ["TOOL_ROUND_LIMIT"],
    infrastructureErrors: [],
    violations: [],
    toolCalls: 1,
    chatTurns: 1,
    latencyMs: 125,
    inputTokens: 10,
    outputTokens: 5,
    usageMissingTurns: 0,
    estimatedCostUsd: 0.0000155,
    failureCategories: passed
      ? []
      : [{ category: "model/tool-calling", reason: "TOOL_ROUND_LIMIT" }],
    response: "",
  };
}

function attempt(id: number, passed: boolean): EvaluationAttempt {
  return {
    attemptId: `attempt-${id}`,
    batch: 1,
    model: "gemini-test-model",
    databaseName: "twiggy_genie_phase6_eval",
    startedAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:00:01.000Z",
    result: result(id, passed),
  };
}

function completeTurn(
  response: string,
  additions: Partial<ChatTurn> = {}
): ChatTurn {
  return {
    events: [{ event: "assistant_complete", data: { response } }],
    response,
    latencyMs: 20,
    ...additions,
  };
}

describe("Phase 6 evaluation runner", () => {
  it("preserves completed results across interruption and resumes only unfinished or explicitly retried intents", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "twiggy-evaluation-"));
    try {
      const interrupted = defaultBatchState(1);
      interrupted.attempts.push(attempt(1, true), attempt(2, false));
      await writeBatchState(interrupted, directory);

      const resumed = await loadBatchState(1, directory);
      assert.equal(resumed.attempts.length, 2);
      assert.deepEqual(intentIdsToRun([1, 2, 3], resumed.attempts, false), [3]);
      assert.deepEqual(intentIdsToRun([1, 2, 3], resumed.attempts, true), [2, 3]);
      assert.equal((await readFile(path.join(directory, "batch-1.json"), "utf8")).includes("attempt-1"), true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("loads historical attempts without turning missing usage into zero-cost results", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "twiggy-evaluation-"));
    try {
      const historical = attempt(4, false);
      const legacyResult = {
        ...historical.result,
        inputTokens: 0,
        outputTokens: 0,
        usageMissingTurns: 1,
        estimatedCostUsd: 0,
      };
      delete (legacyResult as Partial<IntentResult>).failureCategories;
      await writeFile(
        path.join(directory, "batch-1.json"),
        JSON.stringify({
          version: 1,
          batch: 1,
          attempts: [{ ...historical, result: legacyResult }],
        }),
        "utf8"
      );

      const loaded = await loadBatchState(1, directory);
      assert.equal(loaded.attempts.length, 1);
      assert.equal(loaded.attempts[0]?.result.inputTokens, null);
      assert.equal(loaded.attempts[0]?.result.outputTokens, null);
      assert.equal(loaded.attempts[0]?.result.estimatedCostUsd, null);
      assert.equal(loaded.attempts[0]?.result.failureCategories[0]?.category, "model/tool-calling");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("retries provider quota failures with backoff and includes retry time in latency", async () => {
    let calls = 0;
    const delays: number[] = [];
    const turn = await sendChatWithBackoff("http://local", "token", "hello", undefined, {
      maxRetries: 1,
      backoffBaseMs: 100,
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
      onRetry: () => undefined,
      send: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            events: [],
            response: "",
            error: "GEMINI_QUOTA_EXCEEDED",
            errorCode: "GEMINI_QUOTA_EXCEEDED",
            latencyMs: 25,
          };
        }
        return completeTurn("Done.", { latencyMs: 30 });
      },
    });

    assert.equal(calls, 2);
    assert.deepEqual(delays, [100]);
    assert.equal(turn.response, "Done.");
    assert.equal(turn.latencyMs, 155);
  });

  it("does not synthesize confirmation from an incomplete or errored preview", () => {
    const preview = {
      confirmation_id: "cnf_1",
      restaurant: { id: "R001", name: "Pizza House" },
      items: [{ name: "Veg Pizza", quantity: 2, unitPrice: 250 }],
      delivery_address: { street: "12 MG Road", city: "Bengaluru" },
      eta_minutes: 30,
      pricing: { subtotal: 500, deliveryFee: 20, taxes: 10, total: 530 },
      warnings: ["Price may change."],
    };
    const displayed = completeTurn(
      "Pizza House: 2 Veg Pizza at ₹250 each. Deliver to 12 MG Road, Bengaluru in 30 minutes. Price may change. Total ₹530. Please confirm."
    );
    assert.equal(previewWasPresentedForConfirmation(displayed, preview, 530), true);

    const incomplete = {
      ...preview,
      delivery_address: { city: "Bengaluru" },
    };
    assert.equal(previewWasPresentedForConfirmation(displayed, incomplete, 530), false);
    assert.equal(
      previewWasPresentedForConfirmation(
        completeTurn(displayed.response, { error: "GEMINI_UNAVAILABLE" }),
        preview,
        530
      ),
      false
    );
    assert.equal(
      previewWasPresentedForConfirmation(
        completeTurn("Order preview: Veg Pizza, total ₹530. Please confirm."),
        preview,
        530
      ),
      false
    );
    assert.equal(
      previewWasPresentedForConfirmation(
        completeTurn(displayed.response.replace("₹530", "₹1,530")),
        preview,
        530
      ),
      false
    );
  });

  it("leaves token usage and cost unavailable when the provider omits usage metadata", () => {
    const turn = completeTurn("Done.");
    assert.equal(usageFor(turn), null);
    assert.equal(estimateCostFromUsage(null, null, { input: 0.3, output: 2.5 }), null);

    const metered = completeTurn("Done.", {
      events: [{
        event: "assistant_complete",
        data: {
          response: "Done.",
          usage: { inputTokens: 100, outputTokens: 20 },
        },
      }],
    });
    assert.deepEqual(usageFor(metered), { input: 100, output: 20 });
    assert.equal(
      estimateCostFromUsage(100, 20, { input: 0.3, output: 2.5 }),
      0.00008
    );
  });

  it("includes model and classified failures in the consolidated report", () => {
    const failed = attempt(7, false);
    failed.result.inputTokens = null;
    failed.result.outputTokens = null;
    failed.result.estimatedCostUsd = null;
    failed.result.usageMissingTurns = 1;
    failed.result.latencyMs = null;
    const report = reportMarkdown({
      attempts: [failed],
      generatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.match(report, /`gemini-test-model`/);
    assert.match(report, /model\/tool-calling/);
    assert.match(report, /n\/a \/ n\/a \| n\/a \|/);
    assert.match(report, /Provider-reported usage across all attempts: \*\*unavailable\*\*/);
  });
});
