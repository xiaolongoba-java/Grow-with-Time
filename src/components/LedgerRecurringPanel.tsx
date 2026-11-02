import { useCallback, useEffect, useState } from "react";
import { todayDateString } from "@/lib/dates";
import { bindVisibleDataRefresh, emitDataChanged } from "@/lib/widgetRefresh";
import {
  createLedgerRecurring, fetchLedgerRecurring, fetchPendingLedgerRecurring,
  formatLedgerMoney, materializeLedgerRecurring, parseAmountToCents,
  resolveLedgerRecurring, setLedgerRecurringActive,
  type LedgerAccount, type LedgerCategory, type LedgerKind, type LedgerRecurring,
  type LedgerRecurringFrequency, type LedgerRecurringOccurrence,
} from "@/lib/db";

export function LedgerRecurringPanel({ categories, accounts, hidden, onChanged }: {
  categories: LedgerCategory[]; accounts: LedgerAccount[]; hidden: boolean; onChanged: () => Promise<void>;
}) {
  const [rows, setRows] = useState<LedgerRecurring[]>([]);
  const [pending, setPending] = useState<LedgerRecurringOccurrence[]>([]);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<LedgerKind>("expense");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState(0);
  const [accountId, setAccountId] = useState(0);
  const [note, setNote] = useState("");
  const [frequency, setFrequency] = useState<LedgerRecurringFrequency>("monthly");
  const [firstDueDate, setFirstDueDate] = useState(todayDateString());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    await materializeLedgerRecurring(todayDateString());
    const [schedules, occurrences] = await Promise.all([fetchLedgerRecurring(), fetchPendingLedgerRecurring()]);
    setRows(schedules); setPending(occurrences);
  }, []);
  useEffect(() => { void load().catch((reason) => setError(String(reason))); }, [load]);
  useEffect(() => bindVisibleDataRefresh(load, { fallbackMs: 60_000 }), [load]);

  const availableCategories = categories.filter((item) => item.kind === kind && item.is_enabled);
  const availableAccounts = accounts.filter((item) => item.is_enabled);
  const selectedCategory = availableCategories.some((item) => item.id === categoryId) ? categoryId : availableCategories[0]?.id ?? 0;
  const selectedAccount = availableAccounts.some((item) => item.id === accountId) ? accountId : availableAccounts[0]?.id ?? 0;

  const save = async () => {
    const cents = parseAmountToCents(amount);
    if (!cents) { setError("请输入有效金额"); return; }
    setBusy(true); setError("");
    try {
      await createLedgerRecurring({ kind, amountCents: cents, categoryId: selectedCategory, accountId: selectedAccount, note, frequency, firstDueDate });
      setOpen(false); setAmount(""); setNote("");
      await load(); await onChanged(); void emitDataChanged("ledger");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "创建失败"); }
    finally { setBusy(false); }
  };
  const resolve = async (id: number, action: "confirm" | "skip") => {
    setBusy(true); setError("");
    try { await resolveLedgerRecurring(id, action); await load(); await onChanged(); void emitDataChanged("ledger"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "处理失败"); }
    finally { setBusy(false); }
  };

  return <section className="ledger-card ledger-recurring-panel">
    <div className="ledger-card-title"><div><h3>定期交易</h3><p>到期后先确认，再计入账本</p></div><button type="button" className="btn-ghost" onClick={() => setOpen((value) => !value)}>{open ? "收起" : "＋ 新建规则"}</button></div>
    {error ? <p className="ledger-recurring-error" role="alert">{error}</p> : null}
    {pending.length ? <div className="ledger-recurring-pending"><strong>待确认 · {pending.length} 笔</strong>{pending.map((item) => <div key={item.occurrence_id} className="ledger-recurring-row"><span>{item.due_date} · {item.note || item.category_name}<small>{item.account_name} · {item.frequency === "monthly" ? "每月" : "每周"}</small></span><b className={item.type}>{item.type === "expense" ? "−" : "+"}{formatLedgerMoney(item.amount_cents, hidden)}</b><button type="button" disabled={busy} className="btn-primary" onClick={() => void resolve(item.occurrence_id, "confirm")}>确认入账</button><button type="button" disabled={busy} className="btn-ghost" onClick={() => void resolve(item.occurrence_id, "skip")}>跳过</button></div>)}</div> : <p className="ledger-recurring-empty">当前没有待确认的定期交易。</p>}
    {open ? <div className="ledger-recurring-form">
      <label>事由<input className="field" value={note} maxLength={60} placeholder="例如：房租" onChange={(event) => setNote(event.target.value)} /></label>
      <label>金额<input className="field" value={amount} inputMode="decimal" placeholder="0.00" onChange={(event) => setAmount(event.target.value)} /></label>
      <label>收支<select className="field" value={kind} onChange={(event) => setKind(event.target.value as LedgerKind)}><option value="expense">支出</option><option value="income">收入</option></select></label>
      <label>分类<select className="field" value={selectedCategory} onChange={(event) => setCategoryId(Number(event.target.value))}>{availableCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>账户<select className="field" value={selectedAccount} onChange={(event) => setAccountId(Number(event.target.value))}>{availableAccounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>频率<select className="field" value={frequency} onChange={(event) => setFrequency(event.target.value as LedgerRecurringFrequency)}><option value="monthly">每月</option><option value="weekly">每周</option></select></label>
      <label>首次到期<input className="field" type="date" value={firstDueDate} onChange={(event) => setFirstDueDate(event.target.value)} /></label>
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void save()}>保存规则</button>
    </div> : null}
    {rows.length ? <details className="ledger-recurring-rules"><summary>管理规则 · {rows.length}</summary>{rows.map((item) => <div className="ledger-recurring-row" key={item.id}><span>{item.note || item.category_name}<small>{item.frequency === "monthly" ? "每月" : "每周"} · 下次 {item.next_due_date}</small></span><b>{formatLedgerMoney(item.amount_cents, hidden)}</b><button type="button" className="btn-ghost" disabled={busy} onClick={() => void setLedgerRecurringActive(item.id, !item.is_active).then(load).then(() => emitDataChanged("ledger"))}>{item.is_active ? "暂停" : "启用"}</button></div>)}</details> : null}
  </section>;
}
