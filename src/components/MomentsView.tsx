import { useEffect, useMemo, useState } from "react";
import { AppIcon } from "@/components/AppIcon";
import { PageCloseButton } from "@/components/PageCloseButton";
import { useAppStore } from "@/store/app";
import {
  createFutureLetter,
  createInspiration,
  ensureInspirationCollection,
  fetchDailyReflections,
  fetchFutureLetters,
  fetchInspirationCollections,
  fetchInspirations,
  fetchLastInspirationCollectionId,
  openFutureLetter,
  saveDailyReflection,
  setInspirationCollection,
  updateInspirationStatus,
} from "@/lib/db";
import { todayDateString, nowTimeString, parseTimeToMinutes } from "@/lib/dates";
import { buildDailyMomentSummary, daysUntilMoment, parseMomentTags, stripInspirationMarkup } from "@/lib/moments";
import { InspirationCollectionFilter, InspirationCollectionPicker } from "@/components/InspirationCollectionBar";
import type { DailyReflection, FutureLetter, Inspiration, InspirationCollection } from "@/types";
import { findFirstAvailableTimeSlot } from "@/lib/planning";

type MomentMode = "today" | "ideas" | "letters";
type IdeaFilter = "inbox" | "processed" | "all";
const MOODS = ["愉快", "平静", "充实", "疲惫", "低落"] as const;
const MOOD_MARKS: Record<(typeof MOODS)[number], string> = { 愉快: "☀", 平静: "≈", 充实: "●", 疲惫: "◐", 低落: "☂" };

function formatDay(date: string) {
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "long" }).format(new Date(`${date}T12:00:00`));
}

