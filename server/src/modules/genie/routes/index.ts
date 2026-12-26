import { Router, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { requireAuth } from "../../../middleware/auth.js";
import { requireDatabase } from "../../../middleware/requireDatabase.js";
import { AppError } from "../../../middleware/errorHandler.js";
import {
  Conversation,
  GenieMessage,
  type PendingOrderConfirmation,
} from "../../../models/index.js";
import { getUserOrThrow } from "../../commerce/services/authService.js";
import { createGeminiClient, type GeminiModelClient } from "../gemini.js";
import { executeGenieTurn, safeGenieError } from "../orchestrator.js";
import { logger } from "../../../utils/logger.js";
import { createRateLimiter } from "../../../middleware/rateLimit.js";

const MAX_HISTORY_MESSAGES = 40;
const chatRateLimit = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  code: "RATE_LIMITED",
  message: "Too many Genie requests. Try again shortly.",
  keyGenerator: (request) => request.user?.id ?? "unauthenticated",
});

const chatRequestSchema = z.object({
  conversationId: z.string().min(1).max(80).optional(),
  message: z.string().trim().min(1).max(4_000),
});

export interface GenieRouterOptions {
  model?: GeminiModelClient;
  requestTimeoutMs?: number;
}

function sendEvent(
  res: Response,
  event: string,
  payload: Record<string, unknown>
): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function conversationFailure(): AppError {
  return new AppError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
}

async function prepareConversation(
  userId: string,
  conversationId: string | undefined,
  message: string
) {
  if (!conversationId) {
    const user = await getUserOrThrow(userId);
    return Conversation.create({
      userId: user._id,
      title: message.slice(0, 120),
      pendingConfirmation: null,
    });
  }
  if (!mongoose.isValidObjectId(conversationId)) {
    throw conversationFailure();
  }
  const user = await getUserOrThrow(userId);
  const conversation = await Conversation.findOne({
    _id: conversationId,
    userId: user._id,
  });
  if (!conversation) {
    throw conversationFailure();
  }
  return conversation;
}

