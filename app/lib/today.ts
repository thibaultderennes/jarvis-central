// What a day lists: checklist items for work, todos only for personal tasks. Pure (no imports) so `npm test` loads it.
// Today, Week, the sidebar badge and Home all count a day through dayList(), so their numbers agree.
//
// On a day's list, an item (not cancelled) shows when it is
//   carried  overdue and carried in by this morning's roll-forward (kv rollover.today, that date only);
//   due      due that day;
//   doing    in progress and yours or shared (today only: Claude's own in-progress items are builds, not your work);
//   planned  given a calendar block that day by the week's plan, or pinned to the day ("+ Today", or a work todo from
//            before items replaced them: a todo linked to an item shows as its item, never as a second row);
//   done     finished that day (it leaves the open rows and still counts in "N of M done").
// An item shows once a day whatever the number of reasons. Todos with no linked item (or whose item is gone) stay todos.
//
// Nothing here or on the pages that use it sets an item in progress: in progress on an item Claude owns or shares is
// the go for a build (agent/worker.mjs queueBuilds). The only writes from a day's list are done, reopen (back to
// todo), a new due date, and the day pin.

export type TodayWhy = "carried" | "due" | "doing" | "planned" | "done";
type Base = { project_id: string; id: string; due: string | null; status: string; critical: boolean; owner: string | null; estimate_minutes: number | null };
type TodoRef = { id: string; date: string | null; project_id: string | null; item_id: string | null; sort: number; done: boolean };
type BlockRef = { project_id: string; item_id: string; date: string; start: string };
/** `was`: why it is on the day, kept when it is done; `todo`: the day pin, if any; `time`: its first plan block that day. */
export type TodayRow<T> = { item: T; why: TodayWhy; was: Exclude<TodayWhy, "done">; late: boolean; todo: string | null; time: string | null };
export type DayList<T, D> = { open: TodayRow<T>[]; done: TodayRow<T>[]; personal: D[]; total: number; nDone: number; left: number; minutes: number };

export const DEFAULT_EST = 60; // minutes for an item without an estimate
const k = (x: { project_id: string; id: string }) => `${x.project_id}/${x.id}`;
const tk = (t: { project_id: string | null; item_id: string | null }) => (t.project_id && t.item_id ? `${t.project_id}/${t.item_id}` : null);

/**
 * The day's work rows: open ones first in the order to do them (critical, then most late, then carried, due, in
 * progress, planned by its block time), then the ones done. `doneOn` gives the local YYYY-MM-DD an item was finished.
 */
export function todayWork<T extends Base>({ day, today, items, todos = [], blocks = [], carried = [], doneOn }: {
  day: string; today: string; items: T[]; todos?: TodoRef[]; blocks?: BlockRef[]; carried?: string[]; doneOn: (i: T) => string | null;
}): { open: TodayRow<T>[]; done: TodayRow<T>[] } {
  const byKey = new Map(items.filter((i) => i.status !== "cancelled").map((i) => [k(i), i]));
  const rows = new Map<string, TodayRow<T>>();
  const put = (i: T | undefined, was: Exclude<TodayWhy, "done">) => {
    if (!i || rows.has(k(i))) return;
    rows.set(k(i), { item: i, why: i.status === "done" ? "done" : was, was, late: !!i.due && i.due < day, todo: null, time: null });
  };
  // A carried item given a new due date since ("→") is no longer carried.
  for (const key of carried) { const i = byKey.get(key); if (i && (i.status === "done" || (i.due && i.due < day))) put(i, "carried"); }
  for (const i of byKey.values()) if (i.due === day) put(i, "due");
  if (day === today) for (const i of byKey.values()) if (i.status === "doing" && i.owner !== "claude") put(i, "doing");
  const here = blocks.filter((b) => b.date === day).sort((a, b) => a.start.localeCompare(b.start));
  for (const b of here) put(byKey.get(`${b.project_id}/${b.item_id}`), "planned");
  const pins = todos.filter((t) => t.date === day && tk(t)).sort((a, b) => a.sort - b.sort);
  for (const t of pins) put(byKey.get(tk(t)!), "planned");
  for (const i of byKey.values()) if (i.status === "done" && doneOn(i) === day) put(i, "planned");
  for (const b of here) { const r = rows.get(`${b.project_id}/${b.item_id}`); if (r && !r.time) r.time = b.start; }
  for (const t of pins) { const r = rows.get(tk(t)!); if (r && !r.todo) r.todo = t.id; }

  const rank: Record<TodayWhy, number> = { carried: 0, due: 1, doing: 2, planned: 3, done: 4 };
  const all = [...rows.values()];
  const open = all.filter((r) => r.why !== "done").sort((a, b) =>
    Number(b.item.critical) - Number(a.item.critical) || Number(b.late) - Number(a.late)
    || (a.late && b.late ? a.item.due!.localeCompare(b.item.due!) : 0) || rank[a.why] - rank[b.why]
    || (a.time || "99").localeCompare(b.time || "99"));
  return { open, done: all.filter((r) => r.why === "done") };
}

/** Minutes of open work on the list (each item's estimate, DEFAULT_EST when unknown). */
export const workLoad = (rows: { item: { estimate_minutes: number | null } }[]) => rows.reduce((s, r) => s + (r.item.estimate_minutes || DEFAULT_EST), 0);

/**
 * Todos that stay todos: not linked to an item, or linked to one that no longer exists. `known` holds the `project/id`
 * of every item of an active project (cancelled ones too: their todos are closed with them and leave the list).
 */
export const isPersonal = (t: { project_id: string | null; item_id: string | null }, known?: Set<string>) => { const key = tk(t); return !key || (!!known && !known.has(key)); };

/**
 * One day, counted once: its item rows, its personal todos, and the numbers every page shows for it
 * (total = rows + personal todos; nDone; left = still open; minutes = open work against the focus cap).
 * An item with a linked todo is one row and one count: the todo is only its pin to the day.
 */
export function dayList<T extends Base, D extends TodoRef>(a: {
  day: string; today: string; items: T[]; todos: D[]; blocks?: BlockRef[]; carried?: string[]; doneOn: (i: T) => string | null;
}): DayList<T, D> {
  const known = new Set(a.items.map(k));
  const w = todayWork(a);
  const personal = a.todos.filter((t) => t.date === a.day && isPersonal(t, known)).sort((x, y) => x.sort - y.sort);
  const pDone = personal.filter((t) => t.done).length;
  return { ...w, personal, total: w.open.length + w.done.length + personal.length, nDone: w.done.length + pDone, left: w.open.length + personal.length - pDone, minutes: workLoad(w.open) };
}
