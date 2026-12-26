import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthenticatedUser } from "../../middleware/auth.js";
import { registerCommerceTools } from "./tools/registerCommerceTools.js";

export const MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "set_cart_item_quantity",
  "adjust_cart_item_quantity",
  "remove_from_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

/**
 * Factory for the logically separated Twiggy Genie MCP Server.
 * Every instance is strictly bound to the authenticated user's identity.
 */
export function createMcpServer(userContext: AuthenticatedUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  registerCommerceTools(server, userContext);

  return server;
}
