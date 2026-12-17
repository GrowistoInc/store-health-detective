import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConnectorError } from "../src/agent/connector.js";
import type { AuditInput, AuditResult } from "../src/agent/runner.js";
import { closeInterruptedRuns, createApp } from "../src/api/app.js";
import { createRunStore, type RunStore } from "../src/store/runStore.js";
import { defaultConfig } from "./helpers.js";

let dir: string;
let store: RunStore;
let app: Hono;
let calls: AuditInput[];
/** Lets a test decide when, and how, the fake audit ends. */
let finish: (error?: Error) => void;
let failBeforeStart: Error | null;

const local = { host: "localhost:8787" };
const get = (url: string, headers: Record<string, string> = local) => app.request(url, { headers });
const post = (body: unknown, headers: Record<string, string> = local) =>
  app.request("/api/audits", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "health-api-"));
  store = createRunStore(dir);
  calls = [];
  failBeforeStart = null;
  finish = () => {};

  // Stands in for the real audit: creates the run, then waits for the test.
  const runAudit = async (input: AuditInput): Promise<AuditResult> => {
    calls.push(input);
    if (failBeforeStart) throw failBeforeStart;
    const meta = input.store.createRun({ scope: input.scope ?? "full", request: input.request });
    input.onRunCreated?.(meta);
    await new Promise<void>((resolve, reject) => {
      finish = (error) => (error ? reject(error) : resolve());
    });
    return { meta: input.store.updateMeta(meta.runId, { status: "completed" }), report: null };
  };

  app = createApp({ store, loadConfig: () => defaultConfig, runAudit });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("reading audits", () => {
  it("lists audits, newest first", async () => {
    const first = store.createRun({ scope: "full", request: "first" });
    await settle();
    const second = store.createRun({ scope: "seo", request: "second" });
    const response = await get("/api/runs");
    expect(response.status).toBe(200);
    expect(((await response.json()) as Array<{ runId: string }>).map((run) => run.runId)).toEqual([
      second.runId,
      first.runId,
    ]);
  });

  it("returns one audit", async () => {
    const run = store.createRun({ scope: "full", request: "hello" });
    expect(await (await get(`/api/runs/${run.runId}`)).json()).toMatchObject({ runId: run.runId, request: "hello" });
  });

  it("answers 404 for an audit that does not exist and 400 for a malformed id", async () => {
    expect((await get("/api/runs/20200101-000000-abcdef")).status).toBe(404);
    expect((await get("/api/runs/not-a-run-id")).status).toBe(400);
    expect((await get("/api/runs/..%2F..%2Fsecrets")).status).toBe(400);
  });

  it("answers 404 for an audit without a report", async () => {
    const run = store.createRun({ scope: "full", request: "" });
    expect((await get(`/api/runs/${run.runId}/report`)).status).toBe(404);
    expect((await get(`/api/runs/${run.runId}/export/csv`)).status).toBe(404);
  });

  it("serves the report and each export as a download", async () => {
    const run = store.createRun({ scope: "full", request: "" });
    store.writeJson(run.runId, "report.json", { findings: [] });
    store.writeText(run.runId, "findings.csv", "severity\r\n");
    store.writeText(run.runId, "report.md", "# Report\n");

    expect(await (await get(`/api/runs/${run.runId}/report`)).json()).toEqual({ findings: [] });

    const csv = await get(`/api/runs/${run.runId}/export/csv`);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toBe(`attachment; filename="store-health-${run.runId}.csv"`);
    expect(await csv.text()).toBe("severity\r\n");

    expect((await get(`/api/runs/${run.runId}/export/md`)).headers.get("content-type")).toContain("text/markdown");
    expect((await get(`/api/runs/${run.runId}/export/json`)).status).toBe(200);
    expect((await get(`/api/runs/${run.runId}/export/pdf`)).status).toBe(400);
  });

  it("answers 404 for an unknown endpoint", async () => {
    expect((await get("/api/nothing")).status).toBe(404);
  });
});

