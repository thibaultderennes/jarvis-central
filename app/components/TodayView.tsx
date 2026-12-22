"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createTodo, finishItem, placeTodo, removeTodo, reopenItem, setDue, toggleTodo } from "@/lib/actions";
import type { Todo } from "@/lib/data";
import type { Day, DayBlock, WorkRow } from "@/lib/board";
import { DEFAULT_EST, workLoad } from "@/lib/today";
import type { CalEvent } from "@/lib/calendar";
import { focusFit } from "@/lib/meetings";
import { lateLabel, type Waiting } from "@/lib/rollover";
import { EditTitle, type BItem } from "./Board";
import { Ack, imeGuard, useSubmit } from "./Submit";
import { logOpen } from "./LogOpen";
import { Glyph, HeaderVec } from "@/components/brand";
import { Icon } from "./icons";
import OverdueQueue from "./OverdueQueue";
import { overdueQueue } from "@/lib/overdue";

type P = { id: string; name: string; color: string };
type Props = {
  day: string; today: string; label: string; dateLine: string; prev: { d: string; l: string }; next: { d: string; l: string };
  /** Personal todos (the day's and Someday): a todo linked to a checklist item shows as that item, in `work`. */
  todos: Todo[]; events: CalEvent[]; calendarOn: boolean; calendarError?: string; backlog: BItem[];
  /** The day's checklist items (due, in progress, planned) and plan blocks: lib/today.ts. */
  work: Day;
  projects: P[]; nowTime: string; capMinutes: number; meetingMinutes: Record<string, number>; unplanned: { project_id: string; item_id: string; title: string; reason: string }[];
  /** What this morning's roll-forward couldn't fit (kv rollover.today), shown only on that day. */
  waiting?: Waiting | null;
};
const addDays = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const fmt = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { timeZone: "UTC", month: "short", day: "numeric" });
const hours = (m: number) => (m >= 60 ? `${Math.round(m / 30) / 2} h` : `${m} min`);
const key = (i: { project_id: string; id: string }) => `${i.project_id}/${i.id}`;
const mins = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3, 5);
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const byOrder = (a: Todo, b: Todo) => a.sort - b.sort;
type Local = { ticked: Set<string>; gone: Set<string>; pulled: WorkRow[] };
const none = (): Local => ({ ticked: new Set(), gone: new Set(), pulled: [] });

