import { describe, expect, it } from "vitest";
import {
  findFirstAvailableTimeSlot,
  buildTaskDeferredUpdate,
  buildDeferredDateUpdate,
  findTimeConflictIds,
  parseReminderMinutes,
  pendingEstimatedMinutes,
  summarizeDayCapacity,
  suggestDaySchedule,
} from "./planning";
import type { Task } from "@/types";

const task = (patch: Partial<Task>): Task =>
  ({
    id: crypto.randomUUID(),
    status: "pending",
    due_time: null,
    end_time: null,
    estimated_minutes: null,
    ...patch,
  }) as Task;

describe("planning helpers", () => {
  it("normalizes multiple reminder values", () => {
    expect(parseReminderMinutes("10, 30，10 60")).toEqual([60, 30, 10]);
  });

  it("sums pending estimates only", () => {
    expect(
      pendingEstimatedMinutes([
        task({ estimated_minutes: 30 }),
        task({ estimated_minutes: 45 }),
        task({ status: "completed", estimated_minutes: 90 }),
      ]),
    ).toBe(75);
  });

  it("marks incomplete estimates separately from an overloaded day", () => {
    const summary = summarizeDayCapacity([
      task({ estimated_minutes: 300 }),
      task({ estimated_minutes: 240 }),
      task({ estimated_minutes: null }),
      task({ status: "completed", estimated_minutes: 90 }),
    ]);
    expect(summary).toMatchObject({ plannedMinutes: 540, unknownCount: 1, percent: 113, overCapacity: true });
  });

  it("chooses the first gap between existing tasks", () => {
    const slot = findFirstAvailableTimeSlot(
      [
        task({ due_date: "2026-08-05", due_time: "09:00", end_time: "10:00" }),
        task({ due_date: "2026-08-05", due_time: "11:00", end_time: "12:00" }),
      ],
      "2026-08-05",
      60,
      9 * 60,
    );
    expect(slot).toEqual({ start: "10:00", end: "11:00" });
  });

  it("does not occupy today with a time block on a different date", () => {
    const slot = findFirstAvailableTimeSlot(
      [
        task({
          due_date: "2026-08-10",
          my_day_date: "2026-08-05",
          due_time: "09:00",
          end_time: "10:00",
        }),
      ],
      "2026-08-05",
      60,
      9 * 60,
    );
    expect(slot).toEqual({ start: "09:00", end: "10:00" });
  });

  it("ignores completed tasks when choosing a free time", () => {
    const slot = findFirstAvailableTimeSlot(
      [task({ status: "completed", due_date: "2026-08-05", due_time: "09:00", end_time: "10:00" })],
      "2026-08-05",
      60,
      9 * 60,
    );
    expect(slot).toEqual({ start: "09:00", end: "10:00" });
  });

  it("keeps My Day planning separate from the task due date", () => {
    expect(buildDeferredDateUpdate("myday", "2026-07-31")).toEqual({
      my_day_date: "2026-07-31",
    });
    expect(buildDeferredDateUpdate("due", "2026-07-31")).toEqual({
      due_date: "2026-07-31",
    });
  });

  it("defers the plan while preserving the deadline", () => {
    expect(
      buildTaskDeferredUpdate(
        { my_day_date: "2026-08-05", due_date: "2026-08-05" },
        "2026-08-05",
        "2026-08-06",
        "2026-08-05",
      ),
    ).toEqual({ my_day_date: "2026-08-06" });
    expect(
      buildTaskDeferredUpdate(
        { my_day_date: null, due_date: "2026-08-04" },
        "2026-08-05",
        "2026-08-06",
        "2026-08-05",
      ),
    ).toEqual({ my_day_date: "2026-08-06" });
    expect(
      buildTaskDeferredUpdate(
        { my_day_date: "2026-08-05", due_date: null },
        "2026-08-05",
        "2026-08-06",
        "2026-08-05",
      ),
    ).toEqual({ my_day_date: "2026-08-06" });
  });

  it("finds overlapping tasks but not adjacent tasks", () => {
    const first = task({ id: "a", plan_date: "2026-08-05", plan_start: "09:00", plan_end: "10:00" });
    const overlap = task({ id: "b", plan_date: "2026-08-05", plan_start: "09:30", plan_end: "10:30" });
    const adjacent = task({ id: "c", plan_date: "2026-08-05", plan_start: "10:30", plan_end: "11:00" });
    expect([...findTimeConflictIds([first, overlap, adjacent])].sort()).toEqual([
      "a",
      "b",
    ]);
  });

  it("schedules flexible tasks around fixed events", () => {
    const fixed = task({
      id: "fixed",
      flexible: 0,
      plan_date: "2026-08-05",
      plan_start: "09:30",
      plan_end: "10:30",
    });
    const flexible = task({
      id: "flex",
      flexible: 1,
      estimated_minutes: 60,
      priority: 1,
      energy_level: "high",
    });
    expect(suggestDaySchedule([fixed, flexible], 9 * 60, 12 * 60)).toEqual([
      { taskId: "flex", start: "10:30", end: "11:30" },
    ]);
  });
});
