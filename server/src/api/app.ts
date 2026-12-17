import { readFile } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { ConnectorError } from "../agent/connector.js";
import { DEFAULT_REQUEST, type AuditInput, type AuditResult } from "../agent/runner.js";
import type { AuditConfig } from "../config/schema.js";
import type { RunMeta } from "../domain.js";
import { RunStoreError, type RunFile, type RunStore } from "../store/runStore.js";

export interface AppDeps {
  store: RunStore;
  /** Read for each audit, so edits to audit.config.json apply without a restart. */
  loadConfig: () => AuditConfig;
  runAudit: (input: AuditInput) => Promise<AuditResult>;
  /** Folder with the built dashboard. Leave out to serve the API only. */
  webDir?: string;
}

const startSchema = z.strictObject({
  request: z.string().trim().max(500).optional(),
  scope: z.enum(["full", "products", "inventory", "seo"]).optional(),
});

const EXPORTS: Record<string, { file: RunFile; type: string; extension: string }> = {
  json: { file: "report.json", type: "application/json; charset=utf-8", extension: "json" },
  csv: { file: "findings.csv", type: "text/csv; charset=utf-8", extension: "csv" },
  md: { file: "report.md", type: "text/markdown; charset=utf-8", extension: "md" },
};

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

const isLocalHost = (host: string | undefined): boolean => {
  if (!host) return false;
  const name = host.replace(/:\d+$/, "");
  return name === "localhost" || name === "127.0.0.1" || name === "[::1]";
};

/**
 * The dashboard's HTTP API. It has no login, so it is meant to be reached
 * from this machine only: the server binds to 127.0.0.1, and every request
 * must name a local host and, if it comes from a web page, a local origin.
 * That stops another website open in the browser from starting audits.
 */
export function createApp({ store, loadConfig, runAudit, webDir }: AppDeps): Hono {
  const app = new Hono();
  let activeRunId: string | null = null;
  let starting = false;

  app.use("*", async (c, next) => {
    if (!isLocalHost(c.req.header("host"))) return c.json({ error: "This server accepts local requests only." }, 403);
    const origin = c.req.header("origin");
    if (origin) {
      let originHost: string | undefined;
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = undefined;
      }
      if (!isLocalHost(originHost)) return c.json({ error: "This server accepts local requests only." }, 403);
    }
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof RunStoreError) {
      const notFound = error.message.startsWith("Not found");
      return c.json({ error: notFound ? "That audit or file does not exist." : error.message }, notFound ? 404 : 400);
    }
    console.error(error);
    return c.json({ error: "The server hit an unexpected problem. See its console output." }, 500);
  });

  app.get("/api/status", (c) => {
    let model: string | null = null;
    let configError: string | null = null;
    try {
      model = loadConfig().model;
    } catch (error) {
      configError = (error as Error).message;
    }
    return c.json({ activeRunId, starting, model, configError });
  });

  app.get("/api/runs", (c) => c.json(store.listRuns()));

  app.get("/api/runs/:runId", (c) => c.json(store.getMeta(c.req.param("runId"))));

  app.get("/api/runs/:runId/report", (c) => {
    const runId = c.req.param("runId");
    store.getMeta(runId);
    if (!store.has(runId, "report.json")) return c.json({ error: "This audit has no report." }, 404);
    return c.body(store.readText(runId, "report.json"), 200, { "content-type": "application/json; charset=utf-8" });
  });

  app.get("/api/runs/:runId/export/:format", (c) => {
    const runId = c.req.param("runId");
    const format = EXPORTS[c.req.param("format")];
    if (!format) return c.json({ error: "Export format must be json, csv or md." }, 400);
    store.getMeta(runId);
    if (!store.has(runId, format.file)) return c.json({ error: "This audit has no report to export." }, 404);
    return c.body(store.readText(runId, format.file), 200, {
      "content-type": format.type,
      "content-disposition": `attachment; filename="store-health-${runId}.${format.extension}"`,
    });
  });

  app.post("/api/audits", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Send the audit request as JSON." }, 400);
    }
    const parsed = startSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "The request text is limited to 500 characters and the scope to full, products, inventory or seo." }, 400);

    if (activeRunId !== null || starting) {
      return c.json({ error: "An audit is already running. Wait for it to finish.", runId: activeRunId }, 409);
    }

    let config: AuditConfig;
    try {
      config = loadConfig();
    } catch (error) {
      return c.json({ error: (error as Error).message }, 400);
    }

    const { scope } = parsed.data;
    const request = parsed.data.request || (scope ? `Run a ${scope} audit of my store.` : DEFAULT_REQUEST);

    // The audit keeps running after this request is answered. The response is
    // sent as soon as the run exists, or as soon as it fails to start.
    starting = true;
    const created = new Promise<RunMeta>((resolve, reject) => {
      runAudit({
        request,
        ...(scope ? { scope } : {}),
        config,
        store,
        onRunCreated: (meta) => {
          activeRunId = meta.runId;
          resolve(meta);
        },
      })
        .catch((error: unknown) => {
          reject(error);
          // A failure after the run was created is recorded on the run itself.
          if (activeRunId !== null) {
            const failed = store.getMeta(activeRunId);
            store.updateMeta(activeRunId, {
              status: "failed",
              finishedAt: new Date().toISOString(),
              errors: [...failed.errors, `The audit stopped unexpectedly: ${(error as Error).message}`],
            });
          }
        })
        .finally(() => {
          activeRunId = null;
          starting = false;
        });
    });

    try {
      const meta = await created;
      return c.json({ runId: meta.runId }, 202);
    } catch (error) {
      if (error instanceof ConnectorError) return c.json({ error: error.message }, 503);
      return c.json({ error: `The audit could not start: ${(error as Error).message}` }, 500);
    }
  });

  app.all("/api/*", (c) => c.json({ error: "No such endpoint." }, 404));

  if (webDir) {
    const root = path.resolve(webDir);
    app.get("*", async (c) => {
      const requested = decodeURIComponent(new URL(c.req.url).pathname);
      let file = path.resolve(root, `.${requested}`);
      // Anything that is not a file inside the dashboard folder gets the app shell.
      if (!file.startsWith(root + path.sep) || path.extname(file) === "") file = path.join(root, "index.html");
      try {
        const body = await readFile(file);
        return c.body(body, 200, {
          "content-type": CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
        });
      } catch {
        return c.text("The dashboard has not been built. Run `npm run dashboard`.", 404);
      }
    });
  }

  return app;
}

/** Runs left as "running" belong to a server that has since stopped; they will never finish. */
export function closeInterruptedRuns(store: RunStore): number {
  let closed = 0;
  for (const run of store.listRuns()) {
    if (run.status !== "running") continue;
    store.updateMeta(run.runId, {
      status: run.productsFetched > 0 ? "partial" : "failed",
      finishedAt: new Date().toISOString(),
      errors: [...run.errors, "The audit was interrupted before it finished."],
    });
    closed += 1;
  }
  return closed;
}
