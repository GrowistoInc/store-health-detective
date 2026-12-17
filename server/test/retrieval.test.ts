import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAuditHooks } from "../src/agent/hooks.js";
import {
  createRetrievalState,
  decideToolUse,
  handleProductsCount,
  handleProductsPage,
  handleStoreInfo,
  parseToolJson,
  readToolText,
  replaceToolOutput,
  type RetrievalState,
} from "../src/agent/retrieval.js";
import {
  ALLOWED_TOOLS,
  AUDIT_TOOLS,
  buildDisallowedTools,
  SHOPIFY_READ_TOOLS,
  SHOPIFY_TOOL_PREFIX,
  TOOL_GRAPHQL_QUERY,
  TOOL_STORE_INFO,
} from "../src/agent/toolPolicy.js";
import { parseConfig } from "../src/config/schema.js";
import { createLogger } from "../src/log/logger.js";
import { AUDIT_PRODUCTS_QUERY, PRODUCTS_COUNT_QUERY } from "../src/shopify/queries.js";
import { createRunStore, type RunStore } from "../src/store/runStore.js";
import { makeRawPage, makeRawProduct } from "./helpers.js";

const config = parseConfig({ retrieval: { pageSize: 5, maxPages: 3 } });
const pageCall = (extra: Record<string, unknown> = {}) => ({ query: AUDIT_PRODUCTS_QUERY, first: 5, ...extra });
const decide = (tool: string, input: unknown, state: RetrievalState = createRetrievalState()) =>
  decideToolUse(tool, input, state, config);

describe("tool policy", () => {
  it("allows only the two Shopify read tools and the app's own two tools", () => {
    expect(SHOPIFY_READ_TOOLS).toEqual([TOOL_STORE_INFO, TOOL_GRAPHQL_QUERY]);
    expect(AUDIT_TOOLS).toEqual(["mcp__audit__run_health_checks", "mcp__audit__submit_analysis"]);
    expect(ALLOWED_TOOLS).toEqual([...SHOPIFY_READ_TOOLS, ...AUDIT_TOOLS]);
  });

  it("lets the app's own tools through the guard", () => {
    expect(decide("mcp__audit__run_health_checks", { scope: "full" })).toEqual({ allow: true, kind: "audit" });
    expect(decide("mcp__audit__delete_everything", {}).allow).toBe(false);
  });

  it("removes every other connector tool, including the write tools", () => {
    const removed = buildDisallowedTools(["store_info", "graphql_query", "graphql_schema", "graphql_mutation"]);
    expect(removed).toContain(`${SHOPIFY_TOOL_PREFIX}graphql_mutation`);
    expect(removed).toContain(`${SHOPIFY_TOOL_PREFIX}graphql_schema`);
    expect(removed).not.toContain(TOOL_STORE_INFO);
    expect(removed).not.toContain(TOOL_GRAPHQL_QUERY);
  });

  it("removes the known write tools even when the connector lists nothing", () => {
    const removed = buildDisallowedTools([]);
    for (const tool of ["graphql_mutation", "theme_publish", "theme_bash", "upload_file", "switch-shop"]) {
      expect(removed).toContain(`${SHOPIFY_TOOL_PREFIX}${tool}`);
    }
  });
});

