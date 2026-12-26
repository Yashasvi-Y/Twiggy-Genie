import { ApiError } from "./api";
import type { GenieEvent, OrderStatus } from "./types";

export interface SseFrame {
  event: string;
  data: string;
}

export function parseSseFrame(frame: string): SseFrame | null {
  let event = "message";
  const data: string[] = [];
  for (const line of frame.replace(/\r\n/g, "\n").split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const separator = line.indexOf(":");
    const field = separator === -1 ? line : line.slice(0, separator);
    const value = separator === -1 ? "" : line.slice(separator + 1).replace(/^ /, "");
    if (field === "event") event = value;
    if (field === "data") data.push(value);
  }
  return data.length ? { event, data: data.join("\n") } : null;
}

export async function readSseStream(
  stream: ReadableStream<Uint8Array>,
  onFrame: (frame: SseFrame) => void,
  signal?: AbortSignal
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const cancelOnAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancelOnAbort, { once: true });
  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const raw of frames) {
        const frame = parseSseFrame(raw);
        if (frame) onFrame(frame);
      }
    }
    buffer += decoder.decode();
    const trailing = parseSseFrame(buffer);
    if (trailing) onFrame(trailing);
  } finally {
    signal?.removeEventListener("abort", cancelOnAbort);
    if (signal?.aborted) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function parseGenieEvent(frame: SseFrame): GenieEvent | null {
  let payload: unknown;
  try {
    payload = JSON.parse(frame.data);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  switch (frame.event) {
    case "conversation":
      return typeof data.conversationId === "string"
        ? { type: "conversation", conversationId: data.conversationId }
        : null;
    case "assistant_delta":
      return typeof data.text === "string" ? { type: "assistant_delta", text: data.text } : null;
    case "tool_start":
      return typeof data.toolName === "string"
        ? { type: "tool_start", toolName: data.toolName, toolCallId: typeof data.toolCallId === "string" ? data.toolCallId : undefined }
        : null;
    case "tool_result":
      return typeof data.toolName === "string"
        ? { type: "tool_result", toolName: data.toolName, toolCallId: typeof data.toolCallId === "string" ? data.toolCallId : undefined, result: data.result }
        : null;
    case "assistant_complete":
      return typeof data.response === "string" ? { type: "assistant_complete", text: data.response } : null;
    case "error":
      return {
        type: "error",
        code: typeof data.code === "string" ? data.code : undefined,
        message: typeof data.message === "string" ? data.message : "Genie could not complete this request.",
      };
    default:
      return null;
  }
}

export async function streamGenieChat(input: {
  token: string;
  message: string;
  conversationId?: string;
  signal: AbortSignal;
  onEvent: (event: GenieEvent) => void;
}): Promise<void> {
  const base = (import.meta.env?.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
  const response = await fetch(`${base}/api/genie/chat`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.token}`,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({
      message: input.message,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    }),
    signal: input.signal,
  });
  if (!response.ok) {
    let message = `Genie request failed (${response.status})`;
    try {
      const body: unknown = await response.json();
      if (body && typeof body === "object" && "error" in body) {
        const error = (body as { error?: { message?: string } }).error;
        message = error?.message ?? message;
      }
    } catch {
      // The response may be non-JSON; retain the HTTP status message.
    }
    throw new ApiError(message, response.status);
  }
  if (!response.body) throw new Error("Genie returned an empty response stream.");
  await readSseStream(response.body, (frame) => {
    const event = parseGenieEvent(frame);
    if (event) input.onEvent(event);
  }, input.signal);
}

const ORDER_STATUSES: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
];

function isOrderStatus(value: string): value is OrderStatus {
  return ORDER_STATUSES.includes(value as OrderStatus);
}

export async function streamOrderEvents(input: {
  token: string;
  orderId: string;
  signal: AbortSignal;
  onStatus: (status: OrderStatus) => void;
  onError: (error: Error) => void;
}): Promise<void> {
  const base = (import.meta.env?.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
  while (!input.signal.aborted) {
    try {
      const response = await fetch(
        `${base}/api/orders/${encodeURIComponent(input.orderId)}/events`,
        { headers: { Authorization: `Bearer ${input.token}`, Accept: "text/event-stream" }, signal: input.signal }
      );
      if (!response.ok) throw new ApiError(`Order tracking failed (${response.status})`, response.status);
      if (!response.body) throw new Error("Order tracking returned an empty stream.");
      let terminal = false;
      await readSseStream(response.body, (frame) => {
        if (frame.event !== "status") return;
        try {
          const payload: unknown = JSON.parse(frame.data);
          if (!payload || typeof payload !== "object") return;
          const status = (payload as { status?: unknown }).status;
          if (typeof status !== "string" || !isOrderStatus(status)) return;
          input.onStatus(status);
          terminal = status === "DELIVERED" || status === "CANCELLED";
        } catch {
          input.onError(new Error("Order tracking sent an invalid status event."));
        }
      }, input.signal);
      if (terminal || input.signal.aborted) return;
    } catch (error) {
      if (input.signal.aborted) return;
      input.onError(error instanceof Error ? error : new Error("Order tracking disconnected."));
    }
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 1200);
      input.signal.addEventListener("abort", () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
    });
  }
}
