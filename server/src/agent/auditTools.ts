import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { analysisShape } from "../analysis/schema.js";
import type { AuditConfig } from "../config/schema.js";
import type { Logger } from "../log/logger.js";
import { acceptAnalysis, performChecks, type AuditSession, type StepResult } from "./auditSteps.js";
import { AUDIT_SERVER } from "./toolPolicy.js";

const reply = ({ ok, text }: StepResult) => ({ content: [{ type: "text" as const, text }], isError: !ok });

/**
 * The app's own tools, served to the agent from inside this process. This is
 * MCP as well, with no network: the model calls these exactly as it calls the
 * Shopify tools, and the handlers are ordinary functions in this app.
 */
export function createAuditToolServer(session: AuditSession, config: AuditConfig, log: Logger) {
  return createSdkMcpServer({
    name: AUDIT_SERVER,
    version: "1.0.0",
    tools: [
      tool(
        "run_health_checks",
        "Runs the audit's deterministic health checks over the products already retrieved and returns a digest: the score, totals, and for each check found its severity, the number of products affected and a few example products. Call it once, after the catalogue is fully retrieved. The digest is the only source of facts for your analysis.",
        {
          scope: z
            .enum(["full", "products", "inventory", "seo"])
            .describe(
              "What the user asked to audit. Use `full` unless the request is clearly about only product content, only stock, or only SEO.",
            ),
        },
        async ({ scope }) => {
          const result = performChecks(session, scope, config);
          log.info("checks.run", {
            ok: result.ok,
            requestedScope: scope,
            scope: session.scope,
            findings: session.findings?.length ?? null,
            overall: session.score?.overall ?? null,
          });
          return reply(result);
        },
      ),
      tool(
        "submit_analysis",
        "Submits your written analysis of the digest. It is validated against the findings: every check in the digest needs exactly one entry, and any checkId or product ID must be copied from the digest. If it is rejected, the reply lists what to correct.",
        analysisShape,
        async (input) => {
          const result = acceptAnalysis(session, input, config);
          log[result.ok ? "info" : "warn"]("analysis.submitted", {
            ok: result.ok,
            attempt: session.analysisAttempts,
            ...(result.ok ? {} : { problems: result.text }),
          });
          return reply(result);
        },
      ),
    ],
  });
}
