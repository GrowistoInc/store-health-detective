import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import type { AuditConfig } from "../config/schema.js";
import type { Logger } from "../log/logger.js";
import { identifyQuery } from "../shopify/queries.js";
import type { RunStore } from "../store/runStore.js";
import {
  decideToolUse,
  handleProductsCount,
  handleProductsPage,
  handleStoreInfo,
  replaceToolOutput,
  type RetrievalState,
} from "./retrieval.js";
import { TOOL_GRAPHQL_QUERY, TOOL_STORE_INFO } from "./toolPolicy.js";

export interface HookDeps {
  state: RetrievalState;
  config: AuditConfig;
  store: RunStore;
  runId: string;
  log: Logger;
}

/** Describes a value's outline for the log, without its contents. */
const shapeOf = (value: unknown): string => {
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value && typeof value === "object") return `object{${Object.keys(value).join(",")}}`;
  return typeof value;
};

const queryKind = (toolName: string, toolInput: unknown) =>
  toolName === TOOL_GRAPHQL_QUERY ? identifyQuery((toolInput as { query?: unknown } | null)?.query) : null;

/**
 * The two checkpoints every tool call passes through.
 *
 * PreToolUse runs before the tool and can refuse it. PostToolUse runs after
 * and receives the result; for a page of products it stores the data and
 * replaces what the model sees with a one-line summary.
 */
export function createAuditHooks({ state, config, store, runId, log }: HookDeps): NonNullable<Options["hooks"]> {
  const persistProgress = (): void => {
    store.writeJson(runId, "products.json", [...state.products.values()]);
    store.updateMeta(runId, {
      store: state.store,
      productsExpected: state.productsExpected,
      productsFetched: state.products.size,
      pagesFetched: state.pagesFetched,
      errors: [...state.errors],
    });
  };

  const preToolUse: HookCallback = async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const decision = decideToolUse(input.tool_name, input.tool_input, state, config);

    if (!decision.allow) {
      log.warn("tool.denied", { tool: input.tool_name, reason: decision.reason });
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: decision.reason,
        },
      };
    }

    if (decision.kind === "products") state.inFlight.add(input.tool_use_id);
    log.info("tool.allowed", { tool: input.tool_name, kind: decision.kind });
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } };
  };

  const postToolUse: HookCallback = async (input) => {
    if (input.hook_event_name !== "PostToolUse") return {};
    state.inFlight.delete(input.tool_use_id);
    const kind = queryKind(input.tool_name, input.tool_input);

    if (input.tool_name === TOOL_STORE_INFO) {
      const read = handleStoreInfo(input.tool_response, state);
      log.info("store.info", { read, store: state.store });
      persistProgress();
      return {};
    }

    if (kind === "count") {
      const read = handleProductsCount(input.tool_response, state);
      log.info("products.count", { read, expected: state.productsExpected });
      persistProgress();
      return {};
    }

    if (kind === "products") {
      const outcome = handleProductsPage(input.tool_response, state, config);
      if (outcome.ok && outcome.pageNumber !== undefined) {
        store.saveRawPage(runId, outcome.pageNumber, outcome.page);
        log.info("page.stored", {
          page: outcome.pageNumber,
          products: outcome.productsInPage,
          total: state.products.size,
          complete: state.complete,
          responseShape: shapeOf(input.tool_response),
        });
      } else {
        log.error("page.failed", { summary: outcome.summary, responseShape: shapeOf(input.tool_response) });
      }
      persistProgress();
      return {
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          updatedToolOutput: replaceToolOutput(input.tool_response, outcome.summary),
        },
      };
    }

    return {};
  };

  const postToolUseFailure: HookCallback = async (input) => {
    if (input.hook_event_name !== "PostToolUseFailure") return {};
    state.inFlight.delete(input.tool_use_id);
    if (queryKind(input.tool_name, input.tool_input) !== "products") return {};

    // The call itself failed, so there is no page; count it like an unreadable one.
    const outcome = handleProductsPage(undefined, state, config);
    log.error("page.failed", { summary: outcome.summary, cause: "tool call failed" });
    persistProgress();
    return { hookSpecificOutput: { hookEventName: "PostToolUseFailure", additionalContext: outcome.summary } };
  };

  return {
    // A guard that crashes must block the call, not let it through.
    PreToolUse: [{ hooks: [preToolUse], onFailure: "block" }],
    PostToolUse: [{ hooks: [postToolUse] }],
    PostToolUseFailure: [{ hooks: [postToolUseFailure] }],
  };
}
