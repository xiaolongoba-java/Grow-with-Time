import { useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { useAppStore } from "@/store/app";
import { todayDateString } from "@/lib/dates";
import { errorMessage } from "@/lib/errors";
import {
  buildTaskExportCsv,
  defaultTaskExportName,
  taskExportRange,
  tasksInExportRange,
  type TaskExportBasis,
  type TaskExportPeriod,
} from "@/lib/taskExport";

const PERIODS: { id: TaskExportPeriod; label: string }[] = [
  { id: "week", label: "本周" },
  { id: "month", label: "本月" },
  { id: "quarter", label: "本季度" },
];

export function TaskExportMenu() {
  const tasks = useAppStore((state) => state.tasks);
  const tags = useAppStore((state) => state.tags);
  const tagMap = useAppStore((state) => state.tagMap);
  const setToast = useAppStore((state) => state.setToast);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState(todayDateString);
  const [basis, setBasis] = useState<TaskExportBasis>("completed");

  const exportPeriod = async (period: TaskExportPeriod) => {
    try {
      const range = taskExportRange(period, anchor);
      const count = tasksInExportRange(tasks, range, basis).length;
      const path = await save({
        defaultPath: defaultTaskExportName(range, basis),
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (!path) return;
      await writeTextFile(path, buildTaskExportCsv(tasks, range, tagMap, tags, basis));
      setOpen(false);
      setToast(`已按${basis === "completed" ? "完成时间" : "计划日期"}导出${range.label} ${count} 条任务`);
    } catch (error) {
      setToast(`导出失败：${errorMessage(error, "请检查日期和文件位置")}`);
    }
  };

  return (
    <div className="task-export-menu">
      <button type="button" className="btn-ghost" onClick={() => setOpen((value) => !value)}>
        导出任务
      </button>
      {open ? (
        <div className="task-export-pop" role="dialog" aria-label="导出任务选项">
          <label className="task-export-field">选择周期内的日期
            <input type="date" value={anchor} onChange={(event) => setAnchor(event.target.value)} />
          </label>
          <label className="task-export-field">导出依据
            <select value={basis} onChange={(event) => setBasis(event.target.value as TaskExportBasis)}>
              <option value="completed">完成时间（写周报／月报）</option>
              <option value="planned">截止或今日计划日期</option>
            </select>
          </label>
          {PERIODS.map((item) => (
            <button key={item.id} type="button" disabled={!anchor} onClick={() => void exportPeriod(item.id)}>
              导出所选{item.id === "week" ? "周" : item.id === "month" ? "月" : "季度"}
              <small>{anchor ? taskExportRange(item.id, anchor).label : "先选择日期"}</small>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
