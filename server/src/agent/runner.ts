import { query } from "@anthropic-ai/claude-agent-sdk";
import type { AuditConfig } from "../config/schema.js";
import type { AuditScope, Report, RunMeta, RunStatus } from "../domain.js";
import { createLogger } from "../log/logger.js";
import { buildReport } from "../report/build.js";
import { renderCsv } from "../report/csv.js";
import { renderMarkdown } from "../report/markdown.js";
import type { RunStore } from "../store/runStore.js";
import { createAuditSession, performChecks } from "./auditSteps.js";
import { createAuditToolServer } from "./auditTools.js";
import { discoverShopifyConnector } from "./connector.js";
import { createAuditHooks } from "./hooks.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { AUDIT_SERVER, buildDisallowedTools, isAllowedTool, SHOPIFY_SERVER } from "./toolPolicy.js";

export const DEFAULT_REQUEST = "Analyse my Shopify store and generate a complete health report.";

export interface AuditInput {
  /** What the user asked for, in their words. */
  request: string;
  /** Fixes the scope (a preset button). Leave out to let the agent choose from the request. */
  scope?: AuditScope;
  config: AuditConfig;
  store: RunStore;
  /** Called as soon as the run exists, before the agent starts, so a caller can follow its progress. */
  onRunCreated?: (meta: RunMeta) => void;
}

export interface AuditResult {
  meta: RunMeta;
  /** Null when no product could be retrieved. */
  report: Report | null;
}

/**
 * Runs one audit. The agent retrieves the catalogue, asks for the checks and
 * writes the analysis; code then assembles the report. If the agent stops
 * early, code still runs the checks, so a report is produced whenever any
 * products were read.
 */
export async function runAudit({ request, scope, config, store, onRunCreated }: AuditInput): Promise<AuditResult> {
  // Before anything is created: is the connector usable? No model call is made here.
  const connector = await discoverShopifyConnector();

  const forcedScope = scope ?? null;
  const created = store.createRun({ scope: forcedScope ?? "full", request });
  const { runId } = created;
  const log = createLogger(store.logPath(runId));
  const session = createAuditSession(forcedScope);
  const state = session.retrieval;
  const disallowedTools = buildDisallowedTools(connector.toolNames);
  log.info("run.started", { runId, request, forcedScope, model: config.model, toolsRemoved: disallowedTools.length });
  onRunCreated?.(created);

  let costUsd: number | null = null;
  let turns: number | null = null;

  try {
    const agent = query({
      prompt: request,
      options: {
        model: config.model,
        systemPrompt: buildSystemPrompt(config, forcedScope),
        maxTurns: config.agent.maxTurns,
        // No file, shell or web tools, and no settings, plugins or other connectors.
        tools: [],
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: {
          [SHOPIFY_SERVER]: connector.config,
          [AUDIT_SERVER]: createAuditToolServer(session, config, log),
        },
        disallowedTools,
        // The PreToolUse hook decides every call, so no tool is pre-approved here.
        hooks: createAuditHooks({ state, config, store, runId, log }),
        // Last line of defence, for any call the hook did not settle.
        canUseTool: async (toolName, input) =>
          isAllowedTool(toolName)
            ? { behavior: "allow", updatedInput: input }
            : { behavior: "deny", message: `This audit is read-only. The tool ${toolName} is not permitted.` },
      },
    });

    for await (const message of agent) {
      if (message.type === "system" && message.subtype === "init") {
        log.info("session.init", {
          tools: message.tools,
          mcpServers: message.mcp_servers.map((server) => `${server.name}:${server.status}`),
        });
      }
      if (message.type === "result") {
        costUsd = message.total_cost_usd;
        turns = message.num_turns;
        log.info("session.result", { subtype: message.subtype, turns, costUsd });
        if (message.subtype !== "success") state.errors.push(`The agent stopped early: ${message.subtype}.`);
      }
    }
  } catch (error) {
    state.errors.push(`The agent session failed: ${(error as Error).message}`);
    log.error("session.failed", { error });
  }

  const products = [...state.products.values()];
  const countMatches = state.productsExpected === null || products.length === state.productsExpected;
  if (state.complete && !countMatches) {
    state.errors.push(`Retrieved ${products.length} products, but the store reports ${state.productsExpected}.`);
  }
  // Status describes the data. A missing AI analysis is noted but does not make the data partial.
  const status: RunStatus =
    products.length === 0 ? "failed" : state.complete && countMatches && state.errors.length === 0 ? "completed" : "partial";

  let report: Report | null = null;
  if (products.length > 0) {
    if (session.findings === null) {
      // The agent never asked for the checks. Retrieval is over, so run them here.
      state.stopped = true;
      performChecks(session, forcedScope ?? "full", config);
      log.warn("checks.fallback", { scope: session.scope });
    }
    if (session.analysis === null) {
      state.errors.push("The AI analysis was not produced or did not pass validation. The report contains the findings only.");
    }
  }

  const finalScope = session.scope ?? forcedScope ?? "full";
  const meta = store.updateMeta(runId, {
    scope: finalScope,
    status,
    finishedAt: new Date().toISOString(),
    store: state.store,
    productsExpected: state.productsExpected,
    productsFetched: products.length,
    pagesFetched: state.pagesFetched,
    costUsd,
    turns,
    errors: [...state.errors],
  });

  if (session.findings !== null && session.score !== null) {
    report = buildReport({
      meta,
      scope: finalScope,
      products,
      findings: session.findings,
      // The flag set during the checks may predate a later error, so it is restated here.
      score: { ...session.score, partial: status !== "completed" },
      config,
      analysis: session.analysis,
    });
    store.writeJson(runId, "products.json", products);
    store.writeJson(runId, "findings.json", report.findings);
    store.writeJson(runId, "score.json", report.score);
    if (report.analysis) store.writeJson(runId, "analysis.json", report.analysis);
    store.writeJson(runId, "report.json", report);
    store.writeText(runId, "report.md", renderMarkdown(report));
    store.writeText(runId, "findings.csv", renderCsv(report));
  }

  log.info("run.finished", {
    status,
    scope: finalScope,
    products: products.length,
    findings: report?.findings.length ?? 0,
    overall: report?.score.overall ?? null,
    analysis: report?.analysis !== null && report !== null,
  });
  return { meta, report };
}
