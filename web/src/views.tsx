import { useEffect, useMemo, useRef } from "react";
import { exportUrl, type Category, type Finding, type Report, type RunMeta, type Severity } from "./api";

const CATEGORY_LABEL: Record<Category, string> = { products: "Products", inventory: "Inventory", seo: "SEO" };
const SEVERITY_LABEL: Record<Severity, string> = { critical: "Critical", warning: "Warning", info: "Info" };
const SEVERITIES: Severity[] = ["critical", "warning", "info"];
const CATEGORIES: Category[] = ["products", "inventory", "seo"];

const numericId = (gid: string): string => gid.slice(gid.lastIndexOf("/") + 1);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;
const formatTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** How a score reads in words, so colour is never the only signal. */
function band(score: number | null): { tone: "good" | "warning" | "critical" | "none"; label: string } {
  if (score === null) return { tone: "none", label: "Not audited" };
  if (score >= 80) return { tone: "good", label: "Healthy" };
  if (score >= 50) return { tone: "warning", label: "Needs work" };
  return { tone: "critical", label: "Poor" };
}

function SeverityIcon({ severity }: { severity: Severity }) {
  // Three different shapes, so the levels differ without colour.
  const shape =
    severity === "critical" ? (
      <path d="M5 1h6l4 4v6l-4 4H5l-4-4V5z M8 4.2v4.6 M8 11v.9" />
    ) : severity === "warning" ? (
      <path d="M8 1.5 15 14H1z M8 6v4 M8 11.6v.6" />
    ) : (
      <path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1z M8 7.2v4.3 M8 4.4v.7" />
    );
  return (
    <svg className="severity-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      {shape}
    </svg>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={`badge badge-${severity}`}>
      <SeverityIcon severity={severity} />
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

function CategoryMeter({ label, score, issues }: { label: string; score: number | null; issues: number }) {
  const { tone, label: verdict } = band(score);
  return (
    <div className="meter-row">
      <div className="meter-head">
        <span className="meter-name">{label}</span>
        <span className="meter-value">{score === null ? "–" : score}</span>
      </div>
      <div
        className={`meter meter-${tone}`}
        role="meter"
        aria-label={`${label} score`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={score ?? undefined}
        aria-valuetext={score === null ? "Not audited" : `${score} of 100, ${verdict}`}
      >
        <span style={{ width: `${score ?? 0}%` }} />
      </div>
      <p className="meter-foot">
        {verdict}
        {score !== null && `, ${plural(issues, "issue")}`}
      </p>
    </div>
  );
}

/** One bar split by severity: how the issues divide, at a glance. */
function SeverityBar({ counts }: { counts: Record<Severity, number> }) {
  const total = SEVERITIES.reduce((sum, severity) => sum + counts[severity], 0);
  if (total === 0) return null;
  return (
    <div className="split">
      <div className="split-bar" role="img" aria-label={SEVERITIES.map((s) => `${counts[s]} ${SEVERITY_LABEL[s]}`).join(", ")}>
        {SEVERITIES.filter((severity) => counts[severity] > 0).map((severity) => {
          const share = counts[severity] / total;
          return (
            <span
              key={severity}
              className={`split-part split-${severity}`}
              style={{ flexGrow: counts[severity] }}
              title={`${SEVERITY_LABEL[severity]}: ${counts[severity]} of ${total} (${Math.round(share * 100)}%)`}
            >
              {share >= 0.08 && counts[severity]}
            </span>
          );
        })}
      </div>
      <ul className="split-legend">
        {SEVERITIES.map((severity) => (
          <li key={severity}>
            <SeverityBadge severity={severity} />
            <span className="quiet">{counts[severity]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Progress({ meta }: { meta: RunMeta }) {
  const expected = meta.productsExpected;
  const stage =
    meta.pagesFetched === 0
      ? "Connecting to the store"
      : expected !== null && meta.productsFetched >= expected
        ? "Checking products and writing the analysis"
        : "Reading products";
  return (
    <section className="progress" aria-live="polite">
      <h2>{stage}</h2>
      <p>
        {meta.productsFetched} {expected !== null ? `of ${expected} ` : ""}products read
        {meta.pagesFetched > 0 && ` in ${plural(meta.pagesFetched, "page")}`}.
      </p>
      <progress {...(expected ? { value: Math.min(meta.productsFetched, expected), max: expected } : {})} />
      <p className="quiet">“{meta.request}”</p>
    </section>
  );
}

export function Overview({
  report,
  onShowCheck,
  onShowAll,
}: {
  report: Report;
  onShowCheck: (checkId: string) => void;
  onShowAll: () => void;
}) {
  const { score, totals, meta, analysis, priorities } = report;
  const overall = band(score.overall);

  return (
    <>
      <section className="verdict">
        <div className={`score score-${overall.tone}`}>
          <p className="score-number">{score.overall ?? "–"}</p>
          <p className="score-caption">
            <strong>{overall.label}</strong>
            <span>
              Health score out of 100{score.partial ? ", from partial data" : ""}
            </span>
          </p>
        </div>

        <div className="meters">
          {CATEGORIES.map((category) => (
            <CategoryMeter
              key={category}
              label={CATEGORY_LABEL[category]}
              score={score.categories[category].score}
              issues={totals.byCategory[category]}
            />
          ))}
        </div>
      </section>

      <section className="facts" aria-label="Totals">
        <dl>
          <div>
            <dt>Products analysed</dt>
            <dd>{totals.productsAnalysed}</dd>
          </div>
          <div>
            <dt>Products scored</dt>
            <dd>{score.productsScored}</dd>
          </div>
          <div>
            <dt>Issues found</dt>
            <dd>{totals.findings}</dd>
          </div>
        </dl>
        <SeverityBar counts={totals.bySeverity} />
      </section>

      {meta.errors.length > 0 && (
        <div className="banner banner-warning" role="status">
          <div>
            <strong>Problems during this audit</strong>
            <ul className="plain-list">
              {meta.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="columns">
        <section className="panel">
          <h2>Fix these first</h2>
          {priorities.length === 0 ? (
            <p>The checks that ran found no issues.</p>
          ) : (
            <>
              <p className="quiet">Ordered by severity, then by how many products are affected.</p>
              <ol className="priorities">
                {priorities.slice(0, 8).map((entry) => (
                  <li key={entry.checkId}>
                    <button type="button" className="priority" onClick={() => onShowCheck(entry.checkId)}>
                      <span className="priority-title">{entry.title}</span>
                      <span className="priority-meta">
                        <SeverityBadge severity={entry.severity} />
                        <span className="quiet">
                          {plural(entry.affectedProducts, "product")}, {CATEGORY_LABEL[entry.category]}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <button type="button" className="link" onClick={onShowAll}>
                See all {totals.findings} issues
              </button>
            </>
          )}
        </section>

        <section className="panel panel-ai">
          <h2>Summary</h2>
          {analysis ? (
            <>
              <p className="ai-tag">Written by AI from the findings</p>
              <p className="prose">{analysis.summary}</p>
              {analysis.priorityNotes && <p className="prose">{analysis.priorityNotes}</p>}
              {analysis.improvements.length > 0 && (
                <>
                  <h3>Further improvements</h3>
                  <ul className="prose-list">
                    {analysis.improvements.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            <p className="quiet">This audit has no AI-written summary. The numbers and the issue list are complete without it.</p>
          )}
        </section>
      </div>

      <section className="notes">
        <h2>How to read this report</h2>
        <ul>
          {report.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        <p className="quiet">
          Audit of {formatTime(meta.startedAt)}, scope: {report.scope}.
          {meta.costUsd !== null && ` Cost: US$${meta.costUsd.toFixed(2)}.`}
        </p>
      </section>
    </>
  );
}

export interface Filters {
  search: string;
  category: Category | "all";
  severity: Severity | "all";
  checkId: string | "all";
}

export const emptyFilters: Filters = { search: "", category: "all", severity: "all", checkId: "all" };

const variantSuffix = (finding: Finding): string =>
  finding.variantTitle && finding.variantTitle !== "Default Title" ? ` (${finding.variantTitle})` : "";

export function Findings({
  report,
  filters,
  onFilters,
  onOpenProduct,
}: {
  report: Report;
  filters: Filters;
  onFilters: (filters: Filters) => void;
  onOpenProduct: (productId: string) => void;
}) {
  const titles = useMemo(() => new Map(report.priorities.map((entry) => [entry.checkId, entry.title])), [report]);

  const visible = useMemo(() => {
    const needle = filters.search.trim().toLowerCase();
    return report.findings.filter(
      (finding) =>
        (filters.category === "all" || finding.category === filters.category) &&
        (filters.severity === "all" || finding.severity === filters.severity) &&
        (filters.checkId === "all" || finding.checkId === filters.checkId) &&
        (needle === "" ||
          finding.productTitle.toLowerCase().includes(needle) ||
          numericId(finding.productId).includes(needle) ||
          (finding.variantTitle ?? "").toLowerCase().includes(needle)),
    );
  }, [report, filters]);

  const filtered = JSON.stringify(filters) !== JSON.stringify(emptyFilters);
  const set = (patch: Partial<Filters>): void => onFilters({ ...filters, ...patch });

  return (
    <section>
      <div className="toolbar">
        <label className="field field-grow">
          <span>Find a product</span>
          <input
            type="search"
            name="search"
            value={filters.search}
            placeholder="Product name or ID"
            onChange={(event) => set({ search: event.target.value })}
          />
        </label>
        <label className="field">
          <span>Category</span>
          <select name="category" value={filters.category} onChange={(event) => set({ category: event.target.value as Filters["category"] })}>
            <option value="all">All categories</option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {CATEGORY_LABEL[category]} ({report.totals.byCategory[category]})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Severity</span>
          <select name="severity" value={filters.severity} onChange={(event) => set({ severity: event.target.value as Filters["severity"] })}>
            <option value="all">All severities</option>
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>
                {SEVERITY_LABEL[severity]} ({report.totals.bySeverity[severity]})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Issue</span>
          <select name="issue" value={filters.checkId} onChange={(event) => set({ checkId: event.target.value })}>
            <option value="all">All issues</option>
            {report.priorities.map((entry) => (
              <option key={entry.checkId} value={entry.checkId}>
                {entry.title} ({entry.findings})
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>Export</span>
          <div className="exports">
            <a href={exportUrl(report.meta.runId, "csv")}>CSV</a>
            <a href={exportUrl(report.meta.runId, "md")}>Markdown</a>
            <a href={exportUrl(report.meta.runId, "json")}>JSON</a>
          </div>
        </div>
      </div>

      <p className="result-count" aria-live="polite">
        Showing {visible.length} of {plural(report.findings.length, "issue")}.{" "}
        {filtered && (
          <button type="button" className="link" onClick={() => onFilters(emptyFilters)}>
            Clear filters
          </button>
        )}
      </p>

      {visible.length === 0 ? (
        <div className="empty">
          <h2>{report.findings.length === 0 ? "No issues found" : "No issues match these filters"}</h2>
          <p>
            {report.findings.length === 0
              ? "The checks that ran found nothing to fix."
              : "Clear a filter or change the search to see more."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Issue</th>
                <th scope="col">Severity</th>
                <th scope="col">Category</th>
                <th scope="col">Recommended fix</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((finding) => (
                <tr key={finding.id}>
                  <th scope="row">
                    <button type="button" className="link product-link" onClick={() => onOpenProduct(finding.productId)}>
                      {finding.productTitle || "(untitled product)"}
                    </button>
                    <span className="quiet cell-sub">
                      ID {numericId(finding.productId)}
                      {variantSuffix(finding)}
                    </span>
                  </th>
                  <td>
                    <span className="cell-title">{titles.get(finding.checkId) ?? finding.checkId}</span>
                    <span className="quiet cell-sub">{finding.message}</span>
                  </td>
                  <td>
                    <SeverityBadge severity={finding.severity} />
                  </td>
                  <td>{CATEGORY_LABEL[finding.category]}</td>
                  <td>{finding.recommendation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ProductPanel({ report, productId, onClose }: { report: Report; productId: string; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const findings = report.findings.filter((finding) => finding.productId === productId);
  const titles = new Map(report.priorities.map((entry) => [entry.checkId, entry.title]));
  const explained = new Map((report.analysis?.checks ?? []).map((entry) => [entry.checkId, entry]));
  const title = findings[0]?.productTitle || "(untitled product)";
  const domain = report.meta.store?.domain;

  // One group per issue; a product can have the same issue on several variants.
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) groups.set(finding.checkId, [...(groups.get(finding.checkId) ?? []), finding]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, productId]);

  return (
    <div className="scrim" onClick={onClose}>
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`Issues for ${title}`}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="drawer-head">
          <div>
            <h2>{title}</h2>
            <p className="quiet">
              Product ID {numericId(productId)}, {plural(findings.length, "issue")}
            </p>
          </div>
          <button type="button" className="secondary" ref={closeRef} onClick={onClose}>
            Close
          </button>
        </header>

        {domain && (
          <p>
            <a href={`https://${domain}/admin/products/${numericId(productId)}`} target="_blank" rel="noreferrer">
              Open this product in Shopify admin
            </a>
          </p>
        )}

        {[...groups.entries()].map(([checkId, group]) => {
          const first = group[0]!;
          const explanation = explained.get(checkId);
          return (
            <section key={checkId} className="issue">
              <h3>
                {titles.get(checkId) ?? checkId} <SeverityBadge severity={first.severity} />
              </h3>

              <div className="issue-facts">
                <h4>What the audit found</h4>
                <ul>
                  {group.map((finding) => (
                    <li key={finding.id}>
                      {finding.variantTitle && finding.variantTitle !== "Default Title" && (
                        <strong>{finding.variantTitle}: </strong>
                      )}
                      {finding.message}
                    </li>
                  ))}
                </ul>
                <h4>Recommended fix</h4>
                <p>{first.recommendation}</p>
              </div>

              {explanation && (
                <div className="issue-ai">
                  <p className="ai-tag">Written by AI, about this kind of issue in general</p>
                  <h4>Why it matters</h4>
                  <p>{explanation.whyItMatters}</p>
                  <h4>How to fix it</h4>
                  <p>{explanation.howToFix}</p>
                </div>
              )}
            </section>
          );
        })}
      </aside>
    </div>
  );
}

const STATUS_LABEL: Record<RunMeta["status"], string> = {
  running: "Running",
  completed: "Completed",
  partial: "Partial data",
  failed: "Failed",
};

export function Runs({
  runs,
  selectedId,
  onSelect,
}: {
  runs: RunMeta[];
  selectedId: string | null;
  onSelect: (runId: string) => void;
}) {
  if (runs.length === 0) {
    return (
      <div className="empty">
        <h2>No audits yet</h2>
        <p>Audits you run are kept here so you can come back to them.</p>
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">Started</th>
            <th scope="col">Request</th>
            <th scope="col">Scope</th>
            <th scope="col">Status</th>
            <th scope="col" className="number">
              Products
            </th>
            <th scope="col" className="number">
              Cost
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.runId} className={run.runId === selectedId ? "row-current" : undefined}>
              <th scope="row">
                <button type="button" className="link" onClick={() => onSelect(run.runId)}>
                  {formatTime(run.startedAt)}
                </button>
                {run.runId === selectedId && <span className="quiet cell-sub">Shown now</span>}
              </th>
              <td>
                {run.request}
                {run.errors.length > 0 && <span className="quiet cell-sub">{run.errors[0]}</span>}
              </td>
              <td>{run.scope}</td>
              <td>
                <span className={`state state-${run.status}`}>{STATUS_LABEL[run.status]}</span>
              </td>
              <td className="number">
                {run.productsFetched}
                {run.productsExpected !== null && ` of ${run.productsExpected}`}
              </td>
              <td className="number">{run.costUsd === null ? "–" : `US$${run.costUsd.toFixed(2)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
