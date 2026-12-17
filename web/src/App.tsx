import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  getReport,
  getRun,
  getStatus,
  listRuns,
  startAudit,
  type AuditScope,
  type Report,
  type RunMeta,
  type ServerStatus,
} from "./api";
import { Findings, Overview, ProductPanel, Progress, Runs, emptyFilters, type Filters } from "./views";

type View = "overview" | "findings" | "runs";
type ScopeChoice = AuditScope | "auto";

const SCOPE_CHOICES: Array<{ value: ScopeChoice; label: string }> = [
  { value: "auto", label: "Decide from my request" },
  { value: "full", label: "Everything" },
  { value: "products", label: "Product content only" },
  { value: "inventory", label: "Inventory only" },
  { value: "seo", label: "SEO only" },
];

const describeError = (error: unknown): string =>
  error instanceof ApiError ? error.message : "Something went wrong in the dashboard. Reload the page.";

export function App() {
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [runs, setRuns] = useState<RunMeta[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [meta, setMeta] = useState<RunMeta | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [view, setView] = useState<View>("overview");
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [productId, setProductId] = useState<string | null>(null);
  const [request, setRequest] = useState("");
  const [scope, setScope] = useState<ScopeChoice>("auto");
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;

  const refreshRuns = useCallback(async (): Promise<RunMeta[]> => {
    const [nextStatus, nextRuns] = await Promise.all([getStatus(), listRuns()]);
    setStatus(nextStatus);
    setRuns(nextRuns);
    return nextRuns;
  }, []);

  // First load: show the running audit if there is one, otherwise the latest.
  useEffect(() => {
    refreshRuns()
      .then((nextRuns) => setSelectedId((current) => current ?? nextRuns[0]?.runId ?? null))
      .catch((error: unknown) => setProblem(describeError(error)))
      .finally(() => setLoaded(true));
  }, [refreshRuns]);

  // Load the selected audit, and follow it while it runs.
  useEffect(() => {
    if (!selectedId) {
      setMeta(null);
      setReport(null);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    setMeta(null);
    setReport(null);
    setProductId(null);
    setFilters(emptyFilters);

    const load = async (): Promise<void> => {
      try {
        const nextMeta = await getRun(selectedId);
        if (cancelled) return;
        setMeta(nextMeta);
        if (nextMeta.status === "running") {
          timer = window.setTimeout(() => void load(), 1000);
          return;
        }
        const nextReport = await getReport(selectedId).catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        });
        if (cancelled) return;
        setReport(nextReport);
        void refreshRuns().catch(() => undefined);
      } catch (error) {
        if (!cancelled) setProblem(describeError(error));
      }
    };
    void load();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedId, refreshRuns]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setStarting(true);
    setProblem(null);
    try {
      const text = request.trim();
      const { runId } = await startAudit({
        ...(text ? { request: text } : {}),
        ...(scope !== "auto" ? { scope } : {}),
      });
      await refreshRuns();
      setSelectedId(runId);
      setView("overview");
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setStarting(false);
    }
  };

  const running = meta?.status === "running" || starting || Boolean(status?.activeRunId);
  const store = meta?.store ?? report?.meta.store ?? runs.find((run) => run.store)?.store ?? null;

  const showCheck = (checkId: string): void => {
    setFilters({ ...emptyFilters, checkId });
    setView("findings");
  };

  return (
    <div className="shell">
      <header className="masthead">
        <div className="masthead-title">
          <h1>Store Health Detective</h1>
          <p>
            {store ? (
              <>
                {store.name} <span className="quiet">{store.domain}</span>
              </>
            ) : (
              <span className="quiet">Read-only audit of your Shopify store</span>
            )}
          </p>
        </div>

        <form className="start" onSubmit={(event) => void submit(event)}>
          <label className="field field-grow">
            <span>What should the audit look at?</span>
            <input
              type="text"
              name="request"
              value={request}
              maxLength={500}
              placeholder="Analyse my store and generate a complete health report"
              onChange={(event) => setRequest(event.target.value)}
              disabled={running}
            />
          </label>
          <label className="field">
            <span>Scope</span>
            <select name="scope" value={scope} onChange={(event) => setScope(event.target.value as ScopeChoice)} disabled={running}>
              {SCOPE_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="primary" disabled={running}>
            {running ? "Audit running" : "Run audit"}
          </button>
        </form>
        <p className="start-note">
          The audit only reads the store. Each run uses the AI model{status?.model ? ` ${status.model}` : ""} and costs a
          small amount.
        </p>
      </header>

      {(problem || status?.configError) && (
        <div className="banner banner-error" role="alert">
          <p>{problem ?? status?.configError}</p>
          {problem && (
            <button type="button" className="link" onClick={() => setProblem(null)}>
              Dismiss
            </button>
          )}
        </div>
      )}

      <nav className="tabs" aria-label="Sections">
        {(
          [
            ["overview", "Overview"],
            ["findings", report ? `Issues (${report.totals.findings})` : "Issues"],
            ["runs", `Past audits (${runs.length})`],
          ] as Array<[View, string]>
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={view === value ? "tab tab-current" : "tab"}
            aria-current={view === value ? "page" : undefined}
            onClick={() => setView(value)}
          >
            {label}
          </button>
        ))}
      </nav>

      <main>
        {view === "runs" ? (
          <Runs
            runs={runs}
            selectedId={selectedId}
            onSelect={(runId) => {
              setSelectedId(runId);
              setView("overview");
            }}
          />
        ) : !loaded ? (
          <p className="empty">Loading audits.</p>
        ) : !selectedId ? (
          <div className="empty">
            <h2>No audits yet</h2>
            <p>Run your first audit with the form above. It reads every product and takes under a minute for a small catalogue.</p>
          </div>
        ) : !meta ? (
          <p className="empty">Loading the audit.</p>
        ) : meta.status === "running" ? (
          <Progress meta={meta} />
        ) : !report ? (
          <div className="empty">
            <h2>This audit produced no report</h2>
            <p>No products could be read, so there was nothing to check.</p>
            {meta.errors.length > 0 && (
              <ul className="plain-list">
                {meta.errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            )}
          </div>
        ) : view === "overview" ? (
          <Overview report={report} onShowCheck={showCheck} onShowAll={() => setView("findings")} />
        ) : (
          <Findings report={report} filters={filters} onFilters={setFilters} onOpenProduct={setProductId} />
        )}
      </main>

      {report && productId && <ProductPanel report={report} productId={productId} onClose={() => setProductId(null)} />}
    </div>
  );
}
