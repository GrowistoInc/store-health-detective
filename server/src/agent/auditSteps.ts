import { buildDigest } from "../analysis/digest.js";
import { validateAnalysis } from "../analysis/grounding.js";
import { analysisSchema } from "../analysis/schema.js";
import { runChecks } from "../checks/engine.js";
import type { AuditConfig } from "../config/schema.js";
import type { AiAnalysis, AuditScope, CheckSummary, Finding, HealthScore } from "../domain.js";
import { buildPriorities, computeScore } from "../scoring/score.js";
import { describeIssues } from "../shopify/schemas.js";
import { createRetrievalState, type RetrievalState } from "./retrieval.js";

/**
 * The analysis stage, as plain functions with no SDK types. `auditTools.ts`
 * exposes them to the model as tools.
 */

/** Everything one audit accumulates while the agent works. */
export interface AuditSession {
  retrieval: RetrievalState;
  /** Set when the caller fixed the scope (a preset button). The agent's choice is then ignored. */
  forcedScope: AuditScope | null;
  scope: AuditScope | null;
  findings: Finding[] | null;
  score: HealthScore | null;
  priorities: CheckSummary[];
  analysis: AiAnalysis | null;
  analysisAttempts: number;
}

export const createAuditSession = (forcedScope: AuditScope | null = null): AuditSession => ({
  retrieval: createRetrievalState(),
  forcedScope,
  scope: null,
  findings: null,
  score: null,
  priorities: [],
  analysis: null,
  analysisAttempts: 0,
});

/** What a tool hands back to the model. */
export interface StepResult {
  ok: boolean;
  text: string;
}

export const MAX_ANALYSIS_ATTEMPTS = 3;

/**
 * Runs the deterministic checks over the retrieved products and returns the
 * digest the model writes its analysis from.
 */
export function performChecks(session: AuditSession, requestedScope: AuditScope, config: AuditConfig): StepResult {
  const { retrieval } = session;
  if (!retrieval.complete && !retrieval.stopped) {
    return { ok: false, text: "The catalogue is not fully retrieved yet. Finish fetching pages first." };
  }
  const products = [...retrieval.products.values()];
  if (products.length === 0) {
    return { ok: false, text: "No products were retrieved, so there is nothing to check. Report that the audit could not run." };
  }

  const scope = session.forcedScope ?? requestedScope;
  const findings = runChecks(products, config, scope);
  const score = computeScore({ products, findings, config, scope, partial: !retrieval.complete });
  const priorities = buildPriorities(findings, config);
  Object.assign(session, { scope, findings, score, priorities, analysis: null, analysisAttempts: 0 });

  const digest = buildDigest({
    store: retrieval.store,
    scope,
    productsAnalysed: products.length,
    findings,
    score,
    priorities,
  });
  const note =
    session.forcedScope && session.forcedScope !== requestedScope
      ? `The audit scope was fixed to "${scope}" by the user, so that scope was used.\n`
      : "";
  return { ok: true, text: `${note}${JSON.stringify(digest, null, 1)}` };
}

/** Validates the model's analysis against the findings and stores it if it passes. */
export function acceptAnalysis(session: AuditSession, input: unknown, config: AuditConfig): StepResult {
  if (session.findings === null) {
    return { ok: false, text: "Call run_health_checks first. The analysis must be based on its digest." };
  }
  if (session.analysis !== null) {
    return { ok: true, text: "The analysis was already accepted. Do not submit it again." };
  }
  if (session.analysisAttempts >= MAX_ANALYSIS_ATTEMPTS) {
    return { ok: false, text: "No further submissions are accepted. Stop and reply that the analysis could not be validated." };
  }
  session.analysisAttempts += 1;

  const parsed = analysisSchema.safeParse(input);
  const problems = parsed.success
    ? validateAnalysis(parsed.data, session.findings)
    : [`The analysis has the wrong shape: ${describeIssues(parsed.error, 6)}`];

  if (!parsed.success || problems.length > 0) {
    const left = MAX_ANALYSIS_ATTEMPTS - session.analysisAttempts;
    const next =
      left > 0
        ? `Correct these and submit again (${left} attempt${left === 1 ? "" : "s"} left).`
        : "That was the last attempt. Stop and reply that the analysis could not be validated.";
    return { ok: false, text: `The analysis was not accepted.\n- ${problems.slice(0, 12).join("\n- ")}\n${next}` };
  }

  session.analysis = { ...parsed.data, model: config.model, generatedAt: new Date().toISOString() };
  return { ok: true, text: "The analysis was accepted and stored. Reply with one short sentence; do not repeat the analysis." };
}
