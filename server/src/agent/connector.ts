import { query, type McpServerConfig, type McpServerStatus } from "@anthropic-ai/claude-agent-sdk";
import { SHOPIFY_SERVER } from "./toolPolicy.js";

export class ConnectorError extends Error {
  override readonly name = "ConnectorError";
}

export interface ShopifyConnector {
  /** The connector's own configuration, to be passed back as the session's only MCP server. */
  config: McpServerConfig;
  /** Names of every tool the connector offers. */
  toolNames: string[];
}

/**
 * Finds the Shopify connector that Claude Code is signed in to.
 *
 * It opens a session that never sends a prompt, so no model call is made, and
 * asks the runtime which MCP servers it has. The connector's configuration is
 * read from there, never from a file, so no credential passes through this app.
 */
export async function discoverShopifyConnector(timeoutSeconds = 30): Promise<ShopifyConnector> {
  let finish = (): void => {};
  const idle = new Promise<void>((resolve) => (finish = resolve));
  async function* noPrompt(): AsyncGenerator<never> {
    await idle;
  }

  const session = query({ prompt: noPrompt(), options: { tools: [], settingSources: [] } });
  let shopify: McpServerStatus | undefined;
  try {
    for (let attempt = 0; attempt < timeoutSeconds; attempt += 1) {
      const statuses = await session.mcpServerStatus();
      shopify = statuses.find((server) => server.name === SHOPIFY_SERVER);
      if (shopify && shopify.status !== "pending") break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } finally {
    finish();
    session.close();
  }

  if (!shopify) {
    throw new ConnectorError(
      `The "${SHOPIFY_SERVER}" connector was not found. Add the Shopify connector to your Claude account, then try again.`,
    );
  }
  if (shopify.status === "needs-auth") {
    throw new ConnectorError(
      `The "${SHOPIFY_SERVER}" connector needs a new sign-in. In Claude Code, run /mcp, choose it, sign in, then try again.`,
    );
  }
  if (shopify.status !== "connected" || !shopify.config) {
    throw new ConnectorError(
      `The "${SHOPIFY_SERVER}" connector is ${shopify.status}${shopify.error ? `: ${shopify.error}` : ""}.`,
    );
  }

  return {
    config: shopify.config as McpServerConfig,
    toolNames: (shopify.tools ?? []).map((tool) => tool.name),
  };
}