export default function TodayView(props: Props) {
  const { day, today, projects, capMinutes } = props;
  const isToday = day === today;
  const pmap = useMemo(() => Object.fromEntries(projects.map((p) => [p.id, p])), [projects]);
  const [todos, setTodos] = useState(props.todos);
  useEffect(() => setTodos(props.todos), [props.todos]);
  // Until the server confirms and the page refreshes: rows ticked here, rows moved off the day, and items pulled in.
  const [local, setLocal] = useState<Local>(none);
  useEffect(() => setLocal(none()), [props.backlog, props.work]);
  const [, start] = useTransition();
  const [msg, setMsg] = useState("");
  const run = (fn: () => Promise<unknown>) => start(async () => { try { setMsg(""); await fn(); } catch { setMsg("Couldn't save that. Check your connection and try again."); setTodos(props.todos); setLocal(none()); } });

  // Todos are personal tasks; work is the checklist items.
  const list = todos.filter((t) => t.date === day).sort(byOrder);
  const open = list.filter((t) => !t.done), done = list.filter((t) => t.done);
  const someday = todos.filter((t) => !t.date && !t.done).sort(byOrder);
  const rows = [...props.work.open, ...local.pulled.filter((r) => !props.work.open.some((x) => key(x.item) === key(r.item)))].filter((r) => !local.gone.has(key(r.item)));
  const work = rows.filter((r) => !local.ticked.has(key(r.item)));
  const justDone = rows.filter((r) => local.ticked.has(key(r.item)));
  const workDone = [...props.work.done.filter((r) => !local.gone.has(key(r.item))), ...justDone];
  const onList = new Set([...rows, ...props.work.done].map((r) => key(r.item)));
  const backlog = props.backlog.filter((i) => !local.gone.has(key(i)) && !onList.has(key(i)));
  // Every overdue open item, on the list or not: its own panel on today, critical first (lib/overdue.ts).
  const overdue = useMemo(() => overdueQueue(props.backlog, today).map((i) => ({ ...i, due: i.due! })), [props.backlog, today]);
  const coming = backlog.filter((i) => !(i.due && i.due < today));
  const suggest = props.unplanned.filter((u) => !onList.has(`${u.project_id}/${u.item_id}`));

  // Load: each open item on the list weighs its estimate; personal todos weigh nothing. Counts: every row, once.
  const load = workLoad(work);
  const total = list.length + work.length + workDone.length, nDone = done.length + workDone.length;

  const toggle = (t: Todo) => { setTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x))); run(() => toggleTodo(t.id)); };
  const move = (t: Todo, date: string | null) => { setTodos((xs) => xs.map((x) => (x.id === t.id ? { ...x, date, sort: 1e9 } : x))); run(() => placeTodo(t.id, date, [])); };
  const del = (t: Todo) => { setTodos((xs) => xs.filter((x) => x.id !== t.id)); run(() => removeTodo(t.id)); };
  const reorder = (ids: string[]) => {
    const order = [...ids, ...done.map((t) => t.id)];
    setTodos((xs) => xs.map((x) => (order.includes(x.id) ? { ...x, sort: order.indexOf(x.id) + 1 } : x)));
    run(() => placeTodo(ids[0], day, order));
  };
  const nudge = (t: Todo, dir: -1 | 1) => { const ids = open.map((x) => x.id), i = ids.indexOf(t.id), j = i + dir; if (j < 0 || j >= ids.length) return; reorder(arrayMove(ids, i, j)); };
  const drop = (k: string) => setLocal((l) => ({ ...l, gone: new Set(l.gone).add(k) }));
  // "+ Today" sets the item's due date to this day (setDue, the same logged path as on the project page). It makes no
  // todo and never changes the item's status or owner: in progress on an item Claude owns or shares is the go for a
  // build, given only on the project page.
  const pull = (it: { project_id: string; id: string; title: string }) => {
    const item: BItem = props.backlog.find((i) => key(i) === key(it)) || { project_id: it.project_id, id: it.id, title: it.title, due: null, status: "todo", critical: false, owner: null, secName: "", estimate_minutes: null };
    setLocal((l) => ({ ...l, pulled: [...l.pulled, { item: { ...item, due: day }, why: "due", was: "due", late: false, todo: null, time: null }] }));
    run(() => setDue(it.project_id, it.id, day));
  };
  const finish = (it: BItem) => { setLocal((l) => ({ ...l, ticked: new Set(l.ticked).add(key(it)) })); run(() => finishItem(it.project_id, it.id)); };
  // Unticking reopens as to do, never in progress.
  const reopen = (it: BItem) => { drop(key(it)); run(() => reopenItem(it.project_id, it.id)); };
  // "→" on a work row: a due row moves its due date, a row here through an old linked todo moves that todo; rows
  // here only because they are in progress or have a calendar block stay.
  const canShift = (r: WorkRow) => r.was === "due" || (r.was === "planned" && !!r.todo);
  const later = (r: WorkRow, date: string) => {
    drop(key(r.item));
    run(async () => {
      if (r.was === "due") await setDue(r.item.project_id, r.item.id, date);
      if (r.todo) await placeTodo(r.todo, date, []);
    });
  };
  const unpin = (r: WorkRow) => { const id = r.todo; if (!id) return; drop(key(r.item)); run(() => removeTodo(id)); };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onEnd = (e: DragEndEvent) => { const ids = open.map((x) => x.id), a = ids.indexOf(String(e.active.id)), b = ids.indexOf(String(e.over?.id)); if (a >= 0 && b >= 0 && a !== b) reorder(arrayMove(ids, a, b)); };

  const evs = props.events.filter((e) => e.date === day);
  const nowM = isToday ? mins(props.nowTime) : day < today ? 1e4 : -1;
  const nextEv = isToday ? evs.find((e) => !e.allDay && e.startTime && mins(e.startTime) >= nowM) : undefined;
  // Meetings come out of the day's focus first: the work is measured against what is left.
  const meet = props.meetingMinutes[day] || 0, fit = focusFit(capMinutes, meet, load), over = fit.over > 0;
  const tom = addDays(day, 1);

  return (
    <div className="td">
      <header className="td-head">
        <div className="td-ttl">
          <h1 className="page"><Glyph n="today" />{props.label}</h1>
          {isToday && <span className="td-date">{props.dateLine}</span>}
          <HeaderVec n="today" />
        </div>
        <nav className="daynav" aria-label="Change day">
          <Link href={`/today?d=${props.prev.d}`} aria-label="Previous day">‹ {props.prev.l}</Link>
          {!isToday && <Link href="/today">Today</Link>}
          <Link href={`/today?d=${props.next.d}`} aria-label="Next day">{props.next.l} ›</Link>
        </nav>
        <div className="td-stats">
          <span className="td-prog"><b>{nDone}</b> of {total} done</span>
          <span className={`td-load${over ? " over" : ""}`} title={`Work left, from the estimates of the checklist items on the list (${DEFAULT_EST} min when unknown), against ${hours(capMinutes)} of focus a day${meet ? ` less ${hours(meet)} of meetings` : ""}`}>
            <span className="td-bar" aria-hidden="true"><i style={{ width: `${fit.fill}%` }} /></span>
            ~{hours(load)} of {hours(fit.free)} focus{meet ? ` after ${hours(meet)} of meetings` : ""}{over ? ` · over by ${hours(fit.over)}` : ""}
          </span>
        </div>
      </header>
      {msg && <div className="due late" role="alert">{msg}</div>}
      {over && meet > 0 && day >= today && (
        <p className="td-warn" role="status">
          <b>{isToday ? "Today" : "This day"} doesn&apos;t fit.</b> Meetings take {hours(meet)}, which leaves {fit.free ? `${hours(fit.free)} of focus` : "no focus time"} for ~{hours(load)} of work. Move about {hours(fit.over)} to another day.
        </p>
      )}
      {props.waiting && <WaitingLine w={props.waiting} pmap={Object.fromEntries(projects.map((p) => [p.id, p]))} />}

      <div className="td-grid">
        <section className="panel td-main" aria-label={`${props.label}'s list`}>
          <QuickAdd day={day} projects={projects} />
          <DndContext id="jarvis-today" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onEnd}>
            <SortableContext items={open.map((t) => t.id)} strategy={verticalListSortingStrategy}>
              <ol className="td-list">
                {work.map((r, n) => <ItemRow key={key(r.item)} r={r} p={pmap[r.item.project_id]} next={n === 0} day={day} onDone={() => finish(r.item)}
                  onTomorrow={canShift(r) ? () => later(r, tom) : undefined} onUnpin={r.was === "planned" && r.todo && !r.time ? () => unpin(r) : undefined} />)}
                {open.map((t, i) => (
                  <Row key={t.id} t={t} p={t.project_id ? pmap[t.project_id] : undefined} next={!work.length && i === 0} late={false}
                    onToggle={() => toggle(t)} onTomorrow={() => move(t, tom)} onDate={(d) => move(t, d)} onSomeday={() => move(t, null)} onDelete={() => del(t)} onNudge={(d) => nudge(t, d)} />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
          {!open.length && !work.length && (
            <div className="empty td-empty">{total ? "All done for the day." : `Nothing on ${isToday ? "today" : "this day"} yet. Checklist items due ${isToday ? "today or in progress" : "this day"} show here. Type above and press Enter to add a personal todo, or use + ${isToday ? "Today" : "Day"} under Later to make an item due ${isToday ? "today" : "this day"}.`}</div>
          )}
          {done.length + workDone.length > 0 && (
            <details className="td-done">
              <summary data-track="Done today">Done <span className="ct">{done.length + workDone.length}</span></summary>
              <ol className="td-list">
                {workDone.map((r) => <ItemRow key={key(r.item)} r={r} p={pmap[r.item.project_id]} next={false} day={day} done onDone={justDone.includes(r) ? undefined : () => reopen(r.item)} />)}
                {done.map((t) => <Row key={t.id} t={t} p={t.project_id ? pmap[t.project_id] : undefined} next={false} late={false} onToggle={() => toggle(t)} onDelete={() => del(t)} />)}
              </ol>
            </details>
          )}
        </section>

        <Agenda events={evs} todos={list} blocks={props.work.blocks} on={props.calendarOn} error={props.calendarError} nowM={nowM} pmap={pmap} nextEv={nextEv} />

        {overdue.length > 0 && (
          <section id="td-overdue" className="panel td-overdue" aria-labelledby="h-overdue">
            <div className="td-oqh"><h2 className="ph-t" id="h-overdue">Overdue</h2><span className="hint">every project, critical first</span></div>
            <OverdueQueue items={overdue} projects={pmap} today={today} page="/today" limit={10} />
          </section>
        )}

        <details className="panel td-later">
          <summary data-track="Later">
            <span className="ph-t">Later</span>
            <span className="td-counts">
              <span>{coming.length} coming up</span>
              <span>{someday.length} someday</span>
              {suggest.length > 0 && <span>{suggest.length} from the plan</span>}
            </span>
          </summary>
          <Later coming={coming} someday={someday} suggest={suggest} pmap={pmap} projects={projects} today={today} isToday={isToday}
            onPull={pull} onTodo={(t) => move(t, day)} onDelete={del} />
        </details>
      </div>
    </div>
  );
}

function Row({ t, p, next, late, est, onToggle, onTomorrow, onDate, onSomeday, onDelete, onNudge }: {
  t: Todo; p?: P; next: boolean; late: boolean; est?: number; onToggle: () => void; onTomorrow?: () => void; onDate?: (d: string) => void; onSomeday?: () => void; onDelete: () => void; onNudge?: (d: -1 | 1) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: t.id, disabled: t.done });
  const [editing, setEditing] = useState(false), [menu, setMenu] = useState(false);
  const tmp = t.id.startsWith("tmp-");
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} data-c={p?.color || (t.kind === "work" ? "other" : "life")}
      className={`td-row${next ? " next" : ""}${menu ? " menu" : ""}${t.done ? " done" : ""}${late && !t.done ? " late" : ""}${isDragging ? " dragging" : ""}`}
      onKeyDown={(e) => { if (onNudge && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && !(e.target as HTMLElement).matches("input")) { e.preventDefault(); onNudge(e.key === "ArrowUp" ? -1 : 1); } }}>
      {t.done ? <span /> : <button className="grip" aria-label={`Reorder ${t.title} (drag, or Alt+↑/↓)`} {...attributes} {...listeners}>⠿</button>}
      <button className="ck" aria-label={`${t.done ? "Mark not done" : "Mark done"}: ${t.title}`} disabled={tmp} onClick={onToggle}>✓</button>
      <span className="tt" onDoubleClick={() => !tmp && setEditing(true)}>
        {next && <span className="td-tag"><Icon n="start" size={13} />Next up</span>}
        {editing ? <EditTitle t={t} onDone={() => setEditing(false)} /> : <span className="ti">{t.title}</span>}
        <small>
          {t.time && <span className="tm">{t.time}</span>}
          {p ? <Link href={`/p/${p.id}`}>{p.name}{t.item_id ? ` · ${t.item_id}` : ""}</Link> : t.kind === "life" ? "Personal" : null}
          {est ? <span>~{hours(est)}</span> : null}
          {late && !t.done && <b className="latetag">overdue</b>}
        </small>
      </span>
      <button className="td-dots" aria-expanded={menu} aria-label={`More actions: ${t.title}`} onClick={() => setMenu(!menu)}>⋯</button>
      <span className="acts">
        {onTomorrow && <button title="Move to the next day" aria-label={`Move ${t.title} to the next day`} onClick={onTomorrow} disabled={tmp}>→</button>}
        {onDate && <input type="date" className="movedate" aria-label={`Move ${t.title} to a day`} title="Move to a day" value="" disabled={tmp} onChange={(e) => e.target.value && onDate(e.target.value)} />}
        {onSomeday && <button title="Move to someday" aria-label={`Move ${t.title} to someday`} onClick={onSomeday} disabled={tmp}>↓</button>}
        <button title="Delete" aria-label={`Delete ${t.title}`} onClick={onDelete} disabled={tmp}>×</button>
      </span>
    </li>
  );
}

