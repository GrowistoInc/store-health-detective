import type { AuditConfig } from "../config/schema.js";
import type { Product, StoreInfo } from "../domain.js";
import { toProduct } from "../shopify/normalize.js";
import { identifyQuery, type QueryKind } from "../shopify/queries.js";
import { describeIssues, productsCountSchema, productsPageSchema } from "../shopify/schemas.js";
import { AUDIT_TOOLS, isAllowedTool, TOOL_GRAPHQL_QUERY, TOOL_STORE_INFO } from "./toolPolicy.js";

/**
 * The retrieval rules, as plain functions with no SDK types, so they can be
 * tested without a model. `hooks.ts` connects them to the Agent SDK.
 */

/** What the run knows about its progress through the catalogue. */
export interface RetrievalState {
  pagesFetched: number;
  /** Cursor returned by the last stored page; the next call must use it. */
  lastEndCursor: string | null;
  /** True once a page reported that no more pages follow. */
  complete: boolean;
  /** True once retrieval was abandoned after repeated failures or the page cap. */
  stopped: boolean;
  consecutiveFailures: number;
  productsExpected: number | null;
  products: Map<string, Product>;
  store: StoreInfo | null;
  /** Tool calls that have started and not yet returned. */
  inFlight: Set<string>;
  errors: string[];
}

export const createRetrievalState = (): RetrievalState => ({
  pagesFetched: 0,
  lastEndCursor: null,
  complete: false,
  stopped: false,
  consecutiveFailures: 0,
  productsExpected: null,
  products: new Map(),
  store: null,
  inFlight: new Set(),
  errors: [],
});

export type ToolDecision =
  | { allow: true; kind: QueryKind | "store_info" | "audit" }
  | { allow: false; reason: string };

const deny = (reason: string): ToolDecision => ({ allow: false, reason });

const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  (typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).length === 0);

/** Decides, before a tool runs, whether the audit permits the call. */
export function decideToolUse(
  toolName: string,
  toolInput: unknown,
  state: RetrievalState,
  config: AuditConfig,
): ToolDecision {
  if (!isAllowedTool(toolName)) {
    return deny(`This audit is read-only. The tool ${toolName} is not permitted.`);
  }

  // The app's own tools run inside this process and enforce their own rules.
  if (AUDIT_TOOLS.includes(toolName)) return { allow: true, kind: "audit" };

  const input = (toolInput ?? {}) as Record<string, unknown>;
  if (!isEmpty(input.store)) return deny("The audit reads the connected store only; do not pass `store`.");

  if (toolName === TOOL_STORE_INFO) return { allow: true, kind: "store_info" };

  // From here on: graphql_query.
  if (toolName !== TOOL_GRAPHQL_QUERY) return deny(`The tool ${toolName} is not permitted.`);

  const kind = identifyQuery(input.query);
  if (kind === null) {
    return deny("Only the two audit queries from your instructions may be sent. Send the query text exactly as given.");
  }
  if (!isEmpty(input.variables)) {
    return deny("Do not pass `variables`. Use the tool's own `first` and `after` inputs.");
  }
  if (kind === "count") return { allow: true, kind };

  if (state.complete) return deny("The catalogue is already fully retrieved. Do not request more pages.");
  if (state.stopped) return deny("Retrieval has been stopped. Do not request more pages; report what happened.");
  if (state.inFlight.size > 0) return deny("A page request is still running. Request one page at a time.");
  if (state.pagesFetched >= config.retrieval.maxPages) {
    state.stopped = true;
    state.errors.push(`Stopped at the configured limit of ${config.retrieval.maxPages} pages.`);
    return deny(`The page limit of ${config.retrieval.maxPages} was reached. Stop and report a partial retrieval.`);
  }
  if (input.first !== config.retrieval.pageSize) {
    return deny(`Set \`first\` to ${config.retrieval.pageSize}.`);
  }

  // The cursor must be the one the previous page returned. This is what stops
  // a page from being fetched twice or skipped.
  if (state.pagesFetched === 0) {
    if (!isEmpty(input.after)) return deny("The first page must be requested without `after`.");
  } else if (input.after !== state.lastEndCursor) {
    return deny(`Use the cursor from the last page: after="${state.lastEndCursor}".`);
  }

  return { allow: true, kind };
}

