import { describe, expect, it } from "vitest";
import {
  BOARD_DONE_COLUMN_ID,
  boardAllowsDrag,
  boardColumnsFor,
  boardDropPatch,
  normalizeBoardGroupBy,
  type BoardGroupContext,
} from "./board";
import type { Task } from "@/types";

const TODAY = "2026-11-02";

function task(id: string, patch: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    description: "",
    notes: "",
    priority: 3,
    status: "pending",
    due_date: null,
    due_time: null,
    end_time: null,
    sort_order: 0,
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
    completed_at: null,
    deleted_at: null,
    parent_id: null,
    repeat_rule: null,
    remind_minutes: null,
    reminder_minutes: [],
    estimated_minutes: null,
    plan_date: null,
    plan_start: null,
    plan_end: null,
    project_id: null,
    my_day_date: null,
    blocked_by_id: null,
    completion_criteria: "",
    energy_level: "medium",
    flexible: 0,
    schedule_locked: 0,
    actual_minutes: 0,
    goal_id: null,
    goal_contribution: 0,
    generated_from_id: null,
    ...patch,
  } as Task;
}

const context: BoardGroupContext = {
  projects: [
    { id: "p-work", name: "工作", archived: 0 } as never,
    { id: "p-old", name: "归档项目", archived: 1 } as never,
  ],
  tags: [
    { id: "t-read", name: "阅读", color: "#000" } as never,
    { id: "t-life", name: "生活", color: "#000" } as never,
  ],
  tagMap: { "multi": ["t-read", "t-life"], "tagged": ["t-read"] },
};

describe("board grouping", () => {
  it("normalizes unknown groupings back to status", () => {
    expect(normalizeBoardGroupBy("energy")).toBe("energy");
    expect(normalizeBoardGroupBy("nope")).toBe("status");
    expect(normalizeBoardGroupBy(null)).toBe("status");
  });

  it("keeps the three status columns", () => {
    const columns = boardColumnsFor(
      [
        task("todo"),
        task("late", { due_date: "2026-10-30" }),
        task("done", { status: "completed", completed_at: TODAY }),
      ],
      "status",
      context,
    );
    expect(columns.map((column) => column.id)).toEqual(["pending", "overdue", "completed"]);
    expect(columns[1].tasks.map((item) => item.id)).toEqual(["late"]);
    expect(columns[2].tasks.map((item) => item.id)).toEqual(["done"]);
  });

  it("groups active tasks by priority and appends completed", () => {
    const columns = boardColumnsFor(
      [
        task("p1", { priority: 1 }),
        task("p1-second", { priority: 1, sort_order: 2 }),
        task("p4", { priority: 4 }),
        task("done", { status: "completed", priority: 1 }),
      ],
      "priority",
      context,
    );
    expect(columns.map((column) => column.id)).toEqual(["p1", "p2", "p3", "p4", BOARD_DONE_COLUMN_ID]);
    expect(columns[0].tasks.map((item) => item.id)).toEqual(["p1", "p1-second"]);
    expect(columns[4].tasks.map((item) => item.id)).toEqual(["done"]);
  });

  it("keeps archived-project tasks in their own column", () => {
    const columns = boardColumnsFor(
      [
        task("work", { project_id: "p-work" }),
        task("old", { project_id: "p-old" }),
        task("none"),
      ],
      "project",
      context,
    );
    const work = columns.find((column) => column.id === "project:p-work");
    const archived = columns.find((column) => column.id === "project:p-old");
    const none = columns.find((column) => column.id === "project:none");
    expect(work?.tasks.map((item) => item.id)).toEqual(["work"]);
    expect(archived?.title).toBe("归档项目（已归档）");
    expect(archived?.tasks.map((item) => item.id)).toEqual(["old"]);
    expect(none?.tasks.map((item) => item.id)).toEqual(["none"]);
  });

  it("lists a multi-tag task under each tag and keeps tag grouping read-only", () => {
    const columns = boardColumnsFor(
      [task("multi"), task("untagged")],
      "tag",
      context,
    );
    expect(columns.find((column) => column.id === "tag:t-read")?.tasks.map((item) => item.id)).toEqual(["multi"]);
    expect(columns.find((column) => column.id === "tag:t-life")?.tasks.map((item) => item.id)).toEqual(["multi"]);
    expect(columns.find((column) => column.id === "tag:none")?.tasks.map((item) => item.id)).toEqual(["untagged"]);
    expect(boardAllowsDrag("tag")).toBe(false);
    expect(boardAllowsDrag("priority")).toBe(true);
  });
});

describe("board drop patches", () => {
  it("maps status columns, including the overdue shortcut", () => {
    expect(boardDropPatch("status", "pending", TODAY)).toEqual({ status: "pending" });
    expect(boardDropPatch("status", "overdue", TODAY)).toEqual({
      status: "pending",
      due_date: "2026-11-01",
    });
    expect(boardDropPatch("status", "completed", TODAY)).toEqual({ status: "completed" });
  });

  it("maps grouping columns back to task fields and reopens completed work", () => {
    expect(boardDropPatch("priority", "p2", TODAY)).toEqual({ priority: 2, status: "pending" });
    expect(boardDropPatch("project", "project:p-work", TODAY)).toEqual({
      project_id: "p-work",
      status: "pending",
    });
    expect(boardDropPatch("project", "project:none", TODAY)).toEqual({
      project_id: null,
      status: "pending",
    });
    expect(boardDropPatch("energy", "energy:high", TODAY)).toEqual({
      energy_level: "high",
      status: "pending",
    });
    expect(boardDropPatch("energy", "done", TODAY)).toEqual({ status: "completed" });
  });

  it("rejects drops that do not describe an editable field", () => {
    expect(boardDropPatch("tag", "tag:t-read", TODAY)).toBeNull();
    expect(boardDropPatch("status", "unknown", TODAY)).toBeNull();
  });
});
