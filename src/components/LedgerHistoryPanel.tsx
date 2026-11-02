import { useCallback, useEffect, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  fetchLedgerTrash, formatLedgerMoney, restoreLedgerTransaction,
  searchLedgerTransactions, type LedgerAccount, type LedgerCategory,
  type LedgerSearchFilters, type LedgerTransaction,
} from "@/lib/db";
import { buildLedgerCsv } from "@/lib/ledgerExport";
import { errorMessage } from "@/lib/errors";
import { todayDateString } from "@/lib/dates";
import { bindVisibleDataRefresh, emitDataChanged } from "@/lib/widgetRefresh";

type Props = {
  categories: LedgerCategory[];
  accounts: LedgerAccount[];
  maskAmounts: boolean;
  onEdit: (row: LedgerTransaction) => void;
  onChanged: () => Promise<void>;
};

export function LedgerHistoryPanel({ categories, accounts, maskAmounts, onEdit, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"history" | "trash">("history");
  const [filters, setFilters] = useState<LedgerSearchFilters>({});
  const [rows, setRows] = useState<LedgerTransaction[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const data = tab === "trash"
        ? await fetchLedgerTrash()
        : await searchLedgerTransactions(filters);
      if (current === generation.current) setRows(data);
    } catch (cause) {
      if (current === generation.current) setError(errorMessage(cause, "查询失败"));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [filters, tab]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => void load(), 200);
    return () => window.clearTimeout(timer);
  }, [open, load]);
  useEffect(() => open ? bindVisibleDataRefresh(load, { fallbackMs: 60_000 }) : undefined, [open, load]);

  const update = <Key extends keyof LedgerSearchFilters>(key: Key, value: LedgerSearchFilters[Key]) =>
    setFilters((current) => ({ ...current, [key]: value }));

  const restore = async (row: LedgerTransaction) => {
    try {
      if (!await restoreLedgerTransaction(row.id, row.version)) {
        throw new Error("记录已经变化，请刷新后重试");
      }
      await onChanged();
      await load();
      await emitDataChanged("ledger");
    } catch (cause) {
      setError(errorMessage(cause, "恢复失败"));
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setError("");
    try {
      const data = await searchLedgerTransactions(filters, 5001);
      if (data.length > 5000) throw new Error("匹配记录超过 5000 笔，请缩小日期范围后导出");
      const path = await save({
        defaultPath: `grow-with-time-ledger-${todayDateString()}.csv`,
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (!path) return;
      if (!window.confirm(`将导出 ${data.length} 笔记录，CSV 包含明文金额。确定保存吗？`)) return;
      await writeTextFile(path, buildLedgerCsv(data));
    } catch (cause) {
      setError(errorMessage(cause, "导出失败"));
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="ledger-card ledger-history-panel">
      <div className="ledger-card-title">
        <div><h3>查旧账与回收站</h3><p>按日期和关键词找记录，可恢复误删的账单</p></div>
        <button type="button" className="btn-ghost" onClick={() => setOpen((value) => !value)}>
          {open ? "收起" : "展开查询"}
        </button>
      </div>
      {open ? <>
        <div className="ledger-history-tabs" role="tablist" aria-label="账本历史视图">
          <button type="button" role="tab" aria-selected={tab === "history"} className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>查旧账</button>
          <button type="button" role="tab" aria-selected={tab === "trash"} className={tab === "trash" ? "active" : ""} onClick={() => setTab("trash")}>回收站</button>
        </div>
        {tab === "history" ? <div className="ledger-history-filters">
          <label>关键词<input value={filters.query ?? ""} placeholder="事由、分类、账户或标签" onChange={(event) => update("query", event.target.value)} /></label>
          <label>开始日期<input type="date" value={filters.from ?? ""} onChange={(event) => update("from", event.target.value)} /></label>
          <label>结束日期<input type="date" value={filters.to ?? ""} onChange={(event) => update("to", event.target.value)} /></label>
          <label>收支<select value={filters.kind ?? "all"} onChange={(event) => update("kind", event.target.value as LedgerSearchFilters["kind"])}><option value="all">全部</option><option value="expense">支出</option><option value="income">收入</option></select></label>
          <label>分类<select value={filters.categoryId ?? ""} onChange={(event) => update("categoryId", event.target.value ? Number(event.target.value) : null)}><option value="">全部</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>账户<select value={filters.accountId ?? ""} onChange={(event) => update("accountId", event.target.value ? Number(event.target.value) : null)}><option value="">全部</option>{accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <button type="button" className="btn-ghost" onClick={() => setFilters({})}>清空筛选</button>
          <button type="button" className="btn-ghost" disabled={exporting || loading} onClick={() => void exportCsv()}>{exporting ? "导出中…" : "导出筛选结果 CSV"}</button>
        </div> : <p className="ledger-history-hint">删除的记录可在这里恢复；超过 30 天的记录会自动清理。</p>}
        {error ? <p className="ledger-history-error" role="alert">{error}</p> : null}
        <div className="ledger-history-results" aria-live="polite">
          <p className="ledger-history-hint">{loading ? "正在查询…" : `显示 ${rows.length} 笔${rows.length === 200 ? "（最多展示 200 笔，可缩小范围）" : ""}`}</p>
          {!loading && rows.length === 0 ? <p className="ledger-history-empty">没有符合条件的记录。</p> : null}
          {!loading && rows.map((row) => <div className="ledger-history-row" key={row.id}>
            <time>{row.date}</time>
            <div><strong>{row.category_name}</strong><small>{row.note || row.account_name}{row.tags.length ? ` · ${row.tags.map((tag) => tag.name).join(" / ")}` : ""}</small></div>
            <span>{row.account_name}</span>
            <strong className={row.type}>{formatLedgerMoney(row.amount_cents, maskAmounts)}</strong>
            {tab === "trash"
              ? <button type="button" className="btn-ghost" onClick={() => void restore(row)}>恢复</button>
              : <button type="button" className="btn-ghost" onClick={() => onEdit(row)}>编辑</button>}
          </div>)}
        </div>
      </> : null}
    </section>
  );
}
