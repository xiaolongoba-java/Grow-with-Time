import type {
  Anniversary,
  DailyReflection,
  FutureLetter,
  Inspiration,
  InspirationCollection,
} from "@/types";
import { normalizeAnniversaryRow } from "@/lib/anniversaries";
import { extractCollectionMention, extractMomentTags, normalizeCollectionName } from "@/lib/moments";
import { createId, nowIso } from "@/lib/dates";
import { getDb, type DatabaseClient } from "./client";
import { getSetting, setSetting } from "./settings";

export const LAST_INSPIRATION_COLLECTION_KEY = "inspiration.last_collection_id";

/* 拾光：每日日志、灵感与未来信件 */
export async function fetchDailyReflections(client?: DatabaseClient): Promise<DailyReflection[]> {
  const db = client ?? await getDb();
  return db.select<DailyReflection[]>(
    "SELECT * FROM daily_reflections ORDER BY reflection_date DESC",
  );
}

export async function saveDailyReflection(
  reflectionDate: string,
  input: Partial<Pick<DailyReflection, "harvest" | "highlight" | "mood" | "tomorrow_note" | "auto_summary">>,
): Promise<void> {
  const db = await getDb();
  const stamp = nowIso();
  await db.execute(
    `INSERT INTO daily_reflections
     (id,reflection_date,harvest,highlight,mood,tomorrow_note,auto_summary,created_at,updated_at)
     VALUES ($1,$2,COALESCE($3,''),COALESCE($4,''),COALESCE($5,''),COALESCE($6,''),COALESCE($7,''),$8,$8)
     ON CONFLICT(reflection_date) DO UPDATE SET
       harvest=COALESCE($3,daily_reflections.harvest),
       highlight=COALESCE($4,daily_reflections.highlight),
       mood=COALESCE($5,daily_reflections.mood),
       tomorrow_note=COALESCE($6,daily_reflections.tomorrow_note),
       auto_summary=COALESCE($7,daily_reflections.auto_summary),
       updated_at=excluded.updated_at`,
    [
      createId(), reflectionDate,
      input.harvest === undefined ? null : input.harvest,
      input.highlight === undefined ? null : input.highlight,
      input.mood === undefined ? null : input.mood,
      input.tomorrow_note === undefined ? null : input.tomorrow_note,
      input.auto_summary === undefined ? null : input.auto_summary,
      stamp,
    ],
  );
}

export async function saveDayCloseReflection(
  reflectionDate: string,
  reflection: string,
  autoSummary: string,
): Promise<void> {
  const db = await getDb();
  const stamp = nowIso();
  await db.execute(
    `INSERT INTO daily_reflections
     (id,reflection_date,harvest,highlight,mood,tomorrow_note,auto_summary,created_at,updated_at)
     VALUES ($1,$2,$3,'','','',$4,$5,$5)
     ON CONFLICT(reflection_date) DO UPDATE SET
       harvest=CASE
         WHEN TRIM(daily_reflections.harvest)='' AND TRIM(excluded.harvest)!='' THEN excluded.harvest
         ELSE daily_reflections.harvest
       END,
       auto_summary=excluded.auto_summary,
       updated_at=excluded.updated_at`,
    [createId(), reflectionDate, reflection.trim(), autoSummary, stamp],
  );
}

export async function fetchInspirationCollections(client?: DatabaseClient): Promise<InspirationCollection[]> {
  const db = client ?? await getDb();
  return db.select<InspirationCollection[]>(
    "SELECT * FROM inspiration_collections ORDER BY last_used_at DESC, name ASC, id ASC",
  );
}

export async function fetchLastInspirationCollectionId(): Promise<string | null> {
  const value = (await getSetting(LAST_INSPIRATION_COLLECTION_KEY))?.trim();
  return value || null;
}

async function touchInspirationCollection(id: string, stamp: string) {
  const db = await getDb();
  await db.execute(
    "UPDATE inspiration_collections SET last_used_at=$1, updated_at=$1 WHERE id=$2",
    [stamp, id],
  );
  await setSetting(LAST_INSPIRATION_COLLECTION_KEY, id);
}

