import type { AuditScope, Report, RunMeta } from "../../server/src/domain";

export type { AuditScope, Category, CheckSummary, Finding, Report, RunMeta, Severity } from "../../server/src/domain";

export interface ServerStatus {
  activeRunId: string | null;
  starting: boolean;
  model: string | null;
  configError: string | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError("The dashboard server is not responding. Start it with `npm run dashboard`.", 0);
  }
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) throw new ApiError(body?.error ?? `The request failed (${response.status}).`, response.status);
  return body as T;
}

export const getStatus = () => call<ServerStatus>("/api/status");
export const listRuns = () => call<RunMeta[]>("/api/runs");
export const getRun = (runId: string) => call<RunMeta>(`/api/runs/${runId}`);
export const getReport = (runId: string) => call<Report>(`/api/runs/${runId}/report`);
export const exportUrl = (runId: string, format: "json" | "csv" | "md") => `/api/runs/${runId}/export/${format}`;

export const startAudit = (input: { request?: string; scope?: AuditScope }) =>
  call<{ runId: string }>("/api/audits", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
