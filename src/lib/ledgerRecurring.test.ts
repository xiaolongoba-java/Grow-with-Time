import { describe, expect, it } from "vitest";
import { nextRecurringDate } from "./db/ledgerRecurring";

describe("ledger recurring dates", () => {
  it("keeps the original monthly anchor after a short month", () => {
    expect(nextRecurringDate("2027-01-31", "monthly", 31)).toBe("2027-02-28");
    expect(nextRecurringDate("2027-02-28", "monthly", 31)).toBe("2027-03-31");
  });
  it("adds weekly dates across year boundaries", () => {
    expect(nextRecurringDate("2026-12-30", "weekly", 30)).toBe("2027-01-06");
  });
});
