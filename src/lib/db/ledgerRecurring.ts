import { getDb, withAtomicTransaction } from "./client";
import { isValidLedgerDate, type LedgerKind } from "./ledger";

export type LedgerRecurringFrequency = "weekly" | "monthly";
export type LedgerRecurringDraft = {
  kind: LedgerKind;
  amountCents: number;
  categoryId: number;
  accountId: number;
  note: string;
  frequency: LedgerRecurringFrequency;
  firstDueDate: string;
};
export type LedgerRecurring = {
  id: number; type: LedgerKind; amount_cents: number; category_id: number;
  account_id: number; note: string; frequency: LedgerRecurringFrequency;
  anchor_day: number; next_due_date: string; is_active: number;
  category_name: string; account_name: string;
};
export type LedgerRecurringOccurrence = LedgerRecurring & {
  occurrence_id: number; due_date: string; status: "pending" | "confirmed" | "skipped";
};

export function nextRecurringDate(date: string, frequency: LedgerRecurringFrequency, anchorDay: number): string {
  const [year, month, day] = date.split("-").map(Number);
  if (!isValidLedgerDate(date)) throw new Error("定期交易日期无效");
  if (frequency === "weekly") {
    const next = new Date(Date.UTC(year, month - 1, day + 7));
    return next.toISOString().slice(0, 10);
  }
  const nextMonth = new Date(Date.UTC(year, month, 1));
  const lastDay = new Date(Date.UTC(nextMonth.getUTCFullYear(), nextMonth.getUTCMonth() + 1, 0)).getUTCDate();
  nextMonth.setUTCDate(Math.min(Math.max(anchorDay, 1), lastDay));
  return nextMonth.toISOString().slice(0, 10);
}

export async function createLedgerRecurring(draft: LedgerRecurringDraft): Promise<void> {
  if (!Number.isSafeInteger(draft.amountCents) || draft.amountCents <= 0) throw new Error("金额无效");
  if (!isValidLedgerDate(draft.firstDueDate)) throw new Error("首次日期无效");
  if (!["weekly", "monthly"].includes(draft.frequency)) throw new Error("频率无效");
  await withAtomicTransaction(async (db) => {
    const category = await db.select<{ kind: LedgerKind; is_enabled: number }[]>("SELECT kind,is_enabled FROM ledger_categories WHERE id=$1", [draft.categoryId]);
    const account = await db.select<{ is_enabled: number }[]>("SELECT is_enabled FROM ledger_accounts WHERE id=$1", [draft.accountId]);
    if (category[0]?.kind !== draft.kind || !category[0]?.is_enabled || !account[0]?.is_enabled) throw new Error("分类或账户不可用");
    const stamp = new Date().toISOString();
    await db.execute(`INSERT INTO ledger_recurring(type,amount_cents,category_id,account_id,note,frequency,anchor_day,next_due_date,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
    [draft.kind, draft.amountCents, draft.categoryId, draft.accountId, draft.note.trim(), draft.frequency,
      Number(draft.firstDueDate.slice(8)), draft.firstDueDate, stamp]);
  });
}

export async function fetchLedgerRecurring(): Promise<LedgerRecurring[]> {
  const db = await getDb();
  return db.select<LedgerRecurring[]>(`SELECT r.*,c.name AS category_name,a.name AS account_name
    FROM ledger_recurring r JOIN ledger_categories c ON c.id=r.category_id
    JOIN ledger_accounts a ON a.id=r.account_id ORDER BY r.is_active DESC,r.next_due_date,r.id`);
}

export async function setLedgerRecurringActive(id: number, active: boolean): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE ledger_recurring SET is_active=$1,updated_at=$2 WHERE id=$3", [active ? 1 : 0, new Date().toISOString(), id]);
}

export async function materializeLedgerRecurring(today: string): Promise<number> {
  if (!isValidLedgerDate(today)) throw new Error("日期无效");
  return withAtomicTransaction(async (db) => {
    const rows = await db.select<LedgerRecurring[]>("SELECT * FROM ledger_recurring WHERE is_active=1 AND next_due_date<=$1", [today]);
    let created = 0;
    for (const row of rows) {
      let due = row.next_due_date;
      for (let index = 0; index < 120 && due <= today; index++) {
        const result = await db.execute("INSERT OR IGNORE INTO ledger_recurring_occurrences(recurring_id,due_date) VALUES($1,$2)", [row.id, due]);
        created += result.rowsAffected ?? 0;
        due = nextRecurringDate(due, row.frequency, row.anchor_day);
      }
      await db.execute("UPDATE ledger_recurring SET next_due_date=$1,updated_at=$2 WHERE id=$3", [due, new Date().toISOString(), row.id]);
    }
    return created;
  });
}

export async function fetchPendingLedgerRecurring(): Promise<LedgerRecurringOccurrence[]> {
  const db = await getDb();
  return db.select<LedgerRecurringOccurrence[]>(`SELECT o.id AS occurrence_id,o.due_date,o.status,r.*,
    c.name AS category_name,a.name AS account_name
    FROM ledger_recurring_occurrences o JOIN ledger_recurring r ON r.id=o.recurring_id
    JOIN ledger_categories c ON c.id=r.category_id JOIN ledger_accounts a ON a.id=r.account_id
    WHERE o.status='pending' ORDER BY o.due_date,o.id`);
}

export async function resolveLedgerRecurring(occurrenceId: number, action: "confirm" | "skip"): Promise<void> {
  await withAtomicTransaction(async (db) => {
    const rows = await db.select<LedgerRecurringOccurrence[]>(`SELECT o.id AS occurrence_id,o.due_date,o.status,r.*,
      c.name AS category_name,a.name AS account_name FROM ledger_recurring_occurrences o
      JOIN ledger_recurring r ON r.id=o.recurring_id JOIN ledger_categories c ON c.id=r.category_id
      JOIN ledger_accounts a ON a.id=r.account_id WHERE o.id=$1`, [occurrenceId]);
    const item = rows[0];
    if (!item || item.status !== "pending") throw new Error("这条定期交易已处理，请刷新");
    const stamp = new Date().toISOString();
    let transactionId: number | null = null;
    if (action === "confirm") {
      const result = await db.execute(`INSERT INTO ledger_transactions
        (type,amount_cents,category_id,account_id,date,note,created_at,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$7)`,
      [item.type, item.amount_cents, item.category_id, item.account_id, item.due_date, item.note, stamp]);
      transactionId = Number(result.lastInsertId);
    }
    const updated = await db.execute(`UPDATE ledger_recurring_occurrences SET status=$1,transaction_id=$2,resolved_at=$3
      WHERE id=$4 AND status='pending'`, [action === "confirm" ? "confirmed" : "skipped", transactionId, stamp, occurrenceId]);
    if (!updated.rowsAffected) throw new Error("这条定期交易已处理，请刷新");
  });
}
