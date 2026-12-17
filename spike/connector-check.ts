/**
 * Phase 1 spike: can an Agent SDK session see the Shopify MCP connector
 * that Claude Code already has?
 *
 * It starts a session, prints the MCP servers and Shopify tools the runtime
 * reports, and exits. Every tool call is denied, so nothing can be read or
 * written on the store from here.
 *
 * Usage:
 *   npx tsx spike/connector-check.ts            -> SDK defaults (no settings loaded)
 *   npx tsx spike/connector-check.ts settings   -> also load user/project/local settings
 */
import { query } from "@anthropic-ai/claude-agent-sdk";

const loadSettings = process.argv[2] === "settings";

const session = query({
  prompt: "Reply with the single word OK. Do not call any tool.",
  options: {
    maxTurns: 1,
    ...(loadSettings ? { settingSources: ["user", "project", "local"] as const } : {}),
    canUseTool: async () => ({
      behavior: "deny" as const,
      message: "Connector spike: tool calls are disabled.",
    }),
  },
});

console.log(`mode: ${loadSettings ? "settingSources = user, project, local" : "SDK defaults"}`);
console.log(`ANTHROPIC_API_KEY set: ${process.env.ANTHROPIC_API_KEY ? "yes" : "no"}`);

for await (const message of session) {
  if (message.type === "system" && message.subtype === "init") {
    console.log("\nMCP servers at init:");
    for (const server of message.mcp_servers) {
      console.log(`  ${server.name}: ${server.status}`);
    }
    if (message.mcp_servers.length === 0) console.log("  (none)");

    const shopifyTools = message.tools.filter((name) => /shopify/i.test(name));
    console.log(`\nShopify tools visible: ${shopifyTools.length}`);
    for (const name of shopifyTools) console.log(`  ${name}`);
    console.log(`\nAll tools visible: ${message.tools.length}`);
  }

  if (message.type === "result") {
    console.log(`\nresult: ${message.subtype}, turns: ${message.num_turns}, cost USD: ${message.total_cost_usd}`);
    try {
      const statuses = await session.mcpServerStatus();
      console.log("\nMCP servers at end of run:");
      for (const server of statuses) console.log(`  ${server.name}: ${server.status}`);
      if (statuses.length === 0) console.log("  (none)");
    } catch (error) {
      console.log(`\nmcpServerStatus() unavailable: ${(error as Error).message}`);
    }
  }
}