/** Pulls the text out of an MCP tool result, whatever wrapper the runtime used. */
export function readToolText(response: unknown): string | null {
  if (typeof response === "string") return response;
  if (Array.isArray(response)) {
    const parts = response
      .map((block) =>
        block && typeof block === "object" && typeof (block as { text?: unknown }).text === "string"
          ? (block as { text: string }).text
          : null,
      )
      .filter((text): text is string => text !== null);
    return parts.length > 0 ? parts.join("\n") : null;
  }
  if (response && typeof response === "object") {
    const object = response as Record<string, unknown>;
    if ("content" in object) return readToolText(object.content);
    if (typeof object.text === "string") return object.text;
    return JSON.stringify(object);
  }
  return null;
}

/** Parses JSON that may be surrounded by other text. */
export function parseToolJson(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end <= start) return undefined;
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      return undefined;
    }
  }
}

export interface PageOutcome {
  ok: boolean;
  /** What the model is shown instead of the page. */
  summary: string;
  /** The validated page, to be stored as received. Present only when ok. */
  page?: unknown;
  pageNumber?: number;
  productsInPage?: number;
}

const MAX_CONSECUTIVE_FAILURES = 2;

/**
 * Handles the result of a products query: validates it, adds its products to
 * the state, and writes the short summary the model sees in place of the data.
 */
export function handleProductsPage(response: unknown, state: RetrievalState, config: AuditConfig): PageOutcome {
  const fail = (reason: string): PageOutcome => {
    state.consecutiveFailures += 1;
    state.errors.push(`Page ${state.pagesFetched + 1}: ${reason}`);
    if (state.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      state.stopped = true;
      return {
        ok: false,
        summary: `The page could not be read (${reason}). This was the second failure. Stop: do not call graphql_query again, and report that retrieval is partial.`,
      };
    }
    return {
      ok: false,
      summary: `The page could not be read (${reason}). Retry the same call once, with the same query, first and after.`,
    };
  };

  const parsed = parseToolJson(readToolText(response));
  if (parsed === undefined) return fail("the tool did not return JSON");

  const result = productsPageSchema.safeParse(parsed);
  if (!result.success) return fail(`unexpected data shape: ${describeIssues(result.error)}`);

  const { nodes, pageInfo } = result.data.data.products;
  if (pageInfo.hasNextPage && !pageInfo.endCursor) return fail("more pages were announced without a cursor");

  for (const node of nodes) {
    // A product seen twice keeps its first copy.
    if (!state.products.has(node.id)) state.products.set(node.id, toProduct(node));
  }
  state.pagesFetched += 1;
  state.consecutiveFailures = 0;
  state.lastEndCursor = pageInfo.endCursor;
  state.complete = !pageInfo.hasNextPage;

  const total = state.products.size;
  const expected = state.productsExpected === null ? "" : ` of ${state.productsExpected}`;
  const progress = `Page ${state.pagesFetched} stored: ${nodes.length} products (${total}${expected} so far).`;
  const next = state.complete
    ? "The catalogue is complete. Do not call graphql_query again."
    : `More pages remain. Next call: the same query, first=${config.retrieval.pageSize}, after="${pageInfo.endCursor}".`;

  return {
    ok: true,
    summary: `${progress} ${next}`,
    page: parsed,
    pageNumber: state.pagesFetched,
    productsInPage: nodes.length,
  };
}

/** Records the catalogue size from the count query. Returns false if it could not be read. */
export function handleProductsCount(response: unknown, state: RetrievalState): boolean {
  const result = productsCountSchema.safeParse(parseToolJson(readToolText(response)));
  if (!result.success) return false;
  state.productsExpected = result.data.data.productsCount.count;
  return true;
}

/** Reads the store's name and domain from the `store_info` text. Returns false if it could not. */
export function handleStoreInfo(response: unknown, state: RetrievalState): boolean {
  const text = readToolText(response);
  if (text === null) return false;
  const match = /Shop:\s*"([^"]+)"\s*\(([^)\s]+)\)/.exec(text);
  if (!match) return false;
  const currency = /Currency:\s*([A-Z]{3})/.exec(text);
  state.store = { name: match[1]!, domain: match[2]!, currency: currency?.[1] ?? null };
  return true;
}

/**
 * Builds the replacement for a tool result, keeping the wrapper the runtime
 * used so the model receives the summary in the form it expects.
 */
export function replaceToolOutput(original: unknown, text: string): unknown {
  const block = { type: "text", text };
  if (Array.isArray(original)) return [block];
  if (original && typeof original === "object" && "content" in original) return { content: [block] };
  return text;
}
