import { useMemo, useState } from "react";
import { useAppStore } from "@/store/app";
import { emitDataChanged } from "@/lib/widgetRefresh";
import { guessTaskCsvMapping, importTaskCsv, parseCsvTable, prepareTaskImport,
  type CsvTaskField, type CsvTaskMapping } from "@/lib/taskImport";

const FIELDS: { id: CsvTaskField; label: string }[] = [
  { id: "title", label: "任务标题" }, { id: "description", label: "描述" },
  { id: "due_date", label: "截止日期" }, { id: "plan_date", label: "计划日期" },
  { id: "priority", label: "优先级" }, { id: "status", label: "状态" },
];

export function TaskImportDialog({ onClose }: { onClose: () => void }) {
  const tasks = useAppStore((state) => state.tasks);
  const refreshAll = useAppStore((state) => state.refreshAll);
  const setToast = useAppStore((state) => state.setToast);
  const [fileName, setFileName] = useState("");
  const [table, setTable] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<CsvTaskMapping>(() => guessTaskCsvMapping([]));
  const [duplicateMode, setDuplicateMode] = useState<"skip" | "keep">("skip");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const headers = table[0] ?? [];
  const preview = useMemo(() => table.length > 1
    ? prepareTaskImport(table, mapping, tasks.filter((task) => !task.deleted_at), duplicateMode)
    : null, [table, mapping, tasks, duplicateMode]);

  const readFile = async (file?: File) => {
    if (!file) return;
    setError("");
    if (file.size > 5_000_000) { setError("CSV 文件不能超过 5 MB"); return; }
    try {
      const parsed = parseCsvTable(await file.text());
      if (parsed.length < 2) throw new Error("CSV 至少需要标题行和一条任务");
      if (parsed.length > 2001) throw new Error("单次最多导入 2000 条任务");
      setTable(parsed); setMapping(guessTaskCsvMapping(parsed[0])); setFileName(file.name);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "文件读取失败"); }
  };

  const commit = async () => {
    if (!preview || mapping.title < 0 || preview.invalid.length || !preview.candidates.length) return;
    setBusy(true); setError("");
    try {
      const result = await importTaskCsv(table, mapping, duplicateMode);
      await refreshAll(); await emitDataChanged("task");
      setToast(`导入 ${result.candidates.length} 条任务，跳过 ${result.duplicates} 条重复项`);
      onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "导入失败"); }
    finally { setBusy(false); }
  };

  return <div className="modal-backdrop" onMouseDown={onClose}><section className="task-import-dialog" role="dialog" aria-modal="true" aria-label="从 CSV 导入任务" onMouseDown={(event) => event.stopPropagation()}>
    <header><div><small>迁移任务</small><h3>从 CSV 导入</h3></div><button type="button" className="btn-ghost" onClick={onClose}>关闭</button></header>
    <p>支持从其他待办工具导出的 CSV 或制表符文件。导入前可检查列映射和重复项；历史已完成任务的完成时间会记为导入时刻。</p>
    <label className="task-import-file">选择文件<input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={(event) => void readFile(event.target.files?.[0])} /></label>
    {fileName ? <strong>{fileName} · {table.length - 1} 行</strong> : null}
    {headers.length ? <><div className="task-import-mapping">{FIELDS.map(({ id, label }) => <label key={id}>{label}<select className="field" value={mapping[id]} onChange={(event) => setMapping((current) => ({ ...current, [id]: Number(event.target.value) }))}><option value={-1}>不导入</option>{headers.map((header, index) => <option key={index} value={index}>{header || `第 ${index + 1} 列`}</option>)}</select></label>)}</div>
      <label className="task-import-duplicate">重复项<select className="field" value={duplicateMode} onChange={(event) => setDuplicateMode(event.target.value as "skip" | "keep")}><option value="skip">同标题和截止日期时跳过</option><option value="keep">全部导入</option></select></label>
      {preview ? <div className="task-import-preview"><strong>预览：将导入 {preview.candidates.length} 条 · 重复 {preview.duplicates} 条 · 无效 {preview.invalid.length} 条</strong>{preview.invalid.slice(0, 5).map((message) => <p className="task-import-error" key={message}>{message}</p>)}<ul>{preview.candidates.slice(0, 8).map((item) => <li key={item.row}><span>{item.draft.title}</span><small>{item.draft.due_date ? `截止 ${item.draft.due_date}` : "无截止日期"}{item.completed ? " · 已完成" : ""}</small></li>)}</ul></div> : null}
    </> : null}
    {error ? <p className="task-import-error" role="alert">{error}</p> : null}
    <footer><button type="button" className="btn-ghost" onClick={onClose}>取消</button><button type="button" className="btn-primary" disabled={busy || !preview?.candidates.length || Boolean(preview.invalid.length) || mapping.title < 0} onClick={() => void commit()}>{busy ? "导入中…" : `确认导入 ${preview?.candidates.length ?? 0} 条`}</button></footer>
  </section></div>;
}