export function createGenieRouter(options: GenieRouterOptions = {}) {
  const router = Router();
  const model = options.model;
  const requestTimeoutMs = options.requestTimeoutMs ?? 60_000;

  router.get("/conversations", requireAuth, requireDatabase, async (req, res) => {
    const user = await getUserOrThrow(req.user!.id);
    const conversations = await Conversation.find({ userId: user._id })
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();
    const conversationIds = conversations.map((conversation) => conversation._id);
    const recentUserMessages = await GenieMessage.find({
      conversationId: { $in: conversationIds },
      userId: user._id,
      role: "user",
    })
      .sort({ createdAt: -1 })
      .lean();
    const previews = new Map<string, string>();
    for (const message of recentUserMessages) {
      const id = message.conversationId.toString();
      if (!previews.has(id)) {
        previews.set(id, message.content.slice(0, 120));
      }
    }
    res.json({
      conversations: conversations.map((conversation) => ({
        id: conversation._id.toString(),
        title: conversation.title,
        updatedAt: conversation.updatedAt,
        lastMessagePreview: previews.get(conversation._id.toString()) ?? "",
      })),
    });
  });

  router.get("/conversations/:conversationId", requireAuth, requireDatabase, async (req, res) => {
    const conversationId = String(req.params.conversationId);
    if (!mongoose.isValidObjectId(conversationId)) {
      throw conversationFailure();
    }
    const user = await getUserOrThrow(req.user!.id);
    const conversation = await Conversation.findOne({
      _id: conversationId,
      userId: user._id,
    });
    if (!conversation) {
      throw conversationFailure();
    }
    const messages = await GenieMessage.find({
      conversationId: conversation._id,
      userId: user._id,
    })
      .sort({ createdAt: 1 })
      .lean();
    res.json({
      conversation: {
        id: conversation.id,
        title: conversation.title,
        pendingConfirmation:
          conversation.toObject().pendingConfirmation ?? null,
        updatedAt: conversation.updatedAt,
      },
      messages: messages.map((message) => ({
        id: message._id.toString(),
        role: message.role,
        content: message.content,
        toolName: message.toolName ?? null,
        data: message.data ?? null,
        createdAt: message.createdAt,
      })),
    });
  });

  router.post("/chat", requireAuth, chatRateLimit, requireDatabase, async (req, res, next) => {
    let parsed: z.infer<typeof chatRequestSchema>;
    try {
      parsed = chatRequestSchema.parse(req.body);
    } catch (error) {
      next(error);
      return;
    }

    if (!model && !process.env.GEMINI_API_KEY) {
      next(
        new AppError(
          503,
          "GEMINI_NOT_CONFIGURED",
          "Genie is not configured. Set GEMINI_API_KEY and try again."
        )
      );
      return;
    }

    let conversation;
    try {
      conversation = await prepareConversation(
        req.user!.id,
        parsed.conversationId,
        parsed.message
      );
    } catch (error) {
      next(error);
      return;
    }

    const controller = new AbortController();
    let disconnected = false;
    const abortForDisconnect = () => {
      if (res.writableEnded || disconnected) {
        return;
      }
      disconnected = true;
      controller.abort();
    };
    const onResponseClose = () => {
      if (!res.writableEnded) {
        abortForDisconnect();
      }
    };
    const onRequestAborted = () => abortForDisconnect();
    req.once("aborted", onRequestAborted);
    res.once("close", onResponseClose);
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    timeout.unref();

    try {
      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      sendEvent(res, "conversation", { conversationId: conversation.id });

      const user = await getUserOrThrow(req.user!.id);
      if (controller.signal.aborted) {
        return;
      }
      const history = await GenieMessage.find({
        conversationId: conversation._id,
        userId: user._id,
      })
        .sort({ createdAt: -1 })
        .limit(MAX_HISTORY_MESSAGES)
        .exec();
      if (controller.signal.aborted) {
        return;
      }
      history.reverse();
      const conversationData = conversation.toObject();
      const pendingConfirmation: PendingOrderConfirmation | null =
        conversationData.pendingConfirmation ?? null;

      const execution = await executeGenieTurn({
        user: req.user!,
        message: parsed.message,
        conversationId: conversation.id,
        history,
        pendingConfirmation,
        signal: controller.signal,
        model: model ?? createGeminiClient(),
        emitDelta: (text) => {
          if (!disconnected) {
            sendEvent(res, "assistant_delta", {
              conversationId: conversation.id,
              text,
            });
          }
        },
        emitToolEvent: (event) => {
          if (!disconnected) {
            sendEvent(res, event.type, { ...event });
          }
        },
      });

      if (disconnected || controller.signal.aborted) {
        return;
      }

      const messages = [
        {
          conversationId: conversation._id,
          userId: user._id,
          role: "user" as const,
          content: parsed.message,
        },
        ...execution.toolMessages.map((tool) => ({
          conversationId: conversation._id,
          userId: user._id,
          role: "tool" as const,
          toolName: tool.toolName,
          content: tool.content,
          data: tool.data,
        })),
        {
          conversationId: conversation._id,
          userId: user._id,
          role: "assistant" as const,
          content: execution.response,
        },
      ];
      await GenieMessage.insertMany(messages);
      conversation.pendingConfirmation = execution.pendingConfirmation;
      await conversation.save();

      sendEvent(res, "assistant_complete", {
        conversationId: conversation.id,
        response: execution.response,
        ...(execution.usage ? { usage: execution.usage } : {}),
      });
      res.end();
    } catch (error) {
      const safeError = safeGenieError(error);
      if (!disconnected && !res.destroyed && !res.writableEnded) {
        logger.warn("Genie chat request failed", {
          code: safeError.code,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        sendEvent(res, "error", {
          conversationId: conversation.id,
          ...safeError,
        });
        res.end();
      }
    } finally {
      clearTimeout(timeout);
      req.off("aborted", onRequestAborted);
      res.off("close", onResponseClose);
    }
  });

  return router;
}

export const genieRouter = createGenieRouter();
