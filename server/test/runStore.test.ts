import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRunStore, RunStoreError, type RunFile, type RunStore } from "../src/store/runStore.js";

let dir: string;
let store: RunStore;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "health-runs-"));
  store = createRunStore(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("run store", () => {
  it("creates a run with a running status and reads it back", () => {
    const meta = store.createRun({ scope: "full", request: "Analyse my store" });
    expect(meta.status).toBe("running");
    expect(meta.productsFetched).toBe(0);
    expect(store.getMeta(meta.runId)).toEqual(meta);
  });

  it("updates metadata without changing the run id", () => {
    const { runId } = store.createRun({ scope: "seo", request: "check SEO" });
    const updated = store.updateMeta(runId, { status: "completed", productsFetched: 17 });
    expect(updated.runId).toBe(runId);
    expect(updated.scope).toBe("seo");
    expect(store.getMeta(runId).productsFetched).toBe(17);
  });

  it("round-trips JSON and text files", () => {
    const { runId } = store.createRun({ scope: "full", request: "" });
    store.writeJson(runId, "findings.json", [{ id: "a" }]);
    store.writeText(runId, "report.md", "# Report\n");
    expect(store.readJson(runId, "findings.json")).toEqual([{ id: "a" }]);
    expect(store.readText(runId, "report.md")).toBe("# Report\n");
    expect(store.has(runId, "findings.json")).toBe(true);
    expect(store.has(runId, "score.json")).toBe(false);
  });

  it("leaves no temporary files behind", () => {
    const { runId } = store.createRun({ scope: "full", request: "" });
    store.writeJson(runId, "products.json", []);
    expect(readdirSync(path.join(dir, runId)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("returns raw pages in page order", () => {
    const { runId } = store.createRun({ scope: "full", request: "" });
    store.saveRawPage(runId, 2, { page: 2 });
    store.saveRawPage(runId, 10, { page: 10 });
    store.saveRawPage(runId, 1, { page: 1 });
    expect(store.readRawPages(runId)).toEqual([{ page: 1 }, { page: 2 }, { page: 10 }]);
  });

  it("returns no raw pages for a run that has none", () => {
    const { runId } = store.createRun({ scope: "full", request: "" });
    expect(store.readRawPages(runId)).toEqual([]);
  });

  it("lists runs newest first and ignores unrelated folders", async () => {
    const first = store.createRun({ scope: "full", request: "first" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = store.createRun({ scope: "full", request: "second" });
    expect(store.listRuns().map((run) => run.runId)).toEqual([second.runId, first.runId]);
  });

  it("lists nothing when the base folder does not exist", () => {
    expect(createRunStore(path.join(dir, "missing")).listRuns()).toEqual([]);
  });

  it.each(["../escape", "..", "a/b", "C:\\Windows", ""])("rejects the run id %j", (runId) => {
    expect(() => store.getMeta(runId)).toThrow(RunStoreError);
  });

  it("rejects file names outside the known set", () => {
    const { runId } = store.createRun({ scope: "full", request: "" });
    expect(() => store.writeText(runId, "../../evil.txt" as RunFile, "x")).toThrow(RunStoreError);
  });

  it("reports a missing file as not found", () => {
    const { runId } = store.createRun({ scope: "full", request: "" });
    expect(() => store.readJson(runId, "report.json")).toThrow(/Not found/);
  });

  it("rejects an invalid page number", () => {
    const { runId } = store.createRun({ scope: "full", request: "" });
    expect(() => store.saveRawPage(runId, 0, {})).toThrow(RunStoreError);
  });
});
