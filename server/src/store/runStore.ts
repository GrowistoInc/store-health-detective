import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AuditScope, RunMeta } from "../domain.js";

/** The files a run may contain. Nothing else can be written through the store. */
export const RUN_FILES = [
  "meta.json",
  "products.json",
  "findings.json",
  "score.json",
  "analysis.json",
  "report.json",
  "report.md",
  "findings.csv",
] as const;
export type RunFile = (typeof RUN_FILES)[number];

const RUN_ID_PATTERN = /^[0-9]{8}-[0-9]{6}-[a-f0-9]{6}$/;

export class RunStoreError extends Error {
  override readonly name = "RunStoreError";
}

export interface RunStore {
  readonly baseDir: string;
  createRun(input: { scope: AuditScope; request: string }): RunMeta;
  getMeta(runId: string): RunMeta;
  updateMeta(runId: string, patch: Partial<Omit<RunMeta, "runId">>): RunMeta;
  listRuns(): RunMeta[];
  writeJson(runId: string, file: RunFile, data: unknown): void;
  readJson<T>(runId: string, file: RunFile): T;
  writeText(runId: string, file: RunFile, text: string): void;
  readText(runId: string, file: RunFile): string;
  has(runId: string, file: RunFile): boolean;
  /** Stores one raw Shopify page exactly as received. Pages are numbered from 1. */
  saveRawPage(runId: string, pageNumber: number, data: unknown): void;
  readRawPages(runId: string): unknown[];
  /** Path of the run's log file, for the logger. */
  logPath(runId: string): string;
}

export function createRunStore(baseDir: string): RunStore {
  const root = path.resolve(baseDir);

  const runDir = (runId: string): string => {
    // Run ids arrive from URLs, so they are checked before touching the disk.
    if (!RUN_ID_PATTERN.test(runId)) throw new RunStoreError(`Invalid run id: ${runId}`);
    return path.join(root, runId);
  };

  const filePath = (runId: string, file: RunFile): string => {
    if (!RUN_FILES.includes(file)) throw new RunStoreError(`Unknown run file: ${String(file)}`);
    return path.join(runDir(runId), file);
  };

  // Write to a temporary file and rename, so a reader never sees half a file.
  const writeAtomic = (target: string, text: string): void => {
    mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, target);
  };

  const read = (target: string): string => {
    try {
      return readFileSync(target, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new RunStoreError(`Not found: ${path.relative(root, target)}`);
      }
      throw error;
    }
  };

  const store: RunStore = {
    baseDir: root,

    createRun({ scope, request }) {
      const now = new Date();
      const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
      const runId = `${stamp}-${randomBytes(3).toString("hex")}`;
      const meta: RunMeta = {
        runId,
        scope,
        request,
        status: "running",
        startedAt: now.toISOString(),
        finishedAt: null,
        store: null,
        productsExpected: null,
        productsFetched: 0,
        pagesFetched: 0,
        costUsd: null,
        turns: null,
        errors: [],
      };
      store.writeJson(runId, "meta.json", meta);
      return meta;
    },

    getMeta(runId) {
      return store.readJson<RunMeta>(runId, "meta.json");
    },

    updateMeta(runId, patch) {
      const meta: RunMeta = { ...store.getMeta(runId), ...patch, runId };
      store.writeJson(runId, "meta.json", meta);
      return meta;
    },

    listRuns() {
      let entries: string[];
      try {
        entries = readdirSync(root);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
      return entries
        .filter((name) => RUN_ID_PATTERN.test(name) && store.has(name, "meta.json"))
        .map((name) => store.getMeta(name))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },

    writeJson(runId, file, data) {
      writeAtomic(filePath(runId, file), `${JSON.stringify(data, null, 2)}\n`);
    },

    readJson<T>(runId: string, file: RunFile): T {
      return JSON.parse(read(filePath(runId, file))) as T;
    },

    writeText(runId, file, text) {
      writeAtomic(filePath(runId, file), text);
    },

    readText(runId, file) {
      return read(filePath(runId, file));
    },

    has(runId, file) {
      try {
        readFileSync(filePath(runId, file));
        return true;
      } catch {
        return false;
      }
    },

    saveRawPage(runId, pageNumber, data) {
      if (!Number.isInteger(pageNumber) || pageNumber < 1) {
        throw new RunStoreError(`Invalid page number: ${pageNumber}`);
      }
      const name = `page-${String(pageNumber).padStart(4, "0")}.json`;
      writeAtomic(path.join(runDir(runId), "raw", name), `${JSON.stringify(data)}\n`);
    },

    readRawPages(runId) {
      const dir = path.join(runDir(runId), "raw");
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
      return names
        .filter((name) => /^page-\d{4}\.json$/.test(name))
        .sort()
        .map((name) => JSON.parse(readFileSync(path.join(dir, name), "utf8")) as unknown);
    },

    logPath(runId) {
      return path.join(runDir(runId), "audit.log.jsonl");
    },
  };

  return store;
}