const WHY: Record<WorkRow["was"], string> = { due: "", doing: "in progress", planned: "planned" };
/** A checklist item on the day's list. Ticking it marks the item done; nothing on the row sets it in progress. */
function ItemRow({ r, p, next, day, done, onDone, onTomorrow, onUnpin }: { r: WorkRow; p?: P; next: boolean; day: string; done?: boolean; onDone?: () => void; onTomorrow?: () => void; onUnpin?: () => void }) {
  const it = r.item, why = it.status === "doing" && r.was !== "doing" ? `${WHY[r.was]}${WHY[r.was] ? " · " : ""}in progress` : WHY[r.was];
  return (
    <li className={`td-row item${next ? " next" : ""}${done ? " done" : ""}${it.critical && !done ? " crit" : ""}${r.late && !done ? " late" : ""}`} data-c={p?.color}>
      <span className="grip" aria-hidden="true" />
      <button className="ck" aria-label={`${done ? "Mark not done" : "Mark done"}: ${it.title}`} disabled={!onDone} onClick={onDone}>✓</button>
      <span className="tt">
        {next && <span className="td-tag"><Icon n="start" size={13} />Next up</span>}
        <span className="ti">{it.title}</span>
        <small>
          {r.time && <span className="tm">{r.time}</span>}
          <Link href={`/p/${it.project_id}`}>{p?.name || it.project_id} · {it.id}</Link>
          {it.due && <span>due {it.due === day ? "this day" : fmt(it.due)}</span>}
          {why && <span>{why}</span>}
          {it.critical && !done && <b className="latetag">critical</b>}
          {r.late && !done && <b className="latetag">overdue</b>}
          {it.estimate_minutes ? <span>~{hours(it.estimate_minutes)}</span> : null}
          {it.owner === "claude" ? <span>Claude</span> : it.owner === "both" ? <span>you and Claude</span> : null}
        </small>
      </span>
      <span className="acts">
        {onTomorrow && <button title={r.was === "planned" ? "Move it to the next day" : "Move its due date to the next day"} aria-label={`${r.was === "planned" ? "Move to" : "Due"} the next day: ${it.title}`} onClick={onTomorrow}>→</button>}
        {onUnpin && <button title="Take it off this day (the item stays on its checklist)" aria-label={`Take off this day: ${it.title}`} onClick={onUnpin}>×</button>}
      </span>
    </li>
  );
}

