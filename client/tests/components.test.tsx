import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthProvider, useAuth } from "../src/hooks/useAuth";
import { GenieApp } from "../src/components/GenieApp";
import { GenieChat, mapConversationMessages } from "../src/components/GenieChat";
import { ChatBubble, OrderPreviewCard } from "../src/components/MessageBody";
import { CartPanel } from "../src/components/CartPanel";
import { parseSseFrame } from "../src/lib/sse";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function TestAuthGate() {
  const { user, loading } = useAuth();
  return <div>{loading ? "loading" : user ? `protected:${user.name}` : "login"}</div>;
}

describe("frontend app integration", () => {
  it("keeps the protected application hidden when no stored JWT is present", async () => {
    render(<AuthProvider><TestAuthGate /></AuthProvider>);
    await waitFor(() => assert.equal(screen.getByText("login").textContent, "login"));
    assert.equal(screen.queryByText(/protected:/), null);
  });

  it("restores a user with the saved JWT and clears an invalid session", async () => {
    const originalFetch = globalThis.fetch;
    window.localStorage.setItem("twiggy-genie-token", "valid-jwt");
    globalThis.fetch = async (_input, init) => {
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer valid-jwt");
      return Response.json({ user: { id: "u1", name: "Aanya", email: "a@example.test" } });
    };
    try {
      render(<AuthProvider><TestAuthGate /></AuthProvider>);
      await waitFor(() => assert.equal(screen.getByText("protected:Aanya").textContent, "protected:Aanya"));
    } finally {
      globalThis.fetch = originalFetch;
    }

    window.localStorage.setItem("twiggy-genie-token", "expired-jwt");
    globalThis.fetch = async () => new Response(null, { status: 401 });
    try {
      cleanup();
      render(<AuthProvider><TestAuthGate /></AuthProvider>);
      await waitFor(() => assert.equal(screen.getByText("login").textContent, "login"));
      assert.equal(window.localStorage.getItem("twiggy-genie-token"), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("restores the active conversation for the authenticated user after refresh", async () => {
    const originalFetch = globalThis.fetch;
    const conversationId = "conversation-for-user-1";
    window.localStorage.setItem("twiggy-genie-token", "valid-jwt");
    window.localStorage.setItem(
      "twiggy-genie-active-conversation:user-1",
      conversationId
    );
    globalThis.fetch = async (input) => {
      const path = String(input);
      if (path.endsWith("/api/auth/me")) {
        return Response.json({
          user: {
            id: "user-1",
            name: "Aanya",
            email: "a@example.test",
            role: "user",
            profile: { diet: "veg", allergens: [], city: "Kota", budget: null },
            address: {
              label: "Home",
              street: "Talwandi",
              city: "Kota",
              lat: 25.15,
              lng: 75.85,
            },
          },
        });
      }
      if (path.endsWith("/api/cart")) {
        return Response.json({
          restaurant: null,
          items: [],
          itemCount: 0,
          pricing: { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0 },
          etaMinutes: null,
        });
      }
      if (path.endsWith("/api/genie/conversations")) {
        return Response.json({
          conversations: [{
            id: conversationId,
            title: "Earlier lunch",
            updatedAt: "2026-03-01T10:00:00.000Z",
            lastMessagePreview: "Find something for lunch",
          }],
        });
      }
      if (path.endsWith(`/api/genie/conversations/${conversationId}`)) {
        return Response.json({
          conversation: {
            id: conversationId,
            title: "Earlier lunch",
            pendingConfirmation: null,
            updatedAt: "2026-03-01T10:00:00.000Z",
          },
          messages: [
            {
              id: "stored-user-message",
              role: "user",
              content: "Find something for lunch",
              toolName: null,
              data: null,
              createdAt: "2026-03-01T10:00:00.000Z",
            },
            {
              id: "stored-assistant-message",
              role: "assistant",
              content: "Here is the recommendation from before refresh.",
              toolName: null,
              data: null,
              createdAt: "2026-03-01T10:00:01.000Z",
            },
          ],
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    };
    try {
      render(<AuthProvider><GenieApp /></AuthProvider>);
      await waitFor(() => {
        assert.ok(screen.getByText("Here is the recommendation from before refresh."));
      });
      assert.equal(
        window.localStorage.getItem("twiggy-genie-active-conversation:user-1"),
        conversationId
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("shows first-turn streaming activity and keeps the composer editable without duplicate sends", async () => {
    const originalFetch = globalThis.fetch;
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    let chatRequests = 0;
    globalThis.fetch = async (input, init) => {
      const path = String(input);
      if (path.endsWith("/api/genie/chat")) {
        chatRequests += 1;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
            controller.enqueue(encoder.encode(
              'event: conversation\ndata: {"conversationId":"new-conversation"}\n\n' +
              'event: tool_start\ndata: {"toolCallId":"search-1","toolName":"search_restaurants"}\n\n'
            ));
          },
        });
        return new Response(stream, {
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      if (path.endsWith("/api/genie/conversations/new-conversation")) {
        return Response.json({
          conversation: {
            id: "new-conversation",
            title: "Find lunch",
            pendingConfirmation: null,
            updatedAt: "2026-03-01T10:00:00.000Z",
          },
          messages: [
            {
              id: "saved-user",
              role: "user",
              content: "Find me a fresh vegetarian lunch under ₹400",
              toolName: null,
              data: null,
              createdAt: "2026-03-01T10:00:00.000Z",
            },
            {
              id: "saved-assistant",
              role: "assistant",
              content: "I found a fresh lunch.",
              toolName: null,
              data: null,
              createdAt: "2026-03-01T10:00:01.000Z",
            },
          ],
        });
      }
      if (path.endsWith("/api/genie/conversations")) {
        return Response.json({ conversations: [] });
      }
      throw new Error(`Unexpected request: ${path}`);
    };

    function ChatHarness() {
      const [activeId, setActiveId] = useState<string | null>(null);
      return (
        <GenieChat
          user={{
            id: "user-1",
            name: "Aanya",
            email: "a@example.test",
            role: "user",
            profile: { diet: "veg", allergens: [], city: "Bengaluru", budget: null },
            address: {
              label: "Home",
              street: "1 Garden Road",
              city: "Bengaluru",
              lat: 12.9,
              lng: 77.5,
            },
          }}
          token="valid-jwt"
          activeConversationId={activeId}
          onActiveConversationChange={setActiveId}
          conversations={[]}
          onConversations={() => undefined}
          onOrderPlaced={() => undefined}
        />
      );
    }

    try {
      render(<ChatHarness />);
      fireEvent.click(screen.getByRole("button", {
        name: /fresh vegetarian lunch under/i,
      }));
      await waitFor(() => assert.ok(screen.getByText("Find me a fresh vegetarian lunch under ₹400")));
      await waitFor(() =>
        assert.ok(
          screen.getByLabelText("Genie activity").textContent?.includes("search restaurants")
        )
      );
      assert.ok(screen.getByLabelText("Genie is thinking"));

      const composer = screen.getByRole("textbox", { name: "Message Genie" }) as HTMLTextAreaElement;
      assert.equal(composer.disabled, false);
      fireEvent.change(composer, { target: { value: "What about a lighter option?" } });
      assert.equal(composer.value, "What about a lighter option?");
      fireEvent.keyDown(composer, { key: "Enter", shiftKey: false });
      assert.equal(chatRequests, 1);

      streamController?.enqueue(encoder.encode(
        'event: assistant_delta\ndata: {"text":"I found a fresh lunch."}\n\n' +
        'event: assistant_complete\ndata: {"response":"I found a fresh lunch."}\n\n'
      ));
      streamController?.close();
      await waitFor(() => assert.ok(screen.getByText("I found a fresh lunch.")));
      assert.equal(composer.value, "What about a lighter option?");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("restores stored tool activities and order preview from conversation history", () => {
    const messages = mapConversationMessages([
      {
        id: "user-1",
        role: "user",
        content: "Order two vegan bowls",
        toolName: null,
        data: null,
        createdAt: "2026-03-01T10:00:00.000Z",
      },
      {
        id: "tool-1",
        role: "tool",
        content: JSON.stringify({
          confirmation_id: "confirmation-1",
          expires_at: "2027-03-01T10:00:00.000Z",
          restaurant: { name: "Green Table", city: "Bengaluru" },
          delivery_address: { label: "Home", street: "1 Garden Road", city: "Bengaluru" },
          items: [{ dishId: "D1", name: "Vegan bowl", unitPrice: 300, quantity: 2, lineTotal: 600 }],
          pricing: { subtotal: 600, deliveryFee: 25, taxes: 30, total: 655 },
          eta_minutes: 30,
          requires_high_value_reconfirm: false,
          exceeds_user_budget: false,
          warnings: [],
        }),
        toolName: "preview_order",
        data: null,
        createdAt: "2026-03-01T10:00:02.000Z",
      },
      {
        id: "assistant-1",
        role: "assistant",
        content: "Here is your preview.",
        toolName: null,
        data: null,
        createdAt: "2026-03-01T10:00:03.000Z",
      },
    ]);
    assert.equal(messages.length, 2);
    assert.equal(messages[1]?.tools?.[0]?.name, "preview_order");
    assert.equal(messages[1]?.preview?.confirmation_id, "confirmation-1");
    assert.equal(messages[1]?.preview?.pricing.total, 655);
  });

  it("shows over-budget approval and placement confirmation as separate actions", () => {
    const preview = {
      confirmation_id: "confirmation-2",
      expires_at: "2027-03-01T10:00:00.000Z",
      restaurant: { name: "Green Table", city: "Bengaluru" },
      delivery_address: { label: "Home", street: "1 Garden Road", city: "Bengaluru", lat: 0, lng: 0 },
      items: [{ dishId: "D1", name: "Vegan bowl", unitPrice: 300, quantity: 2, lineTotal: 600 }],
      pricing: { subtotal: 600, deliveryFee: 25, taxes: 30, total: 655 },
      eta_minutes: 30,
      requires_high_value_reconfirm: false,
      exceeds_user_budget: true,
      user_budget_inr: 500,
      warnings: ["Above saved budget"],
    };
    const common = {
      preview,
      busy: false,
      onApproveBudget: () => undefined,
      onConfirm: () => undefined,
    };
    const view = render(<OrderPreviewCard {...common} pending={{
      confirmationId: "confirmation-2",
      total: 655,
      expiresAt: preview.expires_at,
      requiresHighValueReconfirm: false,
      userBudget: 500,
      exceedsUserBudget: true,
      budgetConfirmed: false,
    }} />);
    assert.ok(screen.getByRole("button", { name: "Approve over-budget amount" }));
    assert.equal(screen.queryByRole("button", { name: "Confirm and place order" }), null);

    view.rerender(<OrderPreviewCard {...common} pending={{
      confirmationId: "confirmation-2",
      total: 655,
      expiresAt: preview.expires_at,
      requiresHighValueReconfirm: false,
      userBudget: 500,
      exceedsUserBudget: true,
      budgetConfirmed: true,
    }} />);
    assert.ok(screen.getByRole("button", { name: "Confirm and place order" }));
    assert.equal(screen.queryByRole("button", { name: "Approve over-budget amount" }), null);
  });

  it("does not offer confirmation for expired previews and can parse server errors", () => {
    assert.equal(parseSseFrame('event: error\ndata: {"code":"GENIE_UNAVAILABLE"}')?.event, "error");
    const preview = {
      confirmation_id: "expired",
      expires_at: "2000-01-01T00:00:00.000Z",
      restaurant: { name: "Green Table", city: "Bengaluru" },
      delivery_address: { label: "Home", street: "1 Garden Road", city: "Bengaluru", lat: 0, lng: 0 },
      items: [],
      pricing: { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0 },
      eta_minutes: 30,
      requires_high_value_reconfirm: false,
      exceeds_user_budget: false,
      user_budget_inr: null,
      warnings: [],
    };
    render(<OrderPreviewCard
      preview={preview}
      pending={{
        confirmationId: "expired",
        total: 0,
        expiresAt: preview.expires_at,
        requiresHighValueReconfirm: false,
        userBudget: null,
        exceedsUserBudget: false,
        budgetConfirmed: false,
      }}
      busy={false}
      onApproveBudget={() => undefined}
      onConfirm={() => undefined}
    />);
    assert.ok(screen.getByText(/preview has expired/i));
    assert.equal(screen.queryByRole("button", { name: "Confirm and place order" }), null);
  });

  it("renders cart quantities and delegates quantity changes to the authenticated API layer", () => {
    let updatedDish = "";
    let nextQuantity = 0;
    render(
      <CartPanel
        cart={{
          restaurant: {
            id: "R001",
            name: "Green Table",
            city: "Bengaluru",
            is_open: true,
            accepts_orders: true,
            description: "",
          },
          items: [{
            dishId: "D1",
            name: "Vegan bowl",
            unitPrice: 300,
            quantity: 1,
            veg_type: "veg",
            jain_friendly: true,
            allergens: [],
            prep_minutes: 20,
            lineTotal: 300,
            available: true,
          }],
          itemCount: 1,
          pricing: { subtotal: 300, deliveryFee: 30, taxes: 15, total: 345 },
          etaMinutes: 30,
        }}
        user={{
          id: "user-1",
          name: "Aanya",
          email: "a@example.test",
          role: "user",
          profile: { diet: "veg", allergens: [], city: "Bengaluru", budget: null },
          address: { label: "Home", street: "1 Garden Road", city: "Bengaluru", lat: 0, lng: 0 },
        }}
        busyDish={null}
        error={null}
        onQuantity={(dishId, quantity) => {
          updatedDish = dishId;
          nextQuantity = quantity;
        }}
        onRemove={() => undefined}
      />
    );
    assert.ok(screen.getByText("Vegan bowl"));
    assert.ok(screen.getByText(/₹345/));
    screen.getByRole("button", { name: "Increase Vegan bowl" }).click();
    assert.equal(updatedDish, "D1");
    assert.equal(nextQuantity, 2);
  });

  it("shows a delivery-city mismatch and availability state in the cart", () => {
    render(
      <CartPanel
        cart={{
          restaurant: {
            id: "R001",
            name: "Green Table",
            city: "Bengaluru",
            is_open: true,
            accepts_orders: true,
            description: "",
          },
          items: [{
            dishId: "D1",
            name: "Vegan bowl",
            unitPrice: 300,
            quantity: 1,
            veg_type: "veg",
            jain_friendly: true,
            allergens: [],
            prep_minutes: 20,
            lineTotal: 300,
            available: false,
          }],
          itemCount: 1,
          pricing: { subtotal: 300, deliveryFee: 30, taxes: 15, total: 345 },
          etaMinutes: null,
        }}
        user={{
          id: "user-1",
          name: "Aanya",
          email: "a@example.test",
          role: "user",
          profile: { diet: "veg", allergens: [], city: "Kota", budget: null },
          address: { label: "Home", street: "Talwandi", city: "Kota", lat: 0, lng: 0 },
        }}
        busyDish={null}
        error={null}
        onQuantity={() => undefined}
        onRemove={() => undefined}
      />
    );
    assert.ok(screen.getByRole("alert").textContent?.includes("Bengaluru"));
    assert.ok(screen.getByText("Not currently available for this cart."));
  });

  it("shows unavailable cart-tool results in chat without silently hiding them", () => {
    render(
      <ChatBubble
        message={{
          id: "assistant-1",
          role: "assistant",
          content: "Chole Bhature is unavailable, so I did not add a substitute.",
          createdAt: "2026-03-01T10:00:00.000Z",
          tools: [{
            id: "tool-1",
            name: "add_to_cart",
            status: "complete",
            result: {
              error: {
                code: "DISH_NOT_FOUND",
                status: 404,
                message: "Dish 'unknown-id' not found",
              },
            },
          }],
        }}
      />
    );
    assert.ok(screen.getByText("This dish is not listed as available. No substitute was added."));
    assert.ok(screen.getByText(/Chole Bhature is unavailable/));
  });

  it("shows the exact cart mutation and resulting items in chat", () => {
    render(
      <ChatBubble
        message={{
          id: "assistant-2",
          role: "assistant",
          content: "",
          createdAt: "2026-03-01T10:00:00.000Z",
          tools: [{
            id: "tool-2",
            name: "remove_from_cart",
            status: "complete",
            result: {
              cart_operation: {
                type: "removed",
                dishId: "D1",
                name: "Kadai Paneer",
                previousQuantity: 1,
                quantity: 0,
              },
              items: [{
                dishId: "D2",
                name: "Chole Bhature",
                quantity: 1,
                available: true,
              }],
            },
          }],
        }}
      />
    );
    assert.ok(screen.getByText(/Removed 1 × Kadai Paneer/));
    assert.ok(screen.getByText(/Cart: 1 × Chole Bhature/));
  });
});
