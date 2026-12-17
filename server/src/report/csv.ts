import type { Report } from "../domain.js";

const COLUMNS = [
  "severity",
  "category",
  "check_id",
  "check",
  "product_title",
  "product_id",
  "variant_title",
  "variant_id",
  "issue",
  "recommended_fix",
] as const;

/**
 * Quotes one cell. A cell that starts with =, +, - or @ would be run as a
 * formula by spreadsheet programs, and product titles come from the store, so
 * such cells are prefixed with an apostrophe to keep them as text.
 */
export function csvCell(value: string | null): string {
  let text = value ?? "";
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** One row per finding, for spreadsheets. */
export function renderCsv(report: Report): string {
  const titles = new Map(report.priorities.map((entry) => [entry.checkId, entry.title]));
  const rows = report.findings.map((finding) =>
    [
      finding.severity,
      finding.category,
      finding.checkId,
      titles.get(finding.checkId) ?? finding.checkId,
      finding.productTitle,
      finding.productId,
      finding.variantTitle,
      finding.variantId,
      finding.message,
      finding.recommendation,
    ]
      .map(csvCell)
      .join(","),
  );
  // The byte-order mark makes Excel read the file as UTF-8.
  return `﻿${[COLUMNS.join(","), ...rows].join("\r\n")}\r\n`;
}