/** Enter adds. "14:00 call the bank" sets the time; time and project also sit behind "More". Text stays if the save fails. */
function QuickAdd({ day, projects }: { day: string; projects: P[] }) {
  const [title, setTitle] = useState(""), [time, setTime] = useState(""), [proj, setProj] = useState(""), [more, setMore] = useState(false);
  const s = useSubmit();
  return (
    <form className="td-add" onKeyDown={imeGuard} onSubmit={(e) => {
      e.preventDefault(); let v = title.trim(), tm = time; if (!v || s.pending) return;
      const m = /^([01]?\d|2[0-3])[:h]([0-5]\d)\s+(.+)$/.exec(v); if (m && !tm) { tm = `${m[1].padStart(2, "0")}:${m[2]}`; v = m[3]; }
      s.submit(async () => (await createTodo({ date: day, title: v, time: tm || null, project_id: proj || null, kind: proj ? "work" : "life" })) ?? { error: "Couldn't add that todo: check the title." },
        { ok: "Added", onOk: () => { setTitle(""); setTime(""); } });
    }}>
      <span className="plus" aria-hidden="true">+</span>
      <input id="qa-title-d" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a todo, Enter to save (“14:00 call the bank” sets a time)" aria-label="New todo" autoComplete="off" />
      <button type="button" className="btn ghost sm" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "More"}</button>
      <button className="btn sm" disabled={!title.trim() || s.pending}>{s.pending ? "Adding…" : "Add"}</button>
      {more && (
        <span className="td-opts">
          <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time (optional)" />
          <select className="select" value={proj} onChange={(e) => setProj(e.target.value)} aria-label="Personal or project">
            <option value="">Personal</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </span>
      )}
      <Ack s={s} busy="Adding…" />
    </form>
  );
}