describe("decideToolUse", () => {
  it.each([
    `${SHOPIFY_TOOL_PREFIX}graphql_mutation`,
    `${SHOPIFY_TOOL_PREFIX}theme_publish`,
    `${SHOPIFY_TOOL_PREFIX}graphql_schema`,
    "Bash",
    "Write",
    "mcp__claude_ai_Gmail__send_message",
  ])("refuses %s", (tool) => {
    const decision = decide(tool, {});
    expect(decision.allow).toBe(false);
  });

  it("allows store_info and both audit queries", () => {
    expect(decide(TOOL_STORE_INFO, {})).toEqual({ allow: true, kind: "store_info" });
    expect(decide(TOOL_GRAPHQL_QUERY, { query: PRODUCTS_COUNT_QUERY })).toEqual({ allow: true, kind: "count" });
    expect(decide(TOOL_GRAPHQL_QUERY, pageCall())).toEqual({ allow: true, kind: "products" });
  });

  it.each([
    ["a query that is not registered", { query: "query { shop { name } }", first: 5 }],
    ["a mutation sent through the query tool", { query: "mutation { shopUpdate { id } }", first: 5 }],
    ["a missing query", { first: 5 }],
    ["a store override", pageCall({ store: "other.myshopify.com" })],
    ["variables", pageCall({ variables: { first: 100 } })],
    ["a page size other than the configured one", pageCall({ first: 100 })],
    ["a missing page size", { query: AUDIT_PRODUCTS_QUERY }],
    ["a cursor on the first page", pageCall({ after: "abc" })],
  ])("refuses %s", (_label, input) => {
    expect(decide(TOOL_GRAPHQL_QUERY, input).allow).toBe(false);
  });

  it("refuses a store override on store_info too", () => {
    expect(decide(TOOL_STORE_INFO, { store: "other.myshopify.com" }).allow).toBe(false);
  });

  it("accepts empty optional inputs", () => {
    expect(decide(TOOL_GRAPHQL_QUERY, pageCall({ variables: {}, after: null, store: "" })).allow).toBe(true);
  });

  it("requires exactly the cursor of the previous page", () => {
    const state = createRetrievalState();
    state.pagesFetched = 1;
    state.lastEndCursor = "cursor-1";
    expect(decide(TOOL_GRAPHQL_QUERY, pageCall({ after: "cursor-1" }), state).allow).toBe(true);
    expect(decide(TOOL_GRAPHQL_QUERY, pageCall({ after: "cursor-0" }), state).allow).toBe(false);
    const repeatedFirstPage = decide(TOOL_GRAPHQL_QUERY, pageCall(), state);
    expect(repeatedFirstPage).toMatchObject({ allow: false, reason: expect.stringContaining("cursor-1") });
  });

  it("refuses more pages once the catalogue is complete", () => {
    const state = createRetrievalState();
    state.pagesFetched = 1;
    state.complete = true;
    expect(decide(TOOL_GRAPHQL_QUERY, pageCall(), state).allow).toBe(false);
  });

  it("refuses a second page request while one is running", () => {
    const state = createRetrievalState();
    state.inFlight.add("call-1");
    expect(decide(TOOL_GRAPHQL_QUERY, pageCall(), state).allow).toBe(false);
  });

  it("stops at the page limit and records why", () => {
    const state = createRetrievalState();
    state.pagesFetched = 3;
    state.lastEndCursor = "cursor-3";
    expect(decide(TOOL_GRAPHQL_QUERY, pageCall({ after: "cursor-3" }), state).allow).toBe(false);
    expect(state.stopped).toBe(true);
    expect(state.errors[0]).toMatch(/limit of 3 pages/);
  });

  it("still allows the count query after the catalogue is complete", () => {
    const state = createRetrievalState();
    state.complete = true;
    expect(decide(TOOL_GRAPHQL_QUERY, { query: PRODUCTS_COUNT_QUERY }, state).allow).toBe(true);
  });
});

describe("reading tool results", () => {
  const page = makeRawPage([makeRawProduct()]);
  const json = JSON.stringify(page);

  it.each([
    ["a string", json],
    ["a list of text blocks", [{ type: "text", text: json }]],
    ["an object with content blocks", { content: [{ type: "text", text: json }] }],
    ["an already parsed object", page],
  ])("reads JSON from %s", (_label, response) => {
    expect(parseToolJson(readToolText(response))).toEqual(page);
  });

  it("finds JSON inside surrounding text", () => {
    expect(parseToolJson(`<DATA>\n${json}\n</DATA>`)).toEqual(page);
  });

  it("returns nothing for text without JSON, or for no result", () => {
    expect(parseToolJson("needs you to sign in again")).toBeUndefined();
    expect(parseToolJson(readToolText(undefined))).toBeUndefined();
    expect(readToolText(42)).toBeNull();
  });

  it("keeps the wrapper when replacing a result", () => {
    expect(replaceToolOutput("raw", "summary")).toBe("summary");
    expect(replaceToolOutput([{ type: "text", text: "raw" }], "summary")).toEqual([{ type: "text", text: "summary" }]);
    expect(replaceToolOutput({ content: [], structuredContent: { big: true } }, "summary")).toEqual({
      content: [{ type: "text", text: "summary" }],
    });
  });
});

