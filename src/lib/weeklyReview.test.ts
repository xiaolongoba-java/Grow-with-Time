import { describe, expect, it } from "vitest";
import type { Task } from "@/types";
import { weeklyReviewStats } from "./weeklyReview";

const task = (id: string, patch: Partial<Task>): Task => ({
  id, title: id, description: "", notes: "", priority: 3, status: "pending",
  due_date: null, due_time: null, end_time: null, plan_date: null, plan_start: null, plan_end: null,
  sort_order: 0, created_at: "2026-10-01T10:00:00+08:00", updated_at: "2026-10-01T10:00:00+08:00",
  completed_at: null, deleted_at: null, parent_id: null, repeat_rule: null, remind_minutes: null,
  reminder_minutes: [], estimated_minutes: null, project_id: null, my_day_date: null,
  blocked_by_id: null, completion_criteria: "", energy_level: "medium", flexible: 1, schedule_locked: 0,
  actual_minutes: 0, goal_id: null, goal_contribution: 1, generated_from_id: null, ...patch,
});

describe("weekly review", () => {
  it("uses only current-week work for completion, lateness and peak hour", () => {
    const result = weeklyReviewStats([
      task("old", { status: "completed", due_date: "2026-10-01", completed_at: "2026-10-05T09:00:00+08:00" }),
      task("done", { status: "completed", due_date: "2026-11-02", completed_at: new Date(2026, 10, 2, 15).toISOString() }),
      task("open", { due_date: "2026-11-03" }),
    ], "2026-11-03");
    expect(result.completedCount).toBe(1);
    expect(result.rate).toBe(50);
    expect(result.delayRate).toBe(0);
    expect(result.peakHour).toBe(15);
  });
});