export function MomentsView({ mode }: { mode: MomentMode }) {
  const tasks = useAppStore((state) => state.tasks);
  const addTask = useAppStore((state) => state.addTask);
  const setToast = useAppStore((state) => state.setToast);
  const setNavigationGuard = useAppStore((state) => state.setNavigationGuard);
  const searchTarget = useAppStore((state) => state.searchTarget);
  const clearSearchTarget = useAppStore((state) => state.clearSearchTarget);
  const [reflections, setReflections] = useState<DailyReflection[]>([]);
  const [ideas, setIdeas] = useState<Inspiration[]>([]);
  const [collections, setCollections] = useState<InspirationCollection[]>([]);
  const [collectionFilter, setCollectionFilter] = useState<"all" | "loose" | string>("all");
  const [ideaCollectionId, setIdeaCollectionId] = useState<string | null>(null);
  const [letters, setLetters] = useState<FutureLetter[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [ideaFilter, setIdeaFilter] = useState<IdeaFilter>("inbox");
  const [showComposer, setShowComposer] = useState(false);
  const [reflectionEditing, setReflectionEditing] = useState(false);
  const [ideaComposing, setIdeaComposing] = useState(false);
  const [selectedIdea, setSelectedIdea] = useState<Inspiration | null>(null);
  const today = todayDateString();
  const current = reflections.find((item) => item.reflection_date === today);
  const [harvest, setHarvest] = useState("");
  const [highlight, setHighlight] = useState("");
  const [mood, setMood] = useState<(typeof MOODS)[number]>("平静");
  const [tomorrow, setTomorrow] = useState("");
  const [idea, setIdea] = useState("");
  const [ideaSource, setIdeaSource] = useState("");
  const [letterTitle, setLetterTitle] = useState("");
  const [letterContent, setLetterContent] = useState("");
  const [deliverAt, setDeliverAt] = useState("");

  const refresh = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      if (mode === "today") setReflections(await fetchDailyReflections());
      if (mode === "ideas") {
        const [nextIdeas, nextCollections, lastBox] = await Promise.all([
          fetchInspirations(true),
          fetchInspirationCollections(),
          fetchLastInspirationCollectionId(),
        ]);
        setIdeas(nextIdeas);
        setCollections(nextCollections);
        setIdeaCollectionId((current) => current ?? lastBox);
      }
      if (mode === "letters") setLetters(await fetchFutureLetters());
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, [mode]);
  useEffect(() => {
    if (mode !== "ideas" || searchTarget?.kind !== "inspiration") return;
    const item = ideas.find((entry) => entry.id === searchTarget.id);
    if (!item) return;
    setIdeaFilter("all"); setCollectionFilter("all"); setSelectedIdea(item);
    clearSearchTarget();
  }, [mode, searchTarget, ideas, clearSearchTarget]);
  useEffect(() => {
    if (!current) return;
    setHarvest(current.harvest);
    setHighlight(current.highlight);
    setMood((current.mood as typeof mood) || "平静");
    setTomorrow(current.tomorrow_note);
  }, [current?.id]);

  const summary = useMemo(() => {
    return buildDailyMomentSummary(tasks, today);
  }, [tasks, today]);
  const reflectionDirty = harvest !== (current?.harvest ?? "") || highlight !== (current?.highlight ?? "") || mood !== (current?.mood || "平静") || tomorrow !== (current?.tomorrow_note ?? "");

  useEffect(() => {
    if (mode !== "today" || !reflectionEditing || !reflectionDirty) {
      setNavigationGuard(null);
      return;
    }
    const confirmLeave = () => window.confirm("今日拾光还有未保存的内容，确定离开吗？");
    const warnBeforeClose = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    setNavigationGuard(confirmLeave);
    window.addEventListener("beforeunload", warnBeforeClose);
    return () => {
      window.removeEventListener("beforeunload", warnBeforeClose);
      if (useAppStore.getState().navigationGuard === confirmLeave) {
        useAppStore.getState().setNavigationGuard(null);
      }
    };
  }, [mode, reflectionEditing, reflectionDirty, setNavigationGuard]);

  const saveReflection = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await saveDailyReflection(today, { harvest, highlight, mood, tomorrow_note: tomorrow, auto_summary: summary });
      await refresh(); setReflectionEditing(false); setToast("今天的拾光已保存");
    } finally { setBusy(false); }
  };

  const saveIdea = async () => {
    if (!idea.trim() || busy) return;
    setBusy(true);
    try {
      const created = await createInspiration(idea, "inbox", ideaCollectionId, ideaSource);
      setIdea("");
      setIdeaSource("");
      setIdeaComposing(false);
      setIdeaFilter("inbox");
      await refresh(true);
      if (created) setSelectedIdea(created);
      setToast("灵感已拾起");
    }
    finally { setBusy(false); }
  };

  const turnIntoTask = async (item: Inspiration) => {
    if (busy) return;
    setBusy(true);
    try {
      const today = todayDateString();
      const now = parseTimeToMinutes(nowTimeString(false)) ?? 9 * 60;
      const slot = findFirstAvailableTimeSlot(tasks, today, 30, Math.max(9 * 60, now));
      const task = await addTask({
        title: stripInspirationMarkup(item.content) || item.content,
        due_date: today,
        my_day_date: today,
        due_time: slot?.start ?? null,
        end_time: slot?.end ?? null,
        estimated_minutes: 30,
      });
      if (!task) {
        setToast("创建任务失败，灵感仍保留在拾念箱");
        return;
      }
      await updateInspirationStatus(item.id, "processed");
      await refresh(true);
      setToast(slot ? `已加入今日计划 · ${slot.start}` : "已加入今日计划");
    } finally {
      setBusy(false);
    }
  };

  const saveLetter = async () => {
    if (!letterTitle.trim() || !letterContent.trim() || !deliverAt || busy) return;
    setBusy(true);
    try {
      await createFutureLetter(letterTitle, letterContent, new Date(deliverAt).toISOString());
      setLetterTitle(""); setLetterContent(""); setDeliverAt(""); setShowComposer(false);
      await refresh(); setToast("信件已交给时间保管");
    } finally { setBusy(false); }
  };

  if (loading) return <main className="main-workspace moments-page"><div className="moments-loading" aria-live="polite">正在拾起时光…</div></main>;
  if (mode === "today") return <TodayReflectionPage reflections={reflections} today={today} summary={summary} harvest={harvest} highlight={highlight} mood={mood} tomorrow={tomorrow} dirty={reflectionDirty} busy={busy} hasEntry={Boolean(current)} editing={reflectionEditing} onEdit={() => setReflectionEditing(true)} onCancel={() => { setHarvest(current?.harvest ?? ""); setHighlight(current?.highlight ?? ""); setMood((current?.mood as typeof mood) || "平静"); setTomorrow(current?.tomorrow_note ?? ""); setReflectionEditing(false); }} onHarvest={setHarvest} onHighlight={setHighlight} onMood={setMood} onTomorrow={setTomorrow} onSave={saveReflection} />;

  if (mode === "ideas") {
    return (
      <IdeasInboxPage
        ideas={ideas}
        filter={ideaFilter}
        onFilter={setIdeaFilter}
        selected={selectedIdea && ideas.some((item) => item.id === selectedIdea.id)
          ? ideas.find((item) => item.id === selectedIdea.id) ?? selectedIdea
          : null}
        onSelect={setSelectedIdea}
        draft={idea}
        source={ideaSource}
        composing={ideaComposing}
        busy={busy}
        onDraft={setIdea}
        onSource={setIdeaSource}
        onCompose={setIdeaComposing}
        collections={collections}
        collectionFilter={collectionFilter}
        onCollectionFilter={setCollectionFilter}
        draftCollectionId={ideaCollectionId}
        onDraftCollection={setIdeaCollectionId}
        onCreateCollection={async (name) => {
          const box = await ensureInspirationCollection(name);
          setCollections(await fetchInspirationCollections());
          setIdeaCollectionId(box.id);
        }}
        onMoveCollection={async (item, collectionId) => {
          await setInspirationCollection(item.id, collectionId);
          await refresh(true);
        }}
        onSave={() => void saveIdea()}
        onTurnTask={(item) => void turnIntoTask(item).then(() => setSelectedIdea(null))}
        onArchive={(item) => void updateInspirationStatus(item.id, "archived").then(() => {
          setSelectedIdea(null);
          return refresh(true);
        })}
      />
    );
  }

  const waiting = letters.filter((item) => item.status === "waiting");
  const arrived = letters.filter((item) => item.status !== "waiting");
  const nextLetter = [...waiting].sort((a,b) => a.deliver_at.localeCompare(b.deliver_at))[0];
  return <main className="main-workspace moments-page letters-page">
    <PageHeading eyebrow="拾光 · 时间信箱" title="拾光变迁" description="把现在的心意封存，交给未来某一天的自己。" action="写给未来" onAction={() => setShowComposer(true)} />
    <section className="letter-next">
      <div className="letter-next-copy"><span>{nextLetter ? "下一封信" : "时间信箱"}</span><strong>{nextLetter ? `${daysUntilMoment(nextLetter.deliver_at)} 天后抵达` : "还没有等待送达的信"}</strong><p>{nextLetter ? nextLetter.title : "写下一封信，让未来收到今天的你。"}</p></div>
      <div className="letter-countdown" aria-hidden="true"><span>{nextLetter ? daysUntilMoment(nextLetter.deliver_at) : "∞"}</span><small>{nextLetter ? "DAYS" : "TIME"}</small></div>
    </section>
    <section className="letter-section"><header><h3>等待送达</h3><span>{waiting.length} 封</span></header>{waiting.length ? <div className="letter-envelope-grid">{waiting.map((item) => <article className="letter-envelope" key={item.id}><span>已封存</span><h3>{item.title}</h3><time>{new Date(item.deliver_at).toLocaleString()} 送达</time><p>内容由时间暂时保管。</p></article>)}</div> : <EmptyMoment title="还没有等待送达的信" description="写下此刻的愿望、提醒或勇气，未来会替你打开。" action="写第一封" onAction={() => setShowComposer(true)} />}</section>
    {arrived.length ? <section className="letter-section"><header><h3>已经抵达</h3><span>{arrived.length} 封</span></header><div className="arrived-letter-list">{arrived.map((item) => <article className="arrived-letter" key={item.id}><div><span>来自 {new Date(item.created_at).toLocaleDateString()}</span><h3>{item.title}</h3><p>{item.content}</p></div>{item.status === "delivered" ? <button onClick={() => void openFutureLetter(item.id).then(() => refresh())}>收下这封信</button> : <span className="letter-kept">已珍藏</span>}</article>)}</div></section> : null}
    {showComposer ? <div className="modal-backdrop" onMouseDown={() => !busy && setShowComposer(false)}><section className="letter-composer" role="dialog" aria-modal="true" aria-labelledby="letter-compose-title" onMouseDown={(event) => event.stopPropagation()}><header><div><span>写给未来</span><h2 id="letter-compose-title">把今天交给时间</h2></div><button aria-label="关闭写信窗口" onClick={() => setShowComposer(false)}>×</button></header><label>信件标题<input autoFocus value={letterTitle} onChange={(event) => setLetterTitle(event.target.value)} placeholder="例如：写给完成项目后的我" /></label><label>想说的话<textarea value={letterContent} onChange={(event) => setLetterContent(event.target.value)} placeholder="此刻的你，想给未来留下什么？" /></label><label>送达时间<input type="datetime-local" value={deliverAt} onChange={(event) => setDeliverAt(event.target.value)} /></label><footer><button className="btn-ghost" onClick={() => setShowComposer(false)}>取消</button><button className="btn-primary" disabled={!letterTitle.trim() || !letterContent.trim() || !deliverAt || busy} onClick={() => void saveLetter()}>{busy ? "封存中…" : "交给时间"}</button></footer></section></div> : null}
  </main>;
}