describe("handleProductsPage", () => {
  it("stores the products and tells the model the next cursor", () => {
    const state = createRetrievalState();
    state.productsExpected = 7;
    const page = makeRawPage([makeRawProduct(), makeRawProduct()], { hasNextPage: true, endCursor: "cursor-1" });
    const outcome = handleProductsPage(JSON.stringify(page), state, config);

    expect(outcome).toMatchObject({ ok: true, pageNumber: 1, productsInPage: 2, page });
    expect(outcome.summary).toBe(
      'Page 1 stored: 2 products (2 of 7 so far). More pages remain. Next call: the same query, first=5, after="cursor-1".',
    );
    expect(state).toMatchObject({ pagesFetched: 1, lastEndCursor: "cursor-1", complete: false });
    expect(state.products.size).toBe(2);
  });

  it("marks the catalogue complete on the last page", () => {
    const state = createRetrievalState();
    const outcome = handleProductsPage(makeRawPage([makeRawProduct()]), state, config);
    expect(state.complete).toBe(true);
    expect(outcome.summary).toContain("The catalogue is complete. Do not call graphql_query again.");
  });

  it("never puts product data in the summary", () => {
    const state = createRetrievalState();
    const outcome = handleProductsPage(makeRawPage([makeRawProduct({ title: "Secret Saffron" })]), state, config);
    expect(outcome.summary).not.toContain("Secret Saffron");
    expect(outcome.summary).not.toContain("gid://");
  });

  it("keeps one copy of a product that appears on two pages", () => {
    const state = createRetrievalState();
    const product = makeRawProduct({ title: "First copy" });
    handleProductsPage(makeRawPage([product], { hasNextPage: true, endCursor: "c1" }), state, config);
    handleProductsPage(makeRawPage([{ ...product, title: "Second copy" }, makeRawProduct()]), state, config);
    expect(state.products.size).toBe(2);
    expect(state.products.get(product.id as string)?.title).toBe("First copy");
  });

  it("accepts an empty catalogue", () => {
    const state = createRetrievalState();
    expect(handleProductsPage(makeRawPage([]), state, config).ok).toBe(true);
    expect(state.complete).toBe(true);
    expect(state.products.size).toBe(0);
  });

  it("asks for one retry after a failure and stops after the second", () => {
    const state = createRetrievalState();
    const first = handleProductsPage("needs you to sign in again", state, config);
    expect(first).toMatchObject({ ok: false, summary: expect.stringContaining("Retry the same call once") });
    expect(state.stopped).toBe(false);

    const second = handleProductsPage("needs you to sign in again", state, config);
    expect(second.summary).toContain("Stop: do not call graphql_query again");
    expect(state.stopped).toBe(true);
    expect(state.pagesFetched).toBe(0);
    expect(state.errors).toHaveLength(2);
  });

  it("forgets earlier failures after a page succeeds", () => {
    const state = createRetrievalState();
    handleProductsPage("garbage", state, config);
    handleProductsPage(makeRawPage([makeRawProduct()], { hasNextPage: true, endCursor: "c1" }), state, config);
    handleProductsPage("garbage", state, config);
    expect(state.stopped).toBe(false);
  });

  it("rejects data of the wrong shape and says which field", () => {
    const state = createRetrievalState();
    const outcome = handleProductsPage(makeRawPage([makeRawProduct({ status: "PAUSED" })]), state, config);
    expect(outcome.ok).toBe(false);
    expect(outcome.summary).toContain("status");
    expect(state.products.size).toBe(0);
  });

  it("rejects a page that promises more without a cursor", () => {
    const state = createRetrievalState();
    const page = makeRawPage([makeRawProduct()], { hasNextPage: true, endCursor: null });
    expect(handleProductsPage(page, state, config).ok).toBe(false);
    expect(state.pagesFetched).toBe(0);
  });
});

describe("count and store info", () => {
  it("records the catalogue size", () => {
    const state = createRetrievalState();
    expect(handleProductsCount('{"data":{"productsCount":{"count":17,"precision":"EXACT"}}}', state)).toBe(true);
    expect(state.productsExpected).toBe(17);
  });

  it("leaves the size unknown when the answer is unreadable", () => {
    const state = createRetrievalState();
    expect(handleProductsCount("error", state)).toBe(false);
    expect(state.productsExpected).toBeNull();
  });

  it("reads the store name, domain and currency", () => {
    const state = createRetrievalState();
    const text =
      '<DATA>\nShop: "Authentic Masala" (authentic-masala.myshopify.com). Plan: Basic App Development. Currency: INR. Timezone: EST.\n</DATA>';
    expect(handleStoreInfo([{ type: "text", text }], state)).toBe(true);
    expect(state.store).toEqual({ name: "Authentic Masala", domain: "authentic-masala.myshopify.com", currency: "INR" });
  });

  it("copes with store info in an unexpected format", () => {
    const state = createRetrievalState();
    expect(handleStoreInfo("something else", state)).toBe(false);
    expect(state.store).toBeNull();
  });
});

