import type { BoardGroupBy, Project, Tag, Task } from "@/types";
import { priorityLabel } from "@/lib/dates";
import { boardColumns, isActiveTask, sortTasks } from "@/lib/tasks";

/** Grouping choices offered by the board toolbar, in display order. */
export const BOARD_GROUP_OPTIONS: { id: BoardGroupBy; label: string }[] = [
  { id: "status", label: "状态" },
  { id: "priority", label: "优先级" },
  { id: "project", label: "项目" },
  { id: "energy", label: "精力" },
  { id: "tag", label: "标签" },
];

/** Trailing column shared by every non-status grouping. */
export const BOARD_DONE_COLUMN_ID = "done";

const ENERGY_COLUMNS = [
  { id: "high", label: "高精力" },
  { id: "medium", label: "中精力" },
  { id: "low", label: "低精力" },
] as const;

export type BoardColumn = {
  id: string;
  title: string;
  tasks: Task[];
};

export type BoardGroupContext = {
  projects: Project[];
  tags: Tag[];
  /** task id -> tag ids */
  tagMap: Record<string, string[]>;
};

export function normalizeBoardGroupBy(value: string | null | undefined): BoardGroupBy {
  return BOARD_GROUP_OPTIONS.some((option) => option.id === value)
    ? (value as BoardGroupBy)
    : "status";
}

function roots(tasks: Task[]): Task[] {
  return sortTasks(tasks.filter((task) => !task.parent_id));
}

/**
 * Build board columns for the selected grouping. Status keeps the original
 * three columns; every other grouping lists active tasks plus a trailing
 * "已完成" column so completed work stays reachable.
 */
export function boardColumnsFor(
  tasks: Task[],
  groupBy: BoardGroupBy,
  context: BoardGroupContext,
): BoardColumn[] {
  const sorted = roots(tasks);

  if (groupBy === "status") {
    const columns = boardColumns(sorted);
    return [
      { id: "pending", title: "进行中", tasks: columns.pending },
      { id: "overdue", title: "已过期", tasks: columns.overdue },
      { id: "completed", title: "已完成", tasks: columns.completed },
    ];
  }

  const active = sorted.filter(isActiveTask);
  const completed = sorted.filter((task) => task.status === "completed");
  const columns: BoardColumn[] = [];

  if (groupBy === "priority") {
    for (const priority of [1, 2, 3, 4] as const) {
      columns.push({
        id: `p${priority}`,
        title: priorityLabel(priority),
        tasks: active.filter((task) => task.priority === priority),
      });
    }
  } else if (groupBy === "project") {
    const projects = [...context.projects]
      .sort((a, b) => Number(Boolean(a.archived)) - Number(Boolean(b.archived)) || a.name.localeCompare(b.name, "zh"));
    const known = new Set(projects.map((project) => project.id));
    for (const project of projects) {
      columns.push({
        id: `project:${project.id}`,
        title: project.archived ? `${project.name}（已归档）` : project.name,
        tasks: active.filter((task) => task.project_id === project.id),
      });
    }
    columns.push({
      id: "project:none",
      title: "无项目",
      tasks: active.filter((task) => !task.project_id || !known.has(task.project_id)),
    });
  } else if (groupBy === "energy") {
    for (const level of ENERGY_COLUMNS) {
      columns.push({
        id: `energy:${level.id}`,
        title: level.label,
        tasks: active.filter((task) => task.energy_level === level.id),
      });
    }
  } else {
    const tags = [...context.tags].sort((a, b) => a.name.localeCompare(b.name, "zh"));
    for (const tag of tags) {
      columns.push({
        id: `tag:${tag.id}`,
        title: `#${tag.name}`,
        tasks: active.filter((task) => context.tagMap[task.id]?.includes(tag.id)),
      });
    }
    columns.push({
      id: "tag:none",
      title: "无标签",
      tasks: active.filter((task) => !(context.tagMap[task.id]?.length)),
    });
  }

  columns.push({ id: BOARD_DONE_COLUMN_ID, title: "已完成", tasks: completed });
  return columns;
}

/**
 * Map a drop target back to the task fields it should change.
 * Returns null when the column is not an editable target (tag grouping).
 */
export function boardDropPatch(
  groupBy: BoardGroupBy,
  columnId: string,
  today: string,
): Partial<Task> | null {
  if (columnId === BOARD_DONE_COLUMN_ID || columnId === "completed") {
    return { status: "completed" };
  }
  if (groupBy === "status") {
    if (columnId === "pending") return { status: "pending" };
    if (columnId === "overdue") {
      const yesterday = new Date(`${today}T12:00:00`);
      yesterday.setDate(yesterday.getDate() - 1);
      const due = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
      return { status: "pending", due_date: due };
    }
    return null;
  }
  if (groupBy === "priority") {
    const match = /^p([1-4])$/.exec(columnId);
    if (!match) return null;
    return { priority: Number(match[1]) as Task["priority"], status: "pending" };
  }
  if (groupBy === "project") {
    if (columnId === "project:none") return { project_id: null, status: "pending" };
    if (columnId.startsWith("project:")) {
      return { project_id: columnId.slice("project:".length), status: "pending" };
    }
    return null;
  }
  if (groupBy === "energy") {
    const match = /^energy:(low|medium|high)$/.exec(columnId);
    if (!match) return null;
    return { energy_level: match[1] as Task["energy_level"], status: "pending" };
  }
  return null;
}

/** Tag grouping shows one task under every tag, so it is read-only. */
export function boardAllowsDrag(groupBy: BoardGroupBy): boolean {
  return groupBy !== "tag";
}
