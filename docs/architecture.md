# Architecture

Three processes take part in an audit:

| Process | What runs in it |
|---|---|
| Browser | The dashboard (React). |
| Node server | The API, the agent runner, the hooks, the app's own tools, the checks, the report. |
| Claude runtime | Started by the Agent SDK for each audit. It talks to the model and to the Shopify connector. |

The command-line mode (`npm run audit`) has no browser and no API; it calls the agent runner directly. Everything from the runner down is the same code.

## The components

### 1. Dashboard — `web/src/`

Starts audits and displays results. It holds no audit logic: every number it shows comes from `report.json`.

It talks to the server over plain HTTP:

| Call | Purpose |
|---|---|
| `POST /api/audits` `{ request?, scope? }` | Start an audit. Answers with the run ID as soon as the run exists. |
| `GET /api/runs/:id` | The run's `meta.json`. Polled once a second while the audit runs. |
| `GET /api/runs/:id/report` | The finished report. |
| `GET /api/runs/:id/export/csv` (or `md`, `json`) | A file download. |
| `GET /api/runs`, `GET /api/status` | Past audits; whether an audit is running. |

The plan called for a progress stream (server-sent events). Polling `meta.json` proved enough, because the hooks already update that file after every page, and it needs no extra code on either side.

The dashboard imports its types from `server/src/domain.ts`, so the server and the dashboard cannot disagree about the shape of a report.

### 2. API server — `server/src/api/app.ts`, `server/src/index.ts`

A small Hono application. It starts audits, allows one at a time, and serves stored runs. It does not wait for an audit to finish before answering: `runAudit` calls back when the run is created, the server answers the browser at that point, and the audit continues in the background.

`createApp` receives its dependencies (the run store, the config loader, the `runAudit` function), so the tests exercise every route with a fake audit and no model.

### 3. Agent runner — `server/src/agent/runner.ts`

Runs one audit. It calls the Agent SDK's `query()` with:

- the user's request as the prompt;
- the system prompt from `systemPrompt.ts`;
- two MCP servers: the Shopify connector and the app's own in-process tools;
- no built-in tools, no settings files, and the list of connector tools to remove;
- the hooks.

Then it reads the stream of messages until the session ends, and builds the report from what the session left behind.

The runner does not trust the session to have done everything. If the agent never asked for the checks, the runner runs them. If the analysis is missing, the report is written without it.

### 4. Shopify connector — existing, not part of this code

The `claude.ai Shopify` connector already signed in to Claude Code. The app finds its connection details at run time (`connector.ts`) and hands them to the session. The app never sees a Shopify token.

### 5. Data layer — `server/src/shopify/`, `server/src/agent/retrieval.ts`, `hooks.ts`, `store/runStore.ts`

A connector tool returns its result to the model, not to the app. The hooks are how the app gets the data anyway:

- **Before each tool call** the hook decides whether it may run (`decideToolUse`).
- **After each call** the hook receives the result, validates it with Zod, converts each product to the app's `Product` type, stores the page, and replaces the result the model sees with a short summary.

`retrieval.ts` contains these rules as plain functions with no SDK types, which is why they can be tested by replaying a recorded Shopify page (`replay.test.ts`).

### 6. Health check engine — `server/src/checks/`, `server/src/scoring/`

Pure functions: products and config in, findings and score out. The same input always gives the same output. Each check is a small object with an ID, a category, a severity and a function that returns the problems it finds on one product.

### 7. AI analysis and report — `server/src/analysis/`, `server/src/agent/auditSteps.ts`, `server/src/report/`

The agent reaches the checks through two tools that the app serves from inside its own process:

| Tool | What it does |
|---|---|
| `run_health_checks({ scope })` | Runs the engine and returns the digest: score, totals, and per issue type the count, severity and up to five example products. |
| `submit_analysis({ summary, priorityNotes, checks, improvements })` | Validates the analysis against the findings and stores it, or returns what to correct. |

The plan had a third tool, `get_findings_digest`. It was merged into `run_health_checks`, which saves a model turn on every audit.

The report builder then joins the findings, the score and the accepted analysis into `report.json`, and renders Markdown and CSV from it.

## How one audit flows

```
Browser            Server                     Claude runtime            Shopify
   │ POST /api/audits │                             │                       │
   │─────────────────▶│ createRun, query() ────────▶│                       │
   │◀──── runId ──────│                             │ store_info ──────────▶│
   │                  │◀─ PreToolUse: allow? ───────│                       │
   │ GET /runs/:id    │◀─ PostToolUse: result ──────│◀──────────────────────│
   │─────────────────▶│   store it, return summary ▶│                       │
   │◀── meta.json ────│                             │ graphql_query (page 1)│
   │      …           │   (same two hooks per page) │──────────────────────▶│
   │                  │                             │        …              │
   │                  │◀─ run_health_checks ────────│                       │
   │                  │── digest ──────────────────▶│                       │
   │                  │◀─ submit_analysis ──────────│                       │
   │                  │── accepted / corrections ──▶│                       │
   │                  │◀─ session ends ─────────────│                       │
   │                  │ build report, write files   │                       │
   │ GET /report      │                             │                       │
   │─────────────────▶│                             │                       │
```

## Design rules

**Code owns facts; the model owns language.** The model never produces a count, a product ID or a score that ends up in the report as a fact. It sees product data only as the handful of examples in the digest, and whatever it writes about them is checked against the findings.

**The model drives; code decides what is allowed.** The agent chooses when to fetch the next page and what scope the user meant. It cannot choose the query, the page size, the cursor or the store: the hook compares each of those with what the app expects.

**Deny by default.** A tool call runs only if it is on a list of four tools and passes the checks for that tool. A hook that throws blocks the call.

**Every stage leaves a file.** Raw pages, normalised products, findings, score, analysis and report are separate files in the run's folder, with a log beside them. When a result looks wrong, you can see which stage introduced it.

**Logic lives in plain functions.** `retrieval.ts`, `auditSteps.ts`, the checks, the scoring and the report have no SDK or HTTP types in them. The files that touch the SDK (`hooks.ts`, `auditTools.ts`, `runner.ts`) are thin. This is what makes 264 tests possible without a model call.

## Deviations from the original plan

| Plan | Built | Why |
|---|---|---|
| Progress over server-sent events | Polling `meta.json` once a second | The file is already updated after each page; less code. |
| Three audit tools | Two | The digest is returned by `run_health_checks`; one turn fewer. |
| `routes/audits.ts`, several page and component files | `api/app.ts`; `App.tsx` and `views.tsx` | The code is small enough to read in one place. |
| A stored catalogue reused for a later single-category audit | Each audit reads the catalogue again | Simpler, and store data may have changed. A candidate for later. |
| Variant overflow fetch, rate-limit backoff, resume | Not built | They cannot be exercised on a 17-product store. See the README's limits. |
| Five-store evaluation set for the AI output | Validator unit tests and three live runs | The validator is tested directly; a wider evaluation set is still worth adding. |