describe("audit hooks", () => {
  let dir: string;
  let store: RunStore;
  let runId: string;
  let state: RetrievalState;
  let hooks: ReturnType<typeof createAuditHooks>;

  // Calls a hook the way the SDK does, with only the fields the hook reads.
  const fire = async (event: "PreToolUse" | "PostToolUse" | "PostToolUseFailure", fields: Record<string, unknown>) => {
    const callback = hooks[event]![0]!.hooks[0]!;
    const input = { hook_event_name: event, tool_use_id: "call-1", ...fields };
    return (await callback(input as never, "call-1", { signal: new AbortController().signal })) as {
      hookSpecificOutput?: Record<string, unknown>;
    };
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "health-hooks-"));
    store = createRunStore(dir);
    runId = store.createRun({ scope: "full", request: "test" }).runId;
    state = createRetrievalState();
    hooks = createAuditHooks({ state, config, store, runId, log: createLogger(store.logPath(runId)) });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("blocks the call if the guard itself fails", () => {
    expect(hooks.PreToolUse![0]!.onFailure).toBe("block");
  });

  it("denies a mutation with a reason", async () => {
    const output = await fire("PreToolUse", { tool_name: `${SHOPIFY_TOOL_PREFIX}graphql_mutation`, tool_input: {} });
    expect(output.hookSpecificOutput).toMatchObject({
      permissionDecision: "deny",
      permissionDecisionReason: expect.stringContaining("read-only"),
    });
  });

  it("allows a page request and tracks it until it returns", async () => {
    const output = await fire("PreToolUse", { tool_name: TOOL_GRAPHQL_QUERY, tool_input: pageCall() });
    expect(output.hookSpecificOutput).toMatchObject({ permissionDecision: "allow" });
    expect(state.inFlight.has("call-1")).toBe(true);
  });

  it("stores the page, updates the run, and replaces the result with the summary", async () => {
    const page = makeRawPage([makeRawProduct({ title: "Cumin" }), makeRawProduct()]);
    await fire("PreToolUse", { tool_name: TOOL_GRAPHQL_QUERY, tool_input: pageCall() });
    const output = await fire("PostToolUse", {
      tool_name: TOOL_GRAPHQL_QUERY,
      tool_input: pageCall(),
      tool_response: [{ type: "text", text: JSON.stringify(page) }],
    });

    const replaced = output.hookSpecificOutput?.updatedToolOutput as Array<{ text: string }>;
    expect(replaced).toHaveLength(1);
    expect(replaced[0]!.text).toContain("Page 1 stored: 2 products");
    expect(replaced[0]!.text).not.toContain("Cumin");

    expect(state.inFlight.size).toBe(0);
    expect(store.readRawPages(runId)).toEqual([page]);
    expect(store.readJson<unknown[]>(runId, "products.json")).toHaveLength(2);
    expect(store.getMeta(runId)).toMatchObject({ productsFetched: 2, pagesFetched: 1 });
  });

  it("stores nothing for an unreadable page and tells the model to retry", async () => {
    const output = await fire("PostToolUse", {
      tool_name: TOOL_GRAPHQL_QUERY,
      tool_input: pageCall(),
      tool_response: "needs you to sign in again",
    });
    expect(output.hookSpecificOutput?.updatedToolOutput).toContain("Retry the same call once");
    expect(store.readRawPages(runId)).toEqual([]);
    expect(store.getMeta(runId).errors).toHaveLength(1);
  });

  it("leaves the count and store results as they are", async () => {
    const count = await fire("PostToolUse", {
      tool_name: TOOL_GRAPHQL_QUERY,
      tool_input: { query: PRODUCTS_COUNT_QUERY },
      tool_response: '{"data":{"productsCount":{"count":17}}}',
    });
    expect(count).toEqual({});
    expect(store.getMeta(runId).productsExpected).toBe(17);
  });

  it("counts a failed tool call as a failed page and frees the slot", async () => {
    await fire("PreToolUse", { tool_name: TOOL_GRAPHQL_QUERY, tool_input: pageCall() });
    const output = await fire("PostToolUseFailure", { tool_name: TOOL_GRAPHQL_QUERY, tool_input: pageCall() });
    expect(output.hookSpecificOutput?.additionalContext).toContain("Retry the same call once");
    expect(state.inFlight.size).toBe(0);
    expect(state.consecutiveFailures).toBe(1);
  });
});