export async function ensureInspirationCollection(name: string): Promise<InspirationCollection> {
  const value = normalizeCollectionName(name);
  if (!value) throw new Error("匣名需为 1–24 个字");
  const db = await getDb();
  const stamp = nowIso();
  const existing = await db.select<InspirationCollection[]>(
    "SELECT * FROM inspiration_collections WHERE name=$1 LIMIT 1",
    [value],
  );
  if (existing[0]) {
    await touchInspirationCollection(existing[0].id, stamp);
    return { ...existing[0], last_used_at: stamp, updated_at: stamp };
  }
  const item: InspirationCollection = {
    id: createId(),
    name: value,
    last_used_at: stamp,
    created_at: stamp,
    updated_at: stamp,
  };
  await db.execute(
    `INSERT INTO inspiration_collections (id,name,last_used_at,created_at,updated_at)
     VALUES ($1,$2,$3,$4,$5)`,
    [item.id, item.name, item.last_used_at, item.created_at, item.updated_at],
  );
  await setSetting(LAST_INSPIRATION_COLLECTION_KEY, item.id);
  return item;
}

export async function setInspirationCollection(
  inspirationId: string,
  collectionId: string | null,
): Promise<void> {
  const db = await getDb();
  const stamp = nowIso();
  await db.execute(
    "UPDATE inspirations SET collection_id=$1, updated_at=$2 WHERE id=$3",
    [collectionId, stamp, inspirationId],
  );
  if (collectionId) await touchInspirationCollection(collectionId, stamp);
}

export async function fetchInspirations(includeArchived = false, client?: DatabaseClient): Promise<Inspiration[]> {
  const db = client ?? await getDb();
  const rows = await db.select<(Inspiration & { collection_id?: string | null })[]>(
    `SELECT * FROM inspirations ${includeArchived ? "" : "WHERE status != 'archived'"}
     ORDER BY created_at DESC`,
  );
  return rows.map((row) => ({ ...row, collection_id: row.collection_id ?? null, source_url: row.source_url ?? null }));
}