const PX = 38; // pixels per hour on the agenda
function Agenda({ events, todos, blocks, on, error, nowM, pmap, nextEv }: { events: CalEvent[]; todos: Todo[]; blocks: DayBlock[]; on: boolean; error?: string; nowM: number; pmap: Record<string, P>; nextEv?: CalEvent }) {
  const [open, setOpen] = useState(false);
  // calendar_view: the agenda is on screen beside the day (wide screens), or opened from its header (narrow ones).
  const body = useRef<HTMLDivElement>(null);
  const shown = () => !!body.current && getComputedStyle(body.current).display !== "none";
  useEffect(() => { if (on && shown()) logOpen("calendar_view", "/today", { via: "agenda" }); }, [on]);
  const allDay = events.filter((e) => e.allDay);
  // Calendar events, the week plan's blocks for checklist items (calendar time, not todos), and timed personal todos.
  const timedTodos = todos.filter((t) => t.time);
  const entries = [
    ...events.filter((e) => !e.allDay && e.startTime).map((e) => ({ id: e.id, kind: "ev", title: e.title, s: mins(e.startTime!), e: e.endTime ? Math.max(mins(e.endTime), mins(e.startTime!) + 15) : mins(e.startTime!) + 30, c: undefined as string | undefined, done: false, sub: e.location })),
    ...blocks.map((b, i) => ({ id: b.uid || `blk-${i}`, kind: "todo", title: b.title, s: mins(b.start), e: Math.max(mins(b.end), mins(b.start) + 15), c: pmap[b.project_id]?.color, done: b.status === "done", sub: "" })),
    ...timedTodos.map((t) => ({ id: t.id, kind: "todo", title: t.title, s: mins(t.time!), e: mins(t.time!) + 30, c: t.project_id ? pmap[t.project_id]?.color : "life", done: t.done, sub: "" })),
  ].sort((a, b) => a.s - b.s || b.e - a.e);
  // Side-by-side lanes for overlaps.
  const lanes: number[] = [], placed = entries.map((x) => { let l = lanes.findIndex((end) => end <= x.s); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = x.e; return { ...x, lane: l }; });
  const cols = (x: (typeof placed)[number]) => Math.max(...placed.filter((y) => y.s < x.e && y.e > x.s).map((y) => y.lane)) + 1;
  const h0 = Math.min(8, ...entries.map((x) => Math.floor(x.s / 60))), h1 = Math.max(18, ...entries.map((x) => Math.ceil(x.e / 60)));
  const timed = entries.length;
  const summary = !on && !timed ? "Calendar not connected" : `${events.length} event${events.length === 1 ? "" : "s"} · ${blocks.length + timedTodos.length} planned${nextEv ? ` · next ${nextEv.startTime}` : ""}`;
  return (
    <section className={`panel td-rail${open ? " open" : ""}`} aria-labelledby="h-agenda">
      <h2 className="td-railh" id="h-agenda">
        <button className="td-railhead" aria-expanded={open} data-track={open ? "Close the agenda" : "Open the agenda"} onClick={() => { if (on && !shown()) logOpen("calendar_view", "/today", { via: "agenda" }); setOpen(!open); }}><span className="ph-t">Agenda</span><span className="hint">{summary}</span><span className="chev" aria-hidden="true">▾</span></button>
      </h2>
      <div className="td-railbody" ref={body}>
        {!on && <div className="empty">Google Calendar isn&apos;t connected yet. Add your calendar&apos;s secret iCal address in the site settings and appointments show here.</div>}
        {on && error && <div className="empty">Couldn&apos;t read your calendar just now: {error}. It tries again every 5 minutes.</div>}
        {allDay.length > 0 && <div className="td-allday">{allDay.map((e) => <span key={e.id}>{e.title}</span>)}</div>}
        <div className="td-time" style={{ height: (h1 - h0) * PX }}>
          {Array.from({ length: h1 - h0 }, (_, i) => <div key={i} className="hr" style={{ top: i * PX }}><span>{hhmm((h0 + i) * 60)}</span></div>)}
          {placed.map((x) => {
            const n = cols(x), past = x.e <= nowM;
            return (
              <div key={x.id} className={`blk k-${x.kind}${x.done ? " done" : ""}${past ? " past" : ""}${x.s <= nowM && x.e > nowM ? " now" : ""}`} data-c={x.c}
                style={{ top: ((x.s - h0 * 60) / 60) * PX, height: Math.max(16, ((x.e - x.s) / 60) * PX - 2), left: `calc(42px + (100% - 46px) * ${x.lane / n})`, width: `calc((100% - 46px) / ${n} - 2px)` }}
                title={`${hhmm(x.s)}–${hhmm(x.e)} ${x.title}${x.sub ? ` · ${x.sub}` : ""}`}>
                <span className="tm">{hhmm(x.s)}</span> {x.title}
              </div>
            );
          })}
          {nowM >= h0 * 60 && nowM <= h1 * 60 && <div className="nowline" style={{ top: ((nowM - h0 * 60) / 60) * PX }} aria-label={`Now, ${hhmm(nowM)}`} />}
        </div>
        {on && !error && !timed && !allDay.length && <div className="empty">Nothing on the calendar and nothing planned at a set time.</div>}
      </div>
    </section>
  );
}

