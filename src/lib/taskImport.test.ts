import { describe, expect, it } from "vitest";
import { guessTaskCsvMapping, parseCsvTable, prepareTaskImport } from "./taskImport";

describe("CSV task import preview", () => {
  it("parses quoted commas, newlines and BOM, then detects columns", () => {
    const rows = parseCsvTable('\uFEFFTask Name,Due Date,Description\r\n"写报告,复盘",2026-11-03,"第一行\n第二行"\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual(["写报告,复盘", "2026-11-03", "第一行\n第二行"]);
    expect(guessTaskCsvMapping(rows[0])).toMatchObject({ title: 0, due_date: 1, description: 2 });
  });
  it("previews duplicates and invalid dates before any write", () => {
    const rows = parseCsvTable("title,due_date,status\nA,2026-11-03,done\nB,2026-02-30,pending\nA,2026-11-03,pending");
    const preview = prepareTaskImport(rows, guessTaskCsvMapping(rows[0]), [], "skip");
    expect(preview.candidates).toHaveLength(1);
    expect(preview.candidates[0].completed).toBe(true);
    expect(preview.duplicates).toBe(1);
    expect(preview.invalid).toHaveLength(1);
  });
});
