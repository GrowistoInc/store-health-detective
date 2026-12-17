# Shopify Store Health Detective

A read-only AI agent that audits a Shopify store for product, inventory and SEO problems and produces a scored report with recommendations. It has a browser dashboard and a command-line mode.

**Status: working.** Phases 1 to 7 of the plan are built and were run against a live store. Phase 8 (hardening for large catalogues) is partly done; the open items are listed under [Limits to know about](#limits-to-know-about).

---

## 1. How to run it

### Requirements

- Node.js 24 or later and npm 11 or later.
- Claude Code installed and logged in on this machine.
- The `claude.ai Shopify` connector signed in. In Claude Code, type `/mcp`, choose `claude.ai Shopify`, and sign in. The sign-in expires from time to time; when it does, an audit stops before it starts and tells you to sign in again.

### Install

```bash
cd C:\shopifyProject\health
npm install
```

### Start the dashboard

```bash
npm run dashboard
```

This builds the dashboard and starts the server. Open **http://localhost:8787** in a browser. Press Ctrl+C in the terminal to stop it. Set the `PORT` environment variable to use another port.

### All commands

| Command | What it does |
|---|---|
| `npm run dashboard` | Builds the dashboard, then serves it and the API on http://localhost:8787. |
| `npm run audit` | Runs a full audit from the terminal and prints the result. |
| `npm run audit -- seo` | Audits one category: `products`, `inventory`, `seo` or `full`. |
| `npm run audit -- "check my stock levels"` | Takes a request in your own words; the agent picks the scope. |
| `npm test` | Runs the unit tests (264 tests). No network and no model calls. |
| `npm run typecheck` | Checks all TypeScript in the server and the dashboard. |
| `npm run server` | Starts the server without rebuilding the dashboard. |
| `npm run dev:web` | Dashboard development mode with live reload, on Vite's port. Needs `npm run server` in a second terminal. |
| `npm run spike:connector` | Phase 1 experiment: prints which MCP servers an Agent SDK session can see. Makes one model call. |

`npm run audit` and the dashboard do the same work and write to the same place, so an audit started in the terminal appears in the dashboard under "Past audits".

### What an audit costs

Every audit makes real calls to the Claude model. On the 17-product development store:

| Audit | Cost | Time |
|---|---|---|
| Full, with AI analysis | about USD 0.20 | about 30 seconds |
| Inventory only | about USD 0.07 | about 25 seconds |

Most of the cost is the written analysis, which grows with the number of different issues found, not with the number of products.

### Known issues

- Immediately after `npm install`, `npm test` once failed with `Cannot find native binding`. Running it again passed. If it keeps failing, delete `node_modules` and `package-lock.json`, then run `npm install` again.
- npm warns that the `esbuild` install script is not approved. The tools work regardless.

---

## 2. How to use it

### In the dashboard

1. **Start an audit.** Type what you want checked, for example "Which products are running low or out of stock?", or leave the box empty for a complete report. The Scope list either lets the agent decide from your words or fixes the scope to everything, product content, inventory or SEO. Press **Run audit**.
2. **Watch progress.** The page shows how many products have been read. One audit runs at a time.
3. **Overview.** The health score, a score per category, totals, the issues to fix first and a summary. Click an entry under "Fix these first" to see the affected products.
4. **Issues.** Every issue in a table. Filter by category, severity or issue type, or search by product name or ID. The Export links download the report as CSV, Markdown or JSON.
5. **Product panel.** Click a product name to see all of its issues, with a link to that product in Shopify admin.
6. **Past audits.** Every audit is kept. Click one to open it again.

### Facts and AI text

The dashboard keeps two kinds of content apart:

- **Facts** come from code: the score, every count, product names and IDs, severities, the fix-first order and the "Recommended fix" line.
- **AI text** sits in dashed boxes labelled "Written by AI": the summary and, per issue type, why it matters and how to fix it. The AI text is checked against the facts before it is accepted, but it is advice, not data.

If the AI analysis fails, the report is still complete; it only lacks the dashed boxes.

### The score

The score may look harsh on a new store. On the development store the products category scores 0 because 15 of 17 products have no description, which is a critical issue across almost the whole catalogue. `docs/scoring-methodology.md` explains the calculation. The score is this tool's own measure; it is not a Shopify metric and does not predict sales or search ranking.

### Configuration: `audit.config.json`

Read at the start of each audit, so a change applies to the next audit without a restart. Every value is optional; a missing value takes the default shown. An unknown key or an out-of-range value stops the audit with a message naming the setting.

| Setting | Default | Meaning |
|---|---|---|
| `model` | `claude-opus-5-5` | Claude model the agent uses. |
| `products.minDescriptionLength` | `100` | Descriptions shorter than this many characters are reported as short. |
| `inventory.lowStockThreshold` | `5` | A tracked variant at or below this quantity is low on stock. |
| `inventory.lowStockThresholdByProductType` | `{}` | A different threshold per product type, for example `{ "snowboard": 2 }`. |
| `seo.titleLength` | `30`–`60` | Recommended SEO title length. |
| `seo.descriptionLength` | `70`–`160` | Recommended meta description length. |
| `scoring.severityWeights` | critical `1`, warning `0.4`, info `0.1` | How much each severity lowers the score. |
| `scoring.categoryWeights` | products `0.4`, inventory `0.3`, seo `0.3` | Share of each category in the overall score. Must add up to 1. |
| `scoring.includeInactiveProducts` | `false` | Whether draft and archived products count towards the score. |
| `retrieval.pageSize` | `50` | Products fetched per request. Shopify's maximum is 100. |
| `retrieval.maxPages` | `200` | Safety limit on requests in one audit. |
| `agent.maxTurns` | `60` | Safety limit on the agent's steps in one audit. |

The SEO lengths are guidelines you can change. They are not rules that search engines publish or guarantee.

To try other settings without editing this file, set the `AUDIT_CONFIG` environment variable to another config file's path.

### The store is never changed

Version 1 has no feature that edits products, stock or SEO fields. See [How read-only is enforced](#how-read-only-is-enforced).

---

## 3. How it works

### The idea in one sentence

Code establishes the facts and the AI explains them: product IDs, counts, severities and the score come from deterministic code, and the model writes only the explanations and advice.

### The parts

```
Dashboard (React, in the browser)
      │  HTTP: start an audit, poll its progress, fetch the report
API server (Hono, 127.0.0.1 only)
      │
Agent runner (Claude Agent SDK)
      │ tool calls                          │ tool calls
Shopify connector (existing)          In-process "audit" tools
  store_info, graphql_query             run_health_checks, submit_analysis
      │                                     │
Hooks: check every call, validate     Health check engine, scoring,
and store each page, hide the data    grounding validator
      │                                     │
      └──────────────┬──────────────────────┘
                     ▼
Run store  data/runs/<runId>/   →   Report: JSON, Markdown, CSV
```

`docs/architecture.md` describes each part and how they communicate.

### What happens in one audit

1. **Request.** You ask for an audit in plain language, from the dashboard or the terminal.
2. **Retrieval.** The agent calls the Shopify connector's `graphql_query` tool, one page of products at a time, following the cursor until there are no more pages.
3. **Capture.** A hook validates each page, saves it to the run's folder, and gives the model only a short summary such as "50 products saved, more pages remain". The catalogue never fills the model's context and the model never retypes store data.
4. **Scope and checks.** The agent decides whether you asked about products, inventory, SEO or everything, and calls `run_health_checks` with that scope. Code runs the rules and returns a digest: the score, the totals, and per issue type the count and up to five example products.
5. **Analysis.** The agent writes a summary and, for each issue type, why it matters and how to fix it, and calls `submit_analysis`. A validator rejects the analysis if it names an issue type that was not found, skips one, or mentions a product ID that the findings do not contain. The agent gets the list of problems and up to two more attempts.
6. **Report.** Code assembles `report.json`, `report.md` and `findings.csv`.

If the agent stops early, code still runs the checks on whatever was read, and the run is marked `partial`.

### How read-only is enforced

The Shopify connector also offers write tools (`graphql_mutation`, `theme_publish` and others), and an Agent SDK session can see them. The app blocks them in layers:

1. The session is started with only two MCP servers, the Shopify connector and the app's own tools, and with no built-in tools, so there is no shell, file or web access.
2. Every connector tool except `store_info` and `graphql_query` is removed from the model's view (33 tools on the last run).
3. A hook checks each call before it runs. It refuses any other tool, any query that is not one of the app's two fixed query texts, any attempt to name a different store, and any page request whose cursor is not the one the previous page returned.
4. `graphql_query` itself is a read-only tool on Shopify's side.

If the hook crashes, the call is blocked, not allowed.

The dashboard server has no login, so it accepts connections from this machine only: it listens on 127.0.0.1 and refuses requests that come from a web page on another site.

### Where things are

| Path | Role |
|---|---|
| `audit.config.json` | Your settings. |
| `server/src/config/schema.ts` | Validates the settings and supplies defaults. |
| `server/src/domain.ts` | Shared types: `Product`, `Finding`, `HealthScore`, `RunMeta`, `AiAnalysis`, `Report`. |
| `server/src/shopify/` | The two fixed GraphQL queries, validation of Shopify's answers, and conversion to the app's format. |
| `server/src/agent/runner.ts` | Runs one audit from start to finish. |
| `server/src/agent/systemPrompt.ts` | The agent's instructions. |
| `server/src/agent/toolPolicy.ts` | The allow-list and the list of tools to remove. |
| `server/src/agent/retrieval.ts`, `hooks.ts` | The retrieval rules as plain functions, and their connection to the SDK's hooks. |
| `server/src/agent/auditSteps.ts`, `auditTools.ts` | The check and analysis steps as plain functions, and their exposure to the agent as tools. |
| `server/src/agent/connector.ts` | Finds the signed-in Shopify connector without making a model call. |
| `server/src/checks/` | The 24 rules (`product.ts`, `inventory.ts`, `seo.ts`) and the engine that runs them. |
| `server/src/scoring/score.ts` | The health score and the fix-first order. |
| `server/src/analysis/` | The shape of the AI analysis, the digest it is written from, and the grounding validator. |
| `server/src/report/` | Builds the report and renders Markdown and CSV. |
| `server/src/api/app.ts`, `server/src/index.ts` | The dashboard's HTTP API and the server that runs it. |
| `server/src/cli.ts` | The `npm run audit` command. |
| `server/src/store/runStore.ts` | Reads and writes one folder per audit. |
| `server/src/log/logger.ts` | Writes the run log, removing tokens and secret-named fields first. |
| `server/test/` | Unit tests. `fixtures/products-page-1.json` is a real page captured from the store. |
| `web/src/` | The dashboard: `App.tsx`, `views.tsx`, `api.ts`, `styles.css`. |
| `spike/` | The Phase 1 experiments. |

### Files one audit produces

Each audit gets a folder `data/runs/<runId>/`, which git ignores:

| File | Content |
|---|---|
| `meta.json` | Request, scope, status, timings, product counts, cost, errors. |
| `raw/page-0001.json` … | Each Shopify page exactly as received. |
| `products.json` | Products converted to the app's own format. |
| `findings.json`, `score.json` | Results of the checks. |
| `analysis.json` | The AI's text, present only if it passed validation. |
| `report.json`, `report.md`, `findings.csv` | The finished report. |
| `audit.log.jsonl` | Every step of the run: each tool call and whether it was allowed, each page stored, each analysis attempt, turns and cost. Start here when debugging. |

These folders contain your store's product data. No customer or order data is requested or stored.

### Connected store

Authentic Masala (`authentic-masala.myshopify.com`), a development store with 17 products. The app audits whichever store the connector is signed in to.

### Limits to know about

- **Personal, local use.** The app relies on the Claude Code login on this machine to reach the Shopify connector. Distributing it to others would need API-key authentication and a different Shopify connection.
- **Large catalogues are untested.** The only store available has 17 products. Paging was verified with a page size of 5 (4 pages). Shopify's query-cost limit and rate limits have not been reached, and there is no backoff for them: a failed page is retried once, and after two failures in a row the audit stops and is marked `partial`.
- **No resume.** A partial or interrupted audit cannot be continued; run it again.
- **Products with more than 25 variants** are read only partly and flagged. Fetching the remaining variants is not built.
- **One audit at a time**, and each audit reads the catalogue again. A stored catalogue is not reused for a later audit.
- **Not tested live:** a failed page, a sign-in expiring mid-audit, the page limit, and a refused tool call. These paths are covered by unit tests only.
- **`inventory.total_mismatch`** assumes a product's total inventory equals the sum of its variants' quantities. This is unverified for stores with several locations and could report false positives there.
- **"Active but not published"** relies on the product's publication date. It does not check each sales channel.
- Shopify's bulk export is unavailable to a read-only tool, so catalogues are read page by page.

## More detail

- `docs/architecture.md` – the components and how they communicate.
- `docs/agent-concepts.md` – what an agent, a tool, MCP and a hook are, shown with this project's code.
- `docs/scoring-methodology.md` – how the health score and the fix-first order are calculated.
- `docs/mcp-capabilities.md` – what the Shopify connector can and cannot do.
