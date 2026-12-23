import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ZodError } from "zod";
import { AppError } from "../../../middleware/errorHandler.js";
import {
  getUserOrThrow,
  type UserCatalogContext,
} from "../../commerce/services/index.js";

export async function buildUserCatalogContext(
  userId: string
): Promise<UserCatalogContext> {
  const user = await getUserOrThrow(userId);
  return {
    profile: user.profile,
    coords: { lat: user.address.lat, lng: user.address.lng },
  };
}

export function toToolSuccess<T extends Record<string, unknown>>(
  payload: T
): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
  };
}

export function toToolError(err: unknown): CallToolResult {
  let code = "TOOL_ERROR";
  let message = "Tool execution failed";
  let statusCode = 500;
  let details: unknown;

  if (err instanceof AppError) {
    code = err.code;
    message = err.message;
    statusCode = err.statusCode;
    details = err.details;
  } else if (err instanceof ZodError) {
    code = "VALIDATION_ERROR";
    message = "Invalid tool arguments";
    statusCode = 400;
    details = err.issues.map((i) => ({
      path: i.path.join("."),
      message: i.message,
    }));
  } else if (err instanceof Error) {
    message = err.message;
  }

  const errorPayload = {
    error: {
      code,
      status: statusCode,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };

  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(errorPayload, null, 2),
      },
    ],
  };
}

export async function runTool<T extends Record<string, unknown>>(
  fn: () => Promise<T>
): Promise<CallToolResult> {
  try {
    const result = await fn();
    return toToolSuccess(result);
  } catch (err) {
    return toToolError(err);
  }
}
