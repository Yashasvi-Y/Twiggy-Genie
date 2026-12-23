import { Router } from "express";
import { requireAuth } from "../../middleware/auth.js";
import { MCP_TOOL_NAMES } from "./createMcpServer.js";

export const mcpRouter = Router();

/**
 * Streamable HTTP MCP endpoint at /mcp.
 * Protected by the same Bearer JWT authentication used by the Commerce API.
 * Phase 3 will attach StreamableHTTPServerTransport and all 8 tool handlers.
 */
mcpRouter.all("/", requireAuth, (_req, res) => {
  res.status(501).json({
    error: {
      code: "NOT_IMPLEMENTED",
      message:
        "MCP Streamable HTTP transport and tool handlers are scheduled for Phase 3.",
      plannedTools: MCP_TOOL_NAMES,
    },
  });
});