describe("starting an audit", () => {
  it("starts an audit and answers with its id once the run exists", async () => {
    const response = await post({ request: "check my stock levels" });
    const { runId } = (await response.json()) as { runId: string };
    expect(response.status).toBe(202);
    expect(store.getMeta(runId).status).toBe("running");
    expect(calls[0]).toMatchObject({ request: "check my stock levels" });
    expect(calls[0]).not.toHaveProperty("scope");
    expect(await (await get("/api/status")).json()).toMatchObject({ activeRunId: runId });
    finish();
  });

  it("passes a preset scope and supplies a request for it", async () => {
    await post({ scope: "seo" });
    expect(calls[0]).toMatchObject({ scope: "seo", request: "Run a seo audit of my store." });
    finish();
  });

  it("uses the default request when none is given", async () => {
    await post({});
    expect(calls[0]?.request).toBe("Analyse my Shopify store and generate a complete health report.");
    finish();
  });

  it("refuses a second audit while one is running, then allows one after it ends", async () => {
    const first = (await (await post({})).json()) as { runId: string };
    const second = await post({});
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ runId: first.runId });

    finish();
    await settle();
    expect(await (await get("/api/status")).json()).toMatchObject({ activeRunId: null });
    expect((await post({})).status).toBe(202);
    finish();
  });

  it.each([
    ["an unknown scope", { scope: "everything" }],
    ["an unknown field", { request: "x", model: "other" }],
    ["a request that is too long", { request: "x".repeat(501) }],
    ["text that is not JSON", "not json"],
  ])("rejects %s", async (_label, body) => {
    expect((await post(body)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("explains an expired Shopify sign-in and lets the user try again", async () => {
    failBeforeStart = new ConnectorError("The connector needs a new sign-in. Run /mcp.");
    const response = await post({});
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "The connector needs a new sign-in. Run /mcp." });

    failBeforeStart = null;
    await settle();
    expect((await post({})).status).toBe(202);
    finish();
  });

  it("marks the run as failed if the audit crashes after starting", async () => {
    const { runId } = (await (await post({})).json()) as { runId: string };
    finish(new Error("boom"));
    await settle();
    const meta = store.getMeta(runId);
    expect(meta.status).toBe("failed");
    expect(meta.errors.join(" ")).toContain("boom");
    expect(await (await get("/api/status")).json()).toMatchObject({ activeRunId: null });
  });
});

describe("local-only access", () => {
  it.each([
    ["a request addressed to another host", { host: "evil.example" }],
    ["a request with no host", {}],
    ["a page on another site", { host: "localhost:8787", origin: "https://evil.example" }],
    ["a malformed origin", { host: "localhost:8787", origin: "null" }],
  ])("refuses %s", async (_label, headers) => {
    expect((await get("/api/runs", headers)).status).toBe(403);
    expect((await post({}, headers)).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it.each(["localhost:8787", "127.0.0.1:8787", "localhost:5173"])("accepts a local page on %s", async (host) => {
    expect((await get("/api/runs", { host: "localhost:8787", origin: `http://${host}` })).status).toBe(200);
  });
});

describe("interrupted audits", () => {
  it("closes audits left running by a previous server", () => {
    const empty = store.createRun({ scope: "full", request: "" });
    const some = store.createRun({ scope: "full", request: "" });
    store.updateMeta(some.runId, { productsFetched: 5 });
    const done = store.createRun({ scope: "full", request: "" });
    store.updateMeta(done.runId, { status: "completed" });

    expect(closeInterruptedRuns(store)).toBe(2);
    expect(store.getMeta(empty.runId)).toMatchObject({ status: "failed" });
    expect(store.getMeta(some.runId)).toMatchObject({ status: "partial" });
    expect(store.getMeta(some.runId).errors[0]).toContain("interrupted");
    expect(store.getMeta(done.runId).status).toBe("completed");
  });
});
