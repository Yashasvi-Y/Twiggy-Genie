import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError } from "../src/lib/api";
import { parseSseFrame, readSseStream, streamGenieChat, streamOrderEvents } from "../src/lib/sse";

function streamChunks(chunks: string[], close = true): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (close) controller.close();
    },
  });
}

function responseWithEvents(frames: string[]) {
  return new Response(streamChunks(frames), {
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("frontend SSE client", () => {
  it("parses standard frames and ignores comments and malformed JSON", async () => {
    assert.deepEqual(parseSseFrame(": keepalive\nevent: status\ndata: {\"status\":\"PLACED\"}"), {
      event: "status",
      data: "{\"status\":\"PLACED\"}",
    });
    assert.equal(parseSseFrame(": keepalive"), null);

    const frames: string[] = [];
    await readSseStream(streamChunks([
      "event: assistant_delta\r\ndata: {\"text\":\"hello\"}\r\n\r\n",
      "event: assistant_delta\ndata: {broken}\n\n",
    ]), (frame) => frames.push(frame.data));
    assert.deepEqual(frames, ['{"text":"hello"}', "{broken}"]);
  });

  it("sends authenticated chat input and parses the real server event shapes", async () => {
    const originalFetch = globalThis.fetch;
    let requestBody: Record<string, unknown> | undefined;
    let authorization = "";
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), "/api/genie/chat");
      authorization = new Headers(init?.headers).get("Authorization") ?? "";
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return responseWithEvents([
        'event: conversation\ndata: {"conversationId":"conversation-1"}\n\n',
        'event: assistant_delta\ndata: {"conversationId":"conversation-1","text":"Searching"}\n\n',
        'event: tool_start\ndata: {"toolCallId":"call-1","toolName":"search_restaurants"}\n\n',
        'event: tool_result\ndata: {"toolCallId":"call-1","toolName":"search_restaurants","result":{"restaurants":[]}}\n\n',
        'event: assistant_complete\ndata: {"conversationId":"conversation-1","response":"Here are a few options."}\n\n',
      ]);
    };
    const events: string[] = [];
    try {
      await streamGenieChat({
        token: "test-jwt",
        message: "Vegetarian pizza",
        conversationId: "conversation-1",
        signal: new AbortController().signal,
        onEvent: (event) => events.push(event.type),
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(authorization, "Bearer test-jwt");
    assert.deepEqual(requestBody, { message: "Vegetarian pizza", conversationId: "conversation-1" });
    assert.deepEqual(events, ["conversation", "assistant_delta", "tool_start", "tool_result", "assistant_complete"]);
  });

  it("surfaces HTTP failures and safely stops a disconnected stream", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(
      JSON.stringify({ error: { message: "Rate limited" } }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
    try {
      await assert.rejects(
        streamGenieChat({
          token: "test-jwt",
          message: "hello",
          signal: new AbortController().signal,
          onEvent: () => undefined,
        }),
        (error: unknown) => error instanceof ApiError && error.status === 429 && error.message === "Rate limited"
      );
    } finally {
      globalThis.fetch = originalFetch;
    }

    const controller = new AbortController();
    let cancelled = false;
    const openStream = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(new TextEncoder().encode("event: assistant_delta\ndata: {\"text\":\"part\"}\n\n"));
      },
      cancel() {
        cancelled = true;
      },
    });
    const reading = readSseStream(openStream, () => undefined, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await reading;
    assert.equal(cancelled, true);
  });

  it("reads authenticated order status events and stops at a terminal status", async () => {
    const originalFetch = globalThis.fetch;
    const statuses: string[] = [];
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), "/api/orders/ORD-1/events");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer order-jwt");
      return responseWithEvents([
        'event: status\ndata: {"orderId":"ORD-1","status":"PREPARING"}\n\n',
        'event: status\ndata: {"orderId":"ORD-1","status":"DELIVERED"}\n\n',
      ]);
    };
    try {
      await streamOrderEvents({
        token: "order-jwt",
        orderId: "ORD-1",
        signal: new AbortController().signal,
        onStatus: (status) => statuses.push(status),
        onError: (error) => { throw error; },
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.deepEqual(statuses, ["PREPARING", "DELIVERED"]);
  });
});
