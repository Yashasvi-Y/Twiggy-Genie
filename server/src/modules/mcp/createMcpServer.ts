import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthenticatedUser } from "../../middleware/auth.js";

export const MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

/**
 * Factory for the logically separated Twiggy Genie MCP Server.
 * Phase 3 will register all 8 commerce tools bound to `userContext`.
 */
export function createMcpServer(_userContext: AuthenticatedUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "0.1.0",
  });

  // Phase 3: register search_restaurants, get_menu, add_to_cart, view_cart,
  // preview_order, place_order, track_order, and cancel_order here.

  return server;
}
