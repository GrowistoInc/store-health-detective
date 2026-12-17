import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogger, redact } from "../src/log/logger.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "health-log-"));
  file = path.join(dir, "nested", "audit.log.jsonl");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const lines = (): Array<Record<string, unknown>> =>
  readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe("logger", () => {
  it("appends one JSON object per line with time, level and event", () => {
    const log = createLogger(file);
    log.info("run.started", { runId: "r1" });
    log.error("page.failed", { page: 3 });

    const entries = lines();
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ level: "info", event: "run.started", runId: "r1" });
    expect(entries[1]).toMatchObject({ level: "error", event: "page.failed", page: 3 });
    expect(typeof entries[0]?.time).toBe("string");
  });

  it("never writes the value of a secret-named field", () => {
    createLogger(file).info("tool.call", {
      headers: { Authorization: "Bearer abcdefghijklmnop", accept: "application/json" },
      apiKey: "plain-value",
      access_token: "plain-value",
    });
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("abcdefghijklmnop");
    expect(text).not.toContain("plain-value");
    expect(text).toContain("application/json");
  });
});

describe("redact", () => {
  it.each([
    ["a bearer token", "request failed: Bearer abcdefghijklmnop1234"],
    ["a Shopify access token", "used shpat_0123456789abcdef0123"],
    ["an Anthropic key", "key sk-ant-api03-abcdefghijkl"],
    ["a JWT", "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop"],
  ])("removes %s from inside a string", (_label, text) => {
    const result = redact(text) as string;
    expect(result).toContain("[REDACTED]");
    expect(result.length).toBeLessThan(text.length);
  });

  it("leaves ordinary values unchanged", () => {
    const value = { product: "gid://shopify/Product/1", count: 17, ok: true, none: null, tags: ["a", "b"] };
    expect(redact(value)).toEqual(value);
  });

  it("reduces an Error to its name and message", () => {
    expect(redact(new TypeError("bad Bearer abcdefghijklmnop"))).toEqual({
      name: "TypeError",
      message: "bad [REDACTED]",
    });
  });

  it("does not mutate its input", () => {
    const input = { token: "keep-me" };
    redact(input);
    expect(input.token).toBe("keep-me");
  });
});
