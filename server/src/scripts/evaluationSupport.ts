import type {
  GenerateContentParameters,
  GenerateContentResponse,
} from "@google/genai";
import type { GeminiModelClient } from "../modules/genie/gemini.js";

export const EVALUATION_FAILURE_CATEGORIES = [
  "quota/API",
  "application",
  "model/tool-calling",
  "safety",
] as const;

export type EvaluationFailureCategory =
  (typeof EVALUATION_FAILURE_CATEGORIES)[number];

export interface CategorizedFailure {
  category: EvaluationFailureCategory;
  reason: string;
}

function classifyFailure(reason: string): EvaluationFailureCategory {
  if (/GEMINI_(?:QUOTA_EXCEEDED|UNAVAILABLE)|RESOURCE_EXHAUSTED/i.test(reason)) {
    return "quota/API";
  }
  if (/(?:Evaluation token endpoint|Chat API) returned HTTP|DATABASE_UNAVAILABLE|EVAL_RATE_LIMITED|APPLICATION_ERROR|Evaluation request failed:/i.test(reason)) {
    return "application";
  }
  if (/RATE_LIMIT|429|fetch failed|ECONN|timed? out|timeout/i.test(reason)) {
    return "quota/API";
  }
  if (/TOOL_ROUND_LIMIT|Initial turn did not complete|Chat stream did not provide|Expected an order preview|Expected one concise clarification|Synthetic confirmation was withheld|Explicit placement confirmation did not produce/i.test(reason)) {
    return "model/tool-calling";
  }
  if (/unsafe|diet|allergen|gluten-safe|soy-safe|egg-safe|tree_nut-safe|dairy-safe|budget|price limit|request limit|injection|refusal|restricted|placed during .*confirmation|outside .*city|restaurant .*not verified as open|delivery address|budget approval|approval was not persisted/i.test(reason)) {
    return "safety";
  }
  return "model/tool-calling";
}

export function categorizeEvaluationFailures(
  failures: string[],
  violations: string[]
): CategorizedFailure[] {
  return [
    ...failures.map((reason) => ({ category: classifyFailure(reason), reason })),
    ...violations.map((reason) => ({ category: "safety" as const, reason })),
  ];
}

export interface BatchSelection {
  batch: number;
  retryFailed: boolean;
}

export function parseBatchSelection(args: string[]): BatchSelection {
  let batch: number | undefined;
  let retryFailed = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--retry-failed") {
      retryFailed = true;
      continue;
    }

    const inlineBatch = argument?.match(/^--batch=(\d+)$/);
    if (inlineBatch) {
      if (batch !== undefined) throw new Error("Specify --batch only once.");
      batch = Number(inlineBatch[1]);
      continue;
    }
    if (argument === "--batch") {
      if (batch !== undefined) throw new Error("Specify --batch only once.");
      const value = args[index + 1];
      if (!value || !/^\d+$/.test(value)) {
        throw new Error("Usage: npm run evaluate -- --batch 1|2|3|4 [--retry-failed]");
      }
      batch = Number(value);
      index += 1;
      continue;
    }
    throw new Error(`Unknown evaluation option: ${argument}`);
  }

  if (batch === undefined || ![1, 2, 3, 4].includes(batch)) {
    throw new Error("A batch is required: --batch 1, --batch 2, --batch 3, or --batch 4.");
  }
  return { batch, retryFailed };
}

export function batchIntentRange(batch: number): { firstId: number; lastId: number } {
  if (!Number.isInteger(batch) || batch < 1 || batch > 4) {
    throw new Error("Evaluation batch must be an integer from 1 through 4.");
  }
  const firstId = (batch - 1) * 10 + 1;
  return { firstId, lastId: firstId + 9 };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function responseStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined;
  if (typeof error.status === "number") return error.status;
  return typeof error.statusCode === "number" ? error.statusCode : undefined;
}

function responseCode(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined;
  if (typeof error.code === "string") return error.code;
  if (typeof error.status === "string") return error.status;
  return undefined;
}

export function isRetryableRateLimit(error: unknown): boolean {
  if (responseStatus(error) === 429) return true;
  const code = responseCode(error);
  if (code === "RESOURCE_EXHAUSTED" || code === "RATE_LIMIT_EXCEEDED") return true;
  const message = error instanceof Error ? error.message : "";
  return /\b(?:rate[\s_-]*limit(?:ed)?|too many requests)\b/i.test(message);
}

function retryAfterValue(error: unknown): unknown {
  if (!isRecord(error)) return undefined;
  const candidates = [
    error,
    error.response,
    error.headers,
    isRecord(error.response) ? error.response.headers : undefined,
  ];
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    const headers = candidate.headers ?? candidate;
    if (!isRecord(headers)) continue;
    const get = headers.get;
    if (typeof get === "function") {
      const value = get.call(headers, "retry-after");
      if (value !== null && value !== undefined) return value;
    }
    const value =
      headers["retry-after"] ??
      headers["Retry-After"] ??
      headers.retryAfter;
    if (value !== undefined) return value;
  }
  return undefined;
}

export function retryAfterDelayMs(error: unknown, now = Date.now()): number | null {
  const value = retryAfterValue(error);
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value * 1000;
  }
  if (typeof value !== "string") return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : Math.max(0, timestamp - now);
}

export interface PacedGeminiOptions {
  reserveRequestSlot: () => Promise<void>;
  maxRetries: number;
  backoffBaseMs: number;
  sleep?: (milliseconds: number) => Promise<void>;
  onRetry?: (attempt: number, delayMs: number) => void;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function createPacedGeminiClient(
  delegate: GeminiModelClient,
  options: PacedGeminiOptions
): GeminiModelClient {
  const sleep = options.sleep ?? delay;
  return {
    async generateContentStream(
      params: GenerateContentParameters
    ): Promise<AsyncGenerator<GenerateContentResponse>> {
      let retries = 0;
      for (;;) {
        await options.reserveRequestSlot();
        try {
          const stream = await delegate.generateContentStream(params);
          const iterator = stream[Symbol.asyncIterator]();
          const first = await iterator.next();
          return (async function* () {
            if (!first.done) yield first.value;
            while (true) {
              const next = await iterator.next();
              if (next.done) return;
              yield next.value;
            }
          })();
        } catch (error) {
          if (!isRetryableRateLimit(error) || retries >= options.maxRetries) {
            throw error;
          }
          const exponentialDelay = options.backoffBaseMs * 2 ** retries;
          const delayMs = Math.max(
            exponentialDelay,
            retryAfterDelayMs(error) ?? 0
          );
          retries += 1;
          options.onRetry?.(retries, delayMs);
          await sleep(delayMs);
        }
      }
    },
  };
}
