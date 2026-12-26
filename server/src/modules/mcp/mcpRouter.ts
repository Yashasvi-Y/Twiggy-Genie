import { Router, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireAuth } from "../../middleware/auth.js";
import { requireDatabase } from "../../middleware/requireDatabase.js";
import { logger } from "../../utils/logger.js";
import { createMcpServer } from "./createMcpServer.js";

export const mcpRouter = Router();

// Authenticate EVERY request to /mcp with the user's JWT bearer token
mcpRouter.use(requireAuth, requireDatabase);

/**
 * Stateless Streamable HTTP MCP endpoint (POST /mcp).
 * Each request creates a user-scoped McpServer + StreamableHTTPServerTransport
 * bound strictly to req.user so user data can never leak across requests or sessions.
 */
mcpRouter.post("/", async (req: Request, res: Response) => {
  const user = req.user!;
  const server = createMcpServer(user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    logger.error("MCP Streamable HTTP request failed", {
      userId: user.id,
      message: err instanceof Error ? err.message : String(err),
    });
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal MCP server error",
        },
        id: null,
      });
    }
  }
});

// Stateless Streamable HTTP servers do not hold SSE listening sessions or deletable sessions.
const handleMethodNotAllowed = (_req: Request, res: Response) => {
  res.setHeader("Allow", "POST");
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed. Use POST /mcp for stateless Streamable HTTP requests.",
    },
    id: null,
  });
};

mcpRouter.get("/", handleMethodNotAllowed);
mcpRouter.delete("/", handleMethodNotAllowed);
