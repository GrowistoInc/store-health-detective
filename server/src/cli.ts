/**
 * Command-line audit.
 *
 *   npm run audit                              full audit
 *   npm run audit -- seo                       fixed scope: products | inventory | seo | full
 *   npm run audit -- "check my stock levels"   a request in your own words; the agent picks the scope
 *
 * Set AUDIT_CONFIG to the path of another config file to use it instead of audit.config.json.
 */
import path from "node:path";
import { ConnectorError } from "./agent/connector.js";
import { DEFAULT_REQUEST, runAudit } from "./agent/runner.js";
import { ConfigError, loadConfig } from "./config/schema.js";
import type { AuditScope } from "./domain.js";
import { createRunStore } from "./store/runStore.js";

const SCOPES: readonly AuditScope[] = ["full", "products", "inventory", "seo"];
const root = path.resolve(import.meta.dirname, "../..");

const words = process.argv.slice(2).join(" ").trim();
const scope = SCOPES.includes(words as AuditScope) ? (words as AuditScope) : undefined;
const request = scope ? `Run a ${scope} audit of my store.` : words || DEFAULT_REQUEST;

try {
  const config = loadConfig(process.env.AUDIT_CONFIG ?? path.join(root, "audit.config.json"));
  const store = createRunStore(path.join(root, "data", "runs"));

  console.log(`Request: ${request}`);
  console.log(`Model: ${config.model}. This reads the store and changes nothing.`);
  const { meta, report } = await runAudit({ request, ...(scope ? { scope } : {}), config, store });

  console.log(`\nStatus:    ${meta.status}`);
  console.log(`Scope:     ${meta.scope}`);
  console.log(`Store:     ${meta.store ? `${meta.store.name} (${meta.store.domain})` : "unknown"}`);
  console.log(`Products:  ${meta.productsFetched} of ${meta.productsExpected ?? "?"} in ${meta.pagesFetched} page(s)`);
  console.log(`Agent:     ${meta.turns ?? "?"} turns, USD ${meta.costUsd?.toFixed(4) ?? "?"}`);

  if (report) {
    const { score, totals } = report;
    const show = (value: number | null) => (value === null ? "not audited" : String(value));
    console.log(`\nScore:     ${show(score.overall)}${score.partial ? " (partial data)" : ""}`);
    console.log(`  products  ${show(score.categories.products.score)}`);
    console.log(`  inventory ${show(score.categories.inventory.score)}`);
    console.log(`  seo       ${show(score.categories.seo.score)}`);
    console.log(
      `\nFindings:  ${totals.findings} (${totals.bySeverity.critical} critical, ${totals.bySeverity.warning} warning, ${totals.bySeverity.info} info)`,
    );

    if (report.priorities.length > 0) {
      console.log("\nFix first:");
      for (const entry of report.priorities.slice(0, 8)) {
        console.log(`  [${entry.severity}] ${entry.title}: ${entry.affectedProducts} product(s)`);
      }
    }
    if (report.analysis) console.log(`\nSummary (AI-generated):\n${report.analysis.summary}`);
  }

  for (const error of meta.errors) console.log(`\nProblem: ${error}`);

  const folder = path.join(store.baseDir, meta.runId);
  if (report) console.log(`\nReport:    ${path.join(folder, "report.md")}`);
  console.log(`Files:     ${folder}`);
  console.log("Dashboard: run `npm run dashboard` and open http://localhost:8787");
  process.exit(meta.status === "failed" ? 1 : 0);
} catch (error) {
  if (error instanceof ConnectorError || error instanceof ConfigError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
