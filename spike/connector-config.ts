/**
 * Phase 3 spike: can a session be limited to the Shopify connector alone?
 *
 * Step 1 opens a default session and reads the Shopify connector's
 * configuration from the runtime. Step 2 opens a second session with
 * `strictMcpConfig` and only that connector, and reports what it sees.
 *
 * No prompt is ever sent, so no model call is made and nothing is charged.
 */
import { query, type McpServerConfig, type McpServerStatus, type Options } from "@anthropic-ai/claude-agent-sdk";

const SHOPIFY = "claude.ai Shopify";

/** Opens a session that never sends a prompt, waits for servers to settle, and returns their status. */
async function inspect(options: Options): Promise<McpServerStatus[]> {
  let finish = (): void => {};
  const idle = new Promise<void>((resolve) => (finish = resolve));

  // The prompt stream stays open and empty until `finish` is called.
  async function* noPrompt(): AsyncGenerator<never> {
    await idle;
  }

  const session = query({ prompt: noPrompt(), options });
  try {
    let statuses: McpServerStatus[] = [];
    for (let attempt = 0; attempt < 30; attempt += 1) {
      statuses = await session.mcpServerStatus();
      if (statuses.length > 0 && statuses.every((server) => server.status !== "pending")) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return statuses;
  } finally {
    finish();
    session.close();
  }
}

const summarise = (statuses: McpServerStatus[]): void => {
  const toolCount = statuses.reduce((sum, server) => sum + (server.tools?.length ?? 0), 0);
  console.log(`  servers: ${statuses.length}, MCP tools: ${toolCount}`);
  for (const server of statuses) {
    console.log(`  ${server.name}: ${server.status} (${server.tools?.length ?? 0} tools, scope ${server.scope ?? "?"})`);
  }
};

console.log("Step 1: default session");
const all = await inspect({ tools: [] });
const connected = all.filter((server) => server.status === "connected");
console.log(`  servers: ${all.length}, connected: ${connected.length}`);

const shopify = all.find((server) => server.name === SHOPIFY);
if (!shopify?.config) {
  console.log(`  ${SHOPIFY}: ${shopify ? `${shopify.status}, no config reported` : "not found"}`);
  process.exit(1);
}
console.log(`  ${SHOPIFY}: ${shopify.status}, scope ${shopify.scope ?? "?"}`);
console.log(`  config: ${JSON.stringify(shopify.config)}`);

console.log("\nStep 2: strictMcpConfig with only the Shopify connector");
const only = await inspect({
  tools: [],
  strictMcpConfig: true,
  settingSources: [],
  mcpServers: { [SHOPIFY]: shopify.config as McpServerConfig },
});
summarise(only);