function Later({ coming, someday, suggest, pmap, projects, today, isToday, onPull, onTodo, onDelete }: {
  coming: BItem[]; someday: Todo[]; suggest: Props["unplanned"]; pmap: Record<string, P>; projects: P[]; today: string; isToday: boolean;
  onPull: (it: { project_id: string; id: string; title: string }) => void; onTodo: (t: Todo) => void; onDelete: (t: Todo) => void;
}) {
  const [filter, setFilter] = useState("all"), [all, setAll] = useState(false);
  const add = isToday ? "+ Today" : "+ Day";
  const shown = coming.filter((i) => filter === "all" || i.project_id === filter);
  const line = (i: BItem, acts: React.ReactNode) => (
    <div key={key(i)} className={`td-lrow${i.critical ? " crit" : ""}`} data-c={pmap[i.project_id]?.color}>
      <i className="dot" />
      <span className="tt"><Link href={`/p/${i.project_id}`} title={i.title}>{i.title}</Link><small>{pmap[i.project_id]?.name} · {i.secName}{i.status === "doing" ? " · in progress" : ""}{i.owner === "claude" ? " · Claude" : ""}{i.critical ? " · critical" : ""}{i.estimate_minutes ? ` · ~${hours(i.estimate_minutes)}` : ""}</small></span>
      <span className={`due${i.due && i.due < today ? " late" : ""}`}>{i.due ? fmt(i.due) : ""}</span>
      <span className="sacts">{acts}</span>
    </div>
  );
  return (
    <div className="td-laterbody">
      {suggest.length > 0 && (
        <div className="td-grp">
          <div className="bgroup"><span className="lbl">The plan couldn&apos;t fit</span><span className="ct">{suggest.length}</span></div>
          {suggest.map((u) => (
            <div key={`${u.project_id}/${u.item_id}`} className="td-lrow" data-c={pmap[u.project_id]?.color}>
              <i className="dot" />
              <span className="tt"><Link href={`/p/${u.project_id}`}>{u.title}</Link><small>{pmap[u.project_id]?.name}{u.reason ? ` · ${u.reason}` : ""}</small></span>
              <span /><span className="sacts"><button className="btn ghost sm" title="Sets its due date to this day" onClick={() => onPull({ project_id: u.project_id, id: u.item_id, title: u.title })}>{add}</button></span>
            </div>
          ))}
        </div>
      )}
      <div className="td-grp">
        <div className="bgroup"><span className="lbl">Coming up</span><span className="ct">{coming.length}</span><span className="hint">in progress, or due in the next two weeks</span></div>
        {coming.length > 0 && projects.some((p) => coming.some((i) => i.project_id === p.id)) && (
          <div className="chips td-chips" role="group" aria-label="Filter by project">
            <button className="chip" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All</button>
            {projects.filter((p) => coming.some((i) => i.project_id === p.id)).map((p) => <button key={p.id} className="chip" aria-pressed={filter === p.id} onClick={() => setFilter(p.id)} data-c={p.color}><i className="dot" /> {p.name}</button>)}
          </div>
        )}
        {(all ? shown : shown.slice(0, 8)).map((i) => line(i, <button className="btn ghost sm" title="Sets its due date to this day" onClick={() => onPull(i)}>{add}</button>))}
        {shown.length > 8 && <button className="td-more" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${shown.length}`}</button>}
        {!coming.length && <div className="empty">Nothing due in the next two weeks.</div>}
      </div>
      <div className="td-grp">
        <div className="bgroup"><span className="lbl">Someday</span><span className="ct">{someday.length}</span><span className="hint">todos without a day</span></div>
        {someday.map((t) => (
          <div key={t.id} className="td-lrow" data-c={t.project_id ? pmap[t.project_id]?.color : "life"}>
            <i className="dot" /><span className="tt"><span>{t.title}</span><small>{t.project_id ? pmap[t.project_id]?.name : "Personal"}</small></span><span />
            <span className="sacts"><button className="btn ghost sm" onClick={() => onTodo(t)}>{add}</button><button className="btn ghost sm" aria-label={`Delete ${t.title}`} onClick={() => onDelete(t)}>×</button></span>
          </div>
        ))}
        {!someday.length && <div className="empty">Use ↓ on a todo to park it here.</div>}
      </div>
    </div>
  );
}

/** "N tasks are waiting": late work the morning roll-forward couldn't fit, so it doesn't slip out of sight. */
function WaitingLine({ w, pmap }: { w: Waiting; pmap: Record<string, P> }) {
  const crit = w.tasks.filter((t) => t.critical).length;
  return (
    <details className="td-waiting" data-track-section="Waiting">
      <summary data-track="Late tasks waiting">
        <b>{w.count} late {w.count === 1 ? "task is" : "tasks are"} waiting</b>
        {crit > 0 && <> · {crit} critical</>}
        {" · "}{w.full && w.load ? `this morning today was already at ${w.load.before} of ${w.load.cap} focus min` : "this morning's carry-over cap was reached"}
      </summary>
      <p>{w.full ? "Finish or move something on today's list to make room; tomorrow morning they come first. A task waiting with no room is never pushed into an over-full day." : "They stay on their day for now; tomorrow morning they come first."}</p>
      <ul>
        {w.tasks.slice(0, 15).map((t, i) => {
          const pid = t.key?.split("/")[0], p = pid ? pmap[pid] : undefined;
          return (
            <li key={i}>
              {t.critical && <span className="due late">critical</span>}
              <span className="ti">{t.title}</span>
              <small>{p ? <Link href={`/p/${p.id}`}>{p.name}{t.key ? ` · ${t.key.split("/")[1]}` : ""}</Link> : null} · {lateLabel(t.overdue)}</small>
            </li>
          );
        })}
      </ul>
      {w.count > 15 && <p>And {w.count - 15} more. Run <code>node agent/rollover.mjs --dry-run</code> on the Mac for the full list.</p>}
    </details>
  );
}