export async function createInspiration(
  content: string,
  destination: Inspiration["destination"] = "inbox",
  collectionId?: string | null,
  sourceUrl?: string | null,
): Promise<Inspiration> {
  const db = await getDb();
  const stamp = nowIso();
  const tags = extractMomentTags(content);
  const mention = extractCollectionMention(content);
  const source = (sourceUrl?.trim() || content.match(/https?:\/\/[^\s<>"']+/)?.[0] || "").trim();
  const validSource = /^https?:\/\//i.test(source) ? source : null;
  let resolved = collectionId ?? null;
  if (mention) resolved = (await ensureInspirationCollection(mention)).id;
  else if (resolved) await touchInspirationCollection(resolved, stamp);
  else if (collectionId === null) await setSetting(LAST_INSPIRATION_COLLECTION_KEY, "");
  const item: Inspiration = {
    id: createId(), content: content.trim(), tags_json: JSON.stringify(tags),
    destination, status: "inbox", collection_id: resolved, source_url: validSource, created_at: stamp, updated_at: stamp,
  };
  await db.execute(
    `INSERT INTO inspirations
     (id,content,tags_json,destination,status,collection_id,source_url,created_at,updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [item.id,item.content,item.tags_json,item.destination,item.status,item.collection_id,item.source_url,item.created_at,item.updated_at],
  );
  return item;
}

export async function updateInspirationStatus(
  id: string,
  status: Inspiration["status"],
): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE inspirations SET status=$1,updated_at=$2 WHERE id=$3", [status, nowIso(), id]);
}

export async function fetchFutureLetters(client?: DatabaseClient): Promise<FutureLetter[]> {
  const db = client ?? await getDb();
  return db.select<FutureLetter[]>("SELECT * FROM future_letters ORDER BY deliver_at DESC");
}

export async function createFutureLetter(
  title: string,
  content: string,
  deliverAt: string,
): Promise<FutureLetter> {
  const db = await getDb();
  const stamp = nowIso();
  const letter: FutureLetter = {
    id: createId(), title: title.trim(), content: content.trim(), deliver_at: deliverAt,
    status: "waiting", delivered_at: null, opened_at: null, created_at: stamp, updated_at: stamp,
  };
  await db.execute(
    `INSERT INTO future_letters
     (id,title,content,deliver_at,status,delivered_at,opened_at,created_at,updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [letter.id,letter.title,letter.content,letter.deliver_at,letter.status,null,null,stamp,stamp],
  );
  return letter;
}

export async function fetchDueFutureLetters(now = nowIso()): Promise<FutureLetter[]> {
  const db = await getDb();
  return db.select<FutureLetter[]>(
    "SELECT * FROM future_letters WHERE status='waiting' AND deliver_at <= $1 ORDER BY deliver_at",
    [now],
  );
}

export async function markFutureLetterDelivered(id: string): Promise<void> {
  const db = await getDb();
  const stamp = nowIso();
  await db.execute(
    "UPDATE future_letters SET status='delivered',delivered_at=$1,updated_at=$1 WHERE id=$2 AND status='waiting'",
    [stamp,id],
  );
}

export async function openFutureLetter(id: string): Promise<void> {
  const db = await getDb();
  const stamp = nowIso();
  await db.execute(
    "UPDATE future_letters SET status='opened',opened_at=COALESCE(opened_at,$1),updated_at=$1 WHERE id=$2",
    [stamp,id],
  );
}

/* Anniversaries */
export async function fetchAnniversaries(client?: DatabaseClient): Promise<Anniversary[]> {
  const db = client ?? await getDb();
  const rows = await db.select<Anniversary[]>(
    "SELECT * FROM anniversaries ORDER BY event_date ASC",
  );
  return rows.map(normalizeAnniversaryRow);
}

export async function createAnniversary(input: {
  title: string;
  event_date: string;
  calendar?: "solar" | "lunar";
  lunar_month?: number | null;
  lunar_day?: number | null;
  lunar_leap?: number;
  recur_yearly?: number;
  note?: string;
}): Promise<Anniversary> {
  const db = await getDb();
  const timestamp = nowIso();
  const calendar = input.calendar === "lunar" ? "lunar" : "solar";
  const row: Anniversary = {
    id: createId(),
    title: input.title.trim(),
    event_date: input.event_date,
    calendar,
    lunar_month: calendar === "lunar" ? (input.lunar_month ?? null) : null,
    lunar_day: calendar === "lunar" ? (input.lunar_day ?? null) : null,
    lunar_leap: calendar === "lunar" && input.lunar_leap ? 1 : 0,
    recur_yearly: input.recur_yearly === 0 ? 0 : 1,
    note: input.note?.trim() ?? "",
    created_at: timestamp,
    updated_at: timestamp,
  };
  await db.execute(
    `INSERT INTO anniversaries
     (id,title,event_date,recur_yearly,note,calendar,lunar_month,lunar_day,lunar_leap,created_at,updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      row.id,
      row.title,
      row.event_date,
      row.recur_yearly,
      row.note,
      row.calendar,
      row.lunar_month,
      row.lunar_day,
      row.lunar_leap,
      row.created_at,
      row.updated_at,
    ],
  );
  return row;
}

export async function updateAnniversary(
  id: string,
  patch: Partial<
    Pick<
      Anniversary,
      | "title"
      | "event_date"
      | "recur_yearly"
      | "note"
      | "calendar"
      | "lunar_month"
      | "lunar_day"
      | "lunar_leap"
    >
  >,
): Promise<void> {
  const db = await getDb();
  const rows = await db.select<Anniversary[]>(
    "SELECT * FROM anniversaries WHERE id=$1",
    [id],
  );
  const current = normalizeAnniversaryRow(rows[0] ?? ({} as Anniversary));
  if (!rows[0]) return;
  const calendar =
    patch.calendar === undefined
      ? current.calendar
      : patch.calendar === "lunar"
        ? "lunar"
        : "solar";
  const next = {
    title: patch.title?.trim() ?? current.title,
    event_date: patch.event_date ?? current.event_date,
    calendar,
    lunar_month:
      calendar === "lunar"
        ? (patch.lunar_month === undefined ? current.lunar_month : patch.lunar_month)
        : null,
    lunar_day:
      calendar === "lunar"
        ? (patch.lunar_day === undefined ? current.lunar_day : patch.lunar_day)
        : null,
    lunar_leap:
      calendar === "lunar"
        ? patch.lunar_leap === undefined
          ? current.lunar_leap
          : patch.lunar_leap
            ? 1
            : 0
        : 0,
    recur_yearly:
      patch.recur_yearly === undefined
        ? current.recur_yearly
        : patch.recur_yearly
          ? 1
          : 0,
    note: patch.note === undefined ? current.note : patch.note.trim(),
    updated_at: nowIso(),
  };
  await db.execute(
    `UPDATE anniversaries
     SET title=$1,event_date=$2,recur_yearly=$3,note=$4,calendar=$5,
         lunar_month=$6,lunar_day=$7,lunar_leap=$8,updated_at=$9
     WHERE id=$10`,
    [
      next.title,
      next.event_date,
      next.recur_yearly,
      next.note,
      next.calendar,
      next.lunar_month,
      next.lunar_day,
      next.lunar_leap,
      next.updated_at,
      id,
    ],
  );
}

export async function deleteAnniversary(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM anniversaries WHERE id=$1", [id]);
}

