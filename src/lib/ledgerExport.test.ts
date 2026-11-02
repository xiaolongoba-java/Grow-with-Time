import { describe, expect, it } from "vitest";
import { buildLedgerCsv } from "./ledgerExport";
import type { LedgerTransaction } from "@/lib/db/ledger";

describe("ledger CSV", () => {
  it("preserves cents and neutralizes spreadsheet formulas in user text", () => {
    const row = {
      id: 7, type: "expense", amount_cents: 1250, date: "2026-11-02",
      category_name: "餐饮", account_name: "现金", note: '=HYPERLINK("bad")',
      tags: [{ id: 1, name: "家用", color: "#fff" }], created_at: "2026-11-02T00:00:00Z",
    } as LedgerTransaction;
    const csv = buildLedgerCsv([row]);
    expect(csv).toContain('"12.50"');
    expect(csv).toContain('"\'=HYPERLINK(""bad"")"');
    expect(csv.startsWith("\uFEFFid,type,amount_yuan")).toBe(true);
  });
});
