import { describe, expect, it } from "vitest";
import type { Task } from "@/types";
import { buildTaskCalendarIcs } from "./calendarSubscription";
import { parseIcsEvents } from "./calendarEvents";

describe("task calendar export", () => {
  it("exports separate planned time and deadline events with escaped titles", () => {
    const task = { id: "abc", title: "写报告,复盘", plan_date: "2026-11-03", plan_start: "09:00", plan_end: "10:00", due_date: "2026-11-05", status: "pending", parent_id: null, deleted_at: null } as Task;
    const ics = buildTaskCalendarIcs([task], new Date("2026-11-02T00:00:00Z"));
    expect(ics).toContain("SUMMARY:写报告\\,复盘");
    expect(ics).toContain("DTSTART:20261103T090000");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261105");
    expect(parseIcsEvents(ics)).toHaveLength(2);
  });
});
