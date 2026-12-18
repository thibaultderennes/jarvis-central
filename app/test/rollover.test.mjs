// The daily roll-forward (agent/rollover.mjs): pure logic, no network. It only moves personal todos: overdue checklist
// items are not carried (each is in the Overdue panel on Today), and no todo is ever made for an item.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { rollForward, describe } from "../../agent/rollover.mjs";
import { waitingFor, lateLabel } from "../lib/rollover.ts";

const S = { rollover_max_per_day: 5, rollover_flag_after: 3, work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"], weekends: "overflow" };
const TUE = "2026-10-06", MON = "2026-10-05", FRI = "2026-10-02", SAT = "2026-10-03";
let n = 0;
const todo = (o = {}) => ({ id: `t${++n}`, title: `Todo ${n}`, date: MON, done: false, project_id: null, item_id: null, sort: n, rollovers: 0, rolled_from: null, rolled_at: null, ...o });

/** Apply a result as the API would (todos moved or parked), for repeat-run checks. */
const apply = (todos, r) => todos.map((t) => {
  const m = r.moves.find((x) => x.id === t.id);
  if (m) return { ...t, date: m.date, sort: m.sort, time: null, rollovers: m.rollovers, rolled_from: m.rolled_from, rolled_at: m.rolled_at };
  return r.parks.some((p) => p.id === t.id) ? { ...t, date: null } : t;
});
const empty = (r) => !r.moves.length && !r.parks.length;

test("nothing late: nothing moves", () => {
  const r = rollForward({ today: TUE, todos: [todo({ date: TUE }), todo({ date: "2026-10-07" }), todo({ date: MON, done: true }), todo({ date: null })], settings: S });
  assert.ok(r.workday);
  assert.ok(empty(r));
  assert.equal(r.waiting.length, 0);
  assert.deepEqual(describe(r), ["Nothing to carry."]);
});

test("one undone personal todo: carried to the top of today, untimed", () => {
  const today = [todo({ date: TUE, sort: 1 }), todo({ date: TUE, sort: 2 })];
  const late = todo({ date: MON, time: "10:00" });
  const r = rollForward({ today: TUE, todos: [...today, late], settings: S });
  assert.equal(r.moves.length, 1);
  const m = r.moves[0];
  assert.deepEqual({ id: m.id, date: m.date, time: m.time, rollovers: m.rollovers, rolled_from: m.rolled_from, rolled_at: m.rolled_at }, { id: late.id, date: TUE, time: null, rollovers: 1, rolled_from: MON, rolled_at: TUE });
  assert.ok(m.sort < 1, "above today's list");
});

test("overdue checklist items are not carried and get no todo; todos linked to an item stay put", () => {
  const todos = [todo({ date: MON, project_id: "app", item_id: "a", source: "plan" }), todo({ date: MON, project_id: "app", item_id: "b", rollovers: 3 }), todo({ date: MON })];
  // items passed by an older caller are ignored
  const r = rollForward({ today: TUE, todos, items: [{ project_id: "app", id: "late", status: "todo", due: "2026-10-01", owner: "founder" }], settings: S });
  assert.deepEqual(r.moves.map((m) => m.id), [todos[2].id]);
  assert.equal(r.parks.length, 0);
  assert.deepEqual(Object.keys(r).sort(), ["carried", "moves", "parks", "waiting", "workday"], "no adds, no item list, no flags");
  for (const w of [...r.moves, ...r.parks]) for (const f of ["status", "owner", "due", "item_id", "refine"]) assert.equal(f in w, false, `${f} in ${JSON.stringify(w)}`);
});

test("the script makes no todo and writes nothing to an item", () => {
  const src = fs.readFileSync(new URL("../../agent/rollover.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /api\("POST"/, "no POST at all: it only moves and parks existing todos");
  assert.doesNotMatch(src, /\/api\/agent\/items/, "it neither reads nor writes items");
});

test("order: most days overdue first, then the old day's order", () => {
  const a = todo({ date: MON, sort: 2 }), b = todo({ date: MON, sort: 1 }), c = todo({ date: FRI, rolled_from: "2026-09-29" });
  const r = rollForward({ today: TUE, todos: [a, b, c], settings: S });
  assert.deepEqual([...r.moves].sort((x, y) => x.sort - y.sort).map((m) => m.id), [c.id, b.id, a.id]);
});

test("the daily cap: the rest wait and are named", () => {
  const todos = Array.from({ length: 9 }, () => todo({ date: MON }));
  const r = rollForward({ today: TUE, todos, settings: S });
  assert.equal(r.moves.length, 5);
  assert.equal(r.carried, 5);
  assert.equal(r.waiting.length, 4);
  assert.match(r.waiting[0].reason, /cap/);
  assert.equal(r.waiting[0].key, null);
});

test("repeat run the same day changes nothing", () => {
  const todos0 = [todo({ date: "2026-09-30", rollovers: 3 }), ...Array.from({ length: 7 }, () => todo({ date: MON })), todo({ date: TUE })];
  const first = rollForward({ today: TUE, todos: todos0, settings: S });
  assert.equal(first.moves.length, 5);
  assert.equal(first.parks.length, 1);
  const second = rollForward({ today: TUE, todos: apply(todos0, first), settings: S });
  assert.ok(empty(second), JSON.stringify(second));
  assert.equal(second.waiting.length, 2, "the cap already counts this morning's carries");
});

test("weekend gap: nothing runs on Saturday; Monday carries Friday's once, three days overdue", () => {
  const t = todo({ date: FRI, rollovers: 1, rolled_from: "2026-10-01" });
  const sat = rollForward({ today: SAT, todos: [t], settings: S });
  assert.equal(sat.workday, false);
  assert.ok(empty(sat));
  const mon = rollForward({ today: MON, todos: [t], settings: S });
  assert.equal(mon.moves.length, 1);
  assert.equal(mon.moves[0].rollovers, 2, "the weekend is one carry, not three");
  assert.equal(mon.moves[0].overdue, 4, "counted from the day it was first meant for");
  assert.equal(mon.moves[0].rolled_from, "2026-10-01");
  assert.equal(rollForward({ today: SAT, todos: [t], settings: { ...S, weekends: "always" } }).moves.length, 1);
});

test("after 3 carries a personal todo is parked in Someday", () => {
  const plain = todo({ date: MON, rollovers: 3 });
  const r = rollForward({ today: TUE, todos: [plain], settings: S });
  assert.equal(r.moves.length, 0);
  assert.deepEqual(r.parks.map((p) => p.id), [plain.id]);
});

test("todos older than the lookback are history; paused, archived and plan-off projects' todos stay put", () => {
  assert.ok(empty(rollForward({ today: TUE, todos: [todo({ date: "2026-09-01" })], settings: S })));
  const todos = [todo({ project_id: "zzz" }), todo({ project_id: "off" }), todo({ project_id: "gone" }), todo({ project_id: "app" })];
  const projects = [{ id: "app" }, { id: "zzz", paused_at: "2026-10-04T09:00:00Z" }, { id: "off", plan_enabled: false }, { id: "gone", archived: true }];
  assert.deepEqual(rollForward({ today: TUE, todos, projects, settings: S }).moves.map((m) => m.id), [todos[3].id]);
});

test("waitingFor: only that day, critical then most late first", () => {
  const v = { date: "2026-10-06", load: { before: 420, after: 420, cap: 360 }, waiting: [
    { title: "a", key: "p/a", critical: false, overdue: 5, reason: "no room today (420 of 360 focus min used, needs 60)" },
    { title: "b", key: "p/b", critical: true, overdue: 1, reason: "no room today (420 of 360 focus min used, needs 60)" },
    { title: "c", key: null, critical: false, overdue: 9, reason: "daily carry-over cap (5) reached" } ] };
  const w = waitingFor(v, "2026-10-06");
  assert.equal(w.count, 3);
  assert.deepEqual(w.tasks.map((t) => t.title), ["b", "c", "a"]);
  assert.equal(w.full, true);
  assert.equal(waitingFor(v, "2026-10-07"), null);
  assert.equal(waitingFor({ date: "2026-10-06", waiting: [] }, "2026-10-06"), null);
  assert.equal(waitingFor(null, "2026-10-06"), null);
  // what the roll-forward writes now: personal todos only, no load
  const now = waitingFor({ date: "2026-10-06", waiting: [{ title: "c", key: null, critical: false, overdue: 2, reason: "daily carry-over cap (5) reached" }] }, "2026-10-06", new Set());
  assert.deepEqual({ count: now.count, full: now.full, load: now.load }, { count: 1, full: false, load: null });
  assert.equal(lateLabel(0), "due today");
  assert.equal(lateLabel(3), "3 days late");
});

test("waitingFor: drops items closed or paused since the morning, and repeats of one item (lists saved by an older roll-forward)", () => {
  const r = "no room today (180 of 180 focus min used, needs 60)";
  const v = { date: "2026-11-10", waiting: [
    { title: "Setup (1/2)", key: "app/setup", critical: true, overdue: 34, reason: r },
    { title: "Setup (weekend)", key: "app/setup", critical: true, overdue: 34, reason: r },
    { title: "Paused project's", key: "paused/x", critical: false, overdue: 20, reason: r },
    { title: "Still open", key: "site/y", critical: false, overdue: 2, reason: r },
    { title: "Personal", key: null, critical: false, overdue: 1, reason: r } ] };
  assert.deepEqual(waitingFor(v, "2026-11-10").tasks.map((t) => t.title), ["Setup (1/2)", "Paused project's", "Still open", "Personal"]);
  const w = waitingFor(v, "2026-11-10", new Set(["site/y"]));
  assert.deepEqual(w.tasks.map((t) => t.title), ["Still open", "Personal"]);
  assert.equal(waitingFor({ date: "2026-11-10", waiting: v.waiting.slice(0, 3) }, "2026-11-10", new Set()), null);
});
