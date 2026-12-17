import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

const REDACTED = "[REDACTED]";

/** Field names whose values are never written. */
const SECRET_KEY = /authorization|token|secret|password|passwd|api[-_]?key|cookie|credential/i;

/** Secret-looking text inside otherwise harmless strings, such as an error message. */
const SECRET_VALUES: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g,
  /\bshp(?:at|ca|pa|ss|ua)_[A-Za-z0-9]{8,}/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

/** Returns a copy of `value` that is safe to write to a log. */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return SECRET_VALUES.reduce((text, pattern) => text.replace(pattern, REDACTED), value);
  }
  if (value === null || typeof value !== "object") return value;
  if (depth > 6) return "[TRUNCATED]";
  if (value instanceof Error) {
    return { name: value.name, message: redact(value.message, depth + 1) };
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));

  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = SECRET_KEY.test(key) ? REDACTED : redact(item, depth + 1);
  }
  return output;
}

/** A logger that appends one JSON object per line to `filePath`. */
export function createLogger(filePath: string): Logger {
  mkdirSync(path.dirname(filePath), { recursive: true });

  const write = (level: LogLevel, event: string, fields: LogFields = {}): void => {
    const entry = { time: new Date().toISOString(), level, event, ...(redact(fields) as LogFields) };
    appendFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");
  };

  return {
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
  };
}
