/**
 * Which tools the agent may use. The Shopify connector also offers write
 * tools (mutations, theme publishing, uploads); none of them is ever allowed.
 */

/** The connector's name in Claude Code. Tool names are derived from it. */
export const SHOPIFY_SERVER = "claude.ai Shopify";
export const SHOPIFY_TOOL_PREFIX = "mcp__claude_ai_Shopify__";

export const TOOL_STORE_INFO = `${SHOPIFY_TOOL_PREFIX}store_info`;
export const TOOL_GRAPHQL_QUERY = `${SHOPIFY_TOOL_PREFIX}graphql_query`;

/** The only Shopify tools the agent may use. Both only read. */
export const SHOPIFY_READ_TOOLS: readonly string[] = [TOOL_STORE_INFO, TOOL_GRAPHQL_QUERY];

/** The app's own in-process tool server and its tools. They touch no external system. */
export const AUDIT_SERVER = "audit";
export const TOOL_RUN_CHECKS = `mcp__${AUDIT_SERVER}__run_health_checks`;
export const TOOL_SUBMIT_ANALYSIS = `mcp__${AUDIT_SERVER}__submit_analysis`;
export const AUDIT_TOOLS: readonly string[] = [TOOL_RUN_CHECKS, TOOL_SUBMIT_ANALYSIS];

/** The complete allow-list. Anything not named here is refused. */
export const ALLOWED_TOOLS: readonly string[] = [...SHOPIFY_READ_TOOLS, ...AUDIT_TOOLS];

export const isAllowedTool = (toolName: string): boolean => ALLOWED_TOOLS.includes(toolName);

/**
 * Write tools known to exist on the connector. They are removed even if the
 * connector cannot be asked for its tool list.
 */
const KNOWN_WRITE_TOOLS: readonly string[] = [
  "graphql_mutation",
  "theme_bash",
  "theme_commit",
  "theme_publish",
  "upload_file",
  "create_store",
  "import_mock_shop",
  "switch-shop",
  "create-digital-product",
  "publish-digital-product",
  "upload-digital-product-file",
  "open-digital-products-install",
].map((name) => `${SHOPIFY_TOOL_PREFIX}${name}`);

/**
 * Tools to remove from the model's view: every connector tool that is not on
 * the allow-list. Removing them keeps writes impossible and the prompt small.
 */
export function buildDisallowedTools(connectorToolNames: readonly string[]): string[] {
  const fromConnector = connectorToolNames.map((name) =>
    name.startsWith(SHOPIFY_TOOL_PREFIX) ? name : `${SHOPIFY_TOOL_PREFIX}${name}`,
  );
  return [...new Set([...fromConnector, ...KNOWN_WRITE_TOOLS])].filter((name) => !isAllowedTool(name)).sort();
}