function ideaClock(iso: string) {
  return new Date(iso).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function ideaDayLabel(iso: string) {
  const date = new Date(iso);
  const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const today = todayDateString();
  if (key === today) return "今天";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
  if (key === yKey) return "昨天";
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short" }).format(date);
}

function ideaDayKey(iso: string) {
  const date = new Date(iso);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function groupIdeasByDay(items: Inspiration[]) {
  const groups: { key: string; label: string; items: Inspiration[] }[] = [];
  for (const item of items) {
    const key = ideaDayKey(item.created_at);
    const current = groups.find((group) => group.key === key);
    if (current) current.items.push(item);
    else groups.push({ key, label: ideaDayLabel(item.created_at), items: [item] });
  }
  return groups;
}

function ideaStatusLabel(status: Inspiration["status"]) {
  if (status === "processed") return "已转任务";
  if (status === "archived") return "已归档";
  return "未整理";
}

function IdeasInboxPage({
  ideas,
  filter,
  onFilter,
  collections,
  collectionFilter,
  onCollectionFilter,
  selected,
  onSelect,
  draft,
  source,
  composing,
  busy,
  draftCollectionId,
  onDraftCollection,
  onCreateCollection,
  onMoveCollection,
  onDraft,
  onSource,
  onCompose,
  onSave,
  onTurnTask,
  onArchive,
}: {
  ideas: Inspiration[];
  filter: IdeaFilter;
  onFilter: (value: IdeaFilter) => void;
  collections: InspirationCollection[];
  collectionFilter: "all" | "loose" | string;
  onCollectionFilter: (value: "all" | "loose" | string) => void;
  selected: Inspiration | null;
  onSelect: (item: Inspiration | null) => void;
  draft: string;
  source: string;
  composing: boolean;
  busy: boolean;
  draftCollectionId: string | null;
  onDraftCollection: (id: string | null) => void;
  onCreateCollection: (name: string) => Promise<void>;
  onMoveCollection: (item: Inspiration, collectionId: string | null) => void;
  onDraft: (value: string) => void;
  onSource: (value: string) => void;
  onCompose: (value: boolean) => void;
  onSave: () => void;
  onTurnTask: (item: Inspiration) => void;
  onArchive: (item: Inspiration) => void;
}) {
  const inboxCount = ideas.filter((item) => item.status === "inbox").length;
  const doneCount = ideas.filter((item) => item.status === "processed").length;
  const visible = ideas.filter((item) => {
    if (filter === "all" ? item.status === "archived" : item.status !== filter) return false;
    if (collectionFilter === "all") return true;
    if (collectionFilter === "loose") return !item.collection_id;
    return item.collection_id === collectionFilter;
  });
  const groups = groupIdeasByDay(visible);
  const tags = selected ? parseMomentTags(selected.tags_json) : [];
  const boxName = (id: string | null) => collections.find((box) => box.id === id)?.name;

  return (
    <main className="main-workspace moments-page ideas-page">
      <header className="ideas-atlas-head">
        <div>
          <span>拾光 · 念头</span>
          <h2>拾念箱</h2>
        </div>
        <p>闪过的念头先落在这里，想清楚了再转成今天的事。</p>
        <div className="ideas-atlas-counts" aria-hidden="true">
          <b>{inboxCount}</b>
          <small>还未整理</small>
        </div>
        <PageCloseButton />
      </header>

      <form
        className={`ideas-capture ${composing || draft ? "is-open" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <i aria-hidden="true" />
        {composing || draft ? (
          <><textarea
            autoFocus
            aria-label="念头内容"
            value={draft}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                onSave();
              }
              if (event.key === "Escape") {
                onCompose(false);
                onDraft("");
              }
            }}
            placeholder="现在想到了什么？#标签 或 @匣名"
          /><input className="idea-source-input" type="url" aria-label="来源链接" placeholder="来源链接（可选）" value={source} onChange={(event) => onSource(event.target.value)} /></>
        ) : (
          <button type="button" className="ideas-capture-idle" onClick={() => onCompose(true)}>
            记下刚刚闪过的一念…
          </button>
        )}
        <div className="ideas-capture-actions">
          {composing || draft ? <span>Enter 收好 · Shift+Enter 换行 · @匣名</span> : null}
          <button type="submit" className="btn-primary" disabled={!draft.trim() || busy}>
            {busy ? "收好中…" : "收好"}
          </button>
        </div>
      </form>
      {composing || draft ? (
        <InspirationCollectionPicker
          collections={collections}
          value={draftCollectionId}
          onChange={onDraftCollection}
          onCreate={onCreateCollection}
        />
      ) : null}

      <InspirationCollectionFilter
        collections={collections}
        value={collectionFilter}
        onChange={onCollectionFilter}
      />

      <nav className="ideas-tabs" aria-label="拾念筛选">
        {([
          ["inbox", "未整理", inboxCount],
          ["processed", "已转任务", doneCount],
          ["all", "全部", ideas.filter((item) => item.status !== "archived").length],
        ] as const).map(([id, label, count]) => (
          <button key={id} type="button" className={filter === id ? "is-active" : ""} onClick={() => onFilter(id)}>
            {label}
            <em>{count}</em>
          </button>
        ))}
      </nav>

      <div className={`ideas-atlas ${selected ? "has-slip" : ""}`}>
        <section className="ideas-stream" aria-label="念头时间轴">
          {groups.length ? groups.map((group) => (
            <div className="ideas-day" key={group.key}>
              <h3>{group.label}</h3>
              <ol>
                {group.items.map((item) => {
                  const itemTags = parseMomentTags(item.tags_json);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={`ideas-spark ${selected?.id === item.id ? "is-active" : ""} is-${item.status}`}
                        onClick={() => onSelect(selected?.id === item.id ? null : item)}
                      >
                        <time dateTime={item.created_at}>{ideaClock(item.created_at)}</time>
                        <p>{item.content}</p>
                        <span>
                          {[
                            boxName(item.collection_id) ? `@${boxName(item.collection_id)}` : "",
                            itemTags.length ? itemTags.map((tag) => `#${tag}`).join(" ") : "",
                            !item.collection_id && !itemTags.length ? ideaStatusLabel(item.status) : "",
                          ].filter(Boolean).join(" ")}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          )) : (
            <div className="ideas-empty">
              <strong>{filter === "inbox" ? "箱子还是空的" : "这一栏暂时没有念头"}</strong>
              <p>{filter === "inbox" ? "随手写下一句就好，不必整理得完整。" : "换一栏看看，或者再记一念。"}</p>
              <button type="button" className="btn-primary" onClick={() => onCompose(true)}>写下第一念</button>
            </div>
          )}
        </section>

        <aside className="ideas-slip" aria-live="polite">
          {selected ? (
            <>
              <header>
                <div>
                  <span>{ideaStatusLabel(selected.status)}</span>
                  <time>{new Date(selected.created_at).toLocaleString("zh-CN")}</time>
                </div>
                <button type="button" className="page-close-btn" aria-label="收起纸条" onClick={() => onSelect(null)}>×</button>
              </header>
              {selected.collection_id || tags.length ? (
                <div className="ideas-slip-tags">
                  {selected.collection_id ? <em>@{boxName(selected.collection_id) ?? "匣"}</em> : null}
                  {tags.map((tag) => <em key={tag}>#{tag}</em>)}
                </div>
              ) : null}
              <label className="ideas-slip-box">
                <span>收入匣</span>
                <select
                  value={selected.collection_id ?? ""}
                  onChange={(event) => onMoveCollection(selected, event.target.value || null)}
                >
                  <option value="">不入匣</option>
                  {collections.map((box) => (
                    <option key={box.id} value={box.id}>{box.name}</option>
                  ))}
                </select>
              </label>
              <p>{selected.content}</p>
              {selected.source_url ? <a className="idea-source-link" href={selected.source_url} target="_blank" rel="noreferrer">查看原始来源 ↗</a> : null}
              <footer>
                {selected.status === "inbox" ? (
                  <button type="button" className="btn-primary" disabled={busy} onClick={() => onTurnTask(selected)}>
                    {busy ? "处理中…" : "转为今日任务"}
                  </button>
                ) : (
                  <span>这条已经变成任务了。</span>
                )}
                <button type="button" className="btn-ghost" disabled={busy} onClick={() => onArchive(selected)}>归档</button>
              </footer>
            </>
          ) : (
            <div className="ideas-slip-idle">
              <span>纸条</span>
              <strong>点开左边的一念</strong>
              <p>完整内容会从这里抽出来，不再另开一张卡片。</p>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}

function PageHeading({ eyebrow, title, description, action, onAction }: { eyebrow: string; title: string; description: string; action?: string; onAction?: () => void }) {
  return <header className="moment-page-heading"><div className="moment-heading-copy"><span>{eyebrow}</span><h2 tabIndex={-1}>{title}</h2><p>{description}</p></div><div className="moment-heading-actions">{action ? <button className="btn-primary" onClick={onAction}>{action}</button> : null}<PageCloseButton /></div></header>;
}

function EmptyMoment({ title, description, action, onAction }: { title: string; description: string; action: string; onAction: () => void }) {
  return <section className="moment-empty"><strong>{title}</strong><p>{description}</p><button onClick={onAction}>{action}</button></section>;
}

function TodayReflectionPage(props: { reflections: DailyReflection[]; today: string; summary: string; harvest: string; highlight: string; mood: string; tomorrow: string; dirty: boolean; busy: boolean; hasEntry: boolean; editing: boolean; onEdit:()=>void; onCancel:()=>void; onHarvest: (v:string)=>void; onHighlight:(v:string)=>void; onMood:(v:any)=>void; onTomorrow:(v:string)=>void; onSave:()=>Promise<void> }) {
  const day = new Date(`${props.today}T12:00:00`);
  return <main className="main-workspace moments-page reflection-page journal-page">
    <header className="journal-page-head"><div><span>今日拾光</span><h2>{props.hasEntry ? "今天留下的这一页" : "今天，想留下些什么？"}</h2></div><div className="journal-page-head-actions"><p>{props.hasEntry ? "翻开今天，看看那些值得记住的小事。" : "不必写得完整，一句话也能让今天留下来。"}</p>{props.hasEntry && !props.editing ? <button className="moment-icon-button" aria-label="编辑今日拾光" title="编辑今日拾光" onClick={props.onEdit}><AppIcon name="edit" size={17} /></button> : null}<PageCloseButton /></div></header>
    {!props.hasEntry && !props.editing ? <section className="journal-empty-cover"><span>{formatDay(props.today)}</span><strong>今天还是一张空白页</strong><p>等你愿意时，写下一点收获、一个瞬间，或一句给明天的话。</p><button className="btn-primary" onClick={props.onEdit}>写下今天</button></section> : <article className={`journal-book ${props.editing ? "is-editing" : "is-reading"}`} data-mood={props.mood}>
      <aside className="journal-left-page">
        <div className="journal-date-card"><strong>{String(day.getDate()).padStart(2,"0")}</strong><div><span>{day.toLocaleDateString("zh-CN", { month: "long" })}</span><small>{day.toLocaleDateString("zh-CN", { weekday: "long", year: "numeric" })}</small></div></div>
        <section className="journal-mood"><span>今天的心情</span>{props.editing ? <div className="mood-picker" role="group" aria-label="今日心情">{MOODS.map((item) => <button key={item} aria-label={item} title={item} aria-pressed={props.mood === item} className={props.mood === item ? "active" : ""} onClick={() => props.onMood(item)}><i>{MOOD_MARKS[item]}</i><small>{item}</small></button>)}</div> : <div className="journal-mood-display"><i>{MOOD_MARKS[props.mood as keyof typeof MOOD_MARKS] || MOOD_MARKS.平静}</i><strong>{props.mood}</strong></div>}</section>
        <section className="journal-day-slip"><span>今天的行动小票</span><p>{props.summary}</p></section>
        <blockquote>“平常的一天，也值得被认真收藏。”</blockquote>
      </aside>
      <section className="journal-right-page">
        <div className="journal-page-number">{formatDay(props.today)} · PAGE {props.reflections.length + 1}</div>
        {props.editing ? <><label className="journal-main-entry"><span>今天有什么收获？</span><textarea autoFocus value={props.harvest} onChange={(event) => props.onHarvest(event.target.value)} placeholder="写下学到的、完成的、突然明白的，或者只是今天吹过的一阵风……" /></label><label className="journal-line-entry"><span>今天最想留住的一个瞬间</span><input value={props.highlight} onChange={(event) => props.onHighlight(event.target.value)} placeholder="一句话、一个人、一件小小的事" /></label><label className="journal-line-entry journal-tomorrow"><span>写给明天</span><input value={props.tomorrow} onChange={(event) => props.onTomorrow(event.target.value)} placeholder="明天继续向前时，别忘了……" /></label><footer><span>{props.dirty ? "这一页还没有收好" : "内容没有变化"}</span><div><button className="btn-ghost" disabled={props.busy} onClick={props.onCancel}>取消</button><button className="btn-primary" disabled={!props.dirty || props.busy} onClick={() => void props.onSave()}>{props.busy ? "正在收好…" : "收好这一页"}</button></div></footer></> : <div className="journal-reading"><section className="journal-reading-entry"><span>今日收获</span><p>{props.harvest || "今天没有写下收获，但这一天依然被好好记住了。"}</p></section><section className="journal-reading-highlight"><span>最想留住的瞬间</span><strong>{props.highlight || "一个安静而普通的瞬间"}</strong></section><section className="journal-reading-tomorrow"><span>写给明天</span><p>{props.tomorrow || "明天也慢慢来。"}</p></section></div>}
      </section>
    </article>}
    {props.reflections.length ? <section className="journal-archive"><header><div><span>日记索引</span><h3>最近写下的日子</h3></div><small>共 {props.reflections.length} 篇</small></header><div>{props.reflections.slice(0,8).map((item) => <article key={item.id}><time><strong>{item.reflection_date.slice(8)}</strong><span>{item.reflection_date.slice(5,7)}月</span></time><div><small>{item.mood || "平静"}</small><h4>{item.highlight || item.harvest || "安静的一天"}</h4><p>{item.harvest || item.tomorrow_note}</p></div></article>)}</div></section> : null}
  </main>;
}
