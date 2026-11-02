import type { LedgerTransaction } from "@/lib/db/ledger";

function csvCell(value: string | number | null | undefined): string {
  const raw = value == null ? "" : String(value);
  const safe = /^[\s]*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Export the selected, active ledger records as a UTF-8 CSV with stable columns. */
export function buildLedgerCsv(rows: LedgerTransaction[]): string {
  const header = "id,type,amount_yuan,date,category,account,note,tags,created_at";
  const lines = rows.map((row) => [
    row.id,
    row.type,
    (row.amount_cents / 100).toFixed(2),
    row.date,
    row.category_name,
    row.account_name,
    row.note,
    row.tags.map((tag) => tag.name).join("|"),
    row.created_at,
  ].map(csvCell).join(","));
  return `\uFEFF${[header, ...lines].join("\r\n")}\r\n`;
}
