// What a day lists and counts (lib/today.ts): checklist items for work, todos only for personal tasks. Plus the
// three things the first attempt got wrong: nothing on Today or Week starts an item (in progress is the go for a
// Claude build), the week plan's blocks still put work on its day, and every count includes items, once each.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { todayWork, dayList, workLoad, isPersonal } from "../lib/today.ts";
import { carriedOn } from "../lib/rollover.ts";
import { selectCandidates, busyByDay } from "../../agent/plan.mjs";
import { projectHistory } from "../../agent/adapt.mjs";
import { weekWork, shareLine } from "../../agent/weeklyrun.mjs";

const TUE = "2026-10-06", MON = "2026-10-05", WED = "2026-10-07";
const item = (id, o = {}) => ({ project_id: "app", id, title: `Item ${id}`, status: "todo", due: null, owner: "founder", critical: false, estimate_minutes: null, done_at: null, ...o });
let n = 0;
const todo = (o = {}) => ({ id: `t-${++n}`, date: TUE, project_id: null, item_id: null, sort: n, done: false, ...o });
const block = (item_id, o = {}) => ({ project_id: "app", item_id, title: item_id, date: TUE, start: "09:00", end: "10:00", ...o });
const doneOn = (i) => (i.done_at ? i.done_at.slice(0, 10) : null);
const ids = (rows) => rows.map((r) => `${r.item.id}:${r.why}`);
const read = (f) => fs.readFileSync(new URL(f, import.meta.url), "utf8");

test("today lists items due today, in progress and carried in; not Claude's builds, not cancelled, not future ones", () => {
  const items = [
    item("due", { due: TUE }), item("doing", { status: "doing", due: "2026-10-20" }), item("carried", { due: MON }),
    item("bot", { status: "doing", owner: "claude" }), item("gone", { due: TUE, status: "cancelled" }), item("later", { due: WED }),
    item("waiting", { due: MON }), item("shared", { status: "doing", owner: "both" }),
  ];
  const w = todayWork({ day: TUE, today: TUE, items, carried: ["app/carried", "app/missing"], doneOn });
  assert.deepEqual(ids(w.open), ["carried:carried", "due:due", "doing:doing", "shared:doing"]);
  assert.equal(w.open[0].late, true);
  assert.equal(w.done.length, 0);
});

test("critical first, then the most late, then due, in progress, planned by block time", () => {
  const items = [item("doing", { status: "doing" }), item("due", { due: TUE }), item("crit", { due: TUE, critical: true }),
    item("late1", { due: MON }), item("late5", { due: "2026-10-01" }), item("pm"), item("am"), item("pinned")];
  const w = todayWork({ day: TUE, today: TUE, items, todos: [todo({ project_id: "app", item_id: "pinned" })], blocks: [block("pm", { start: "14:00" }), block("am")], carried: ["app/late1", "app/late5"], doneOn });
  assert.deepEqual(w.open.map((r) => r.item.id), ["crit", "late5", "late1", "due", "doing", "am", "pm", "pinned"]);
});

test("the week plan's blocks put an item on its day without a todo: once, with its first block time", () => {
  const items = [item("a", { due: "2026-10-09" }), item("b", { due: TUE }), item("off", { status: "cancelled" })];
  const blocks = [block("a", { start: "13:30" }), block("a", { start: "09:00" }), block("a", { date: WED }), block("b"), block("off"), block("deleted")];
  const tue = todayWork({ day: TUE, today: MON, items, blocks, doneOn });
  assert.deepEqual(ids(tue.open), ["b:due", "a:planned"]);
  assert.equal(tue.open[1].time, "09:00");
  assert.equal(tue.open[0].time, "09:00", "a due item with a block shows its time too");
  assert.deepEqual(ids(todayWork({ day: WED, today: MON, items, blocks, doneOn }).open), ["a:planned"]);
  assert.equal(todayWork({ day: "2026-10-08", today: MON, items, blocks, doneOn }).open.length, 0);
});

test("an old work todo shows as its item, once; personal todos stay todos", () => {
  const items = [item("a", { due: TUE }), item("b")];
  const todos = [todo({ project_id: "app", item_id: "a" }), todo({ project_id: "app", item_id: "b", id: "tb" }), todo({ date: WED, project_id: "app", item_id: "b" })];
  const w = todayWork({ day: TUE, today: TUE, items, todos, doneOn });
  assert.deepEqual(ids(w.open), ["a:due", "b:planned"]);
  assert.equal(w.open[1].todo, "tb");
  const known = new Set(["app/a", "app/b"]);
  assert.equal(isPersonal(todos[0], known), false);
  assert.equal(isPersonal(todo(), known), true);
  assert.equal(isPersonal(todo({ project_id: "app" }), known), true, "a project todo with no item stays a todo");
  assert.equal(isPersonal(todo({ project_id: "app", item_id: "deleted" }), known), true, "a todo whose item is gone stays a todo, not lost");
});

test("done that day: due ones and ones finished that day; they count as done, not as load", () => {
  const items = [item("x", { due: TUE, status: "done", done_at: "2026-10-05T20:00:00Z" }), item("y", { status: "done", done_at: "2026-10-06T15:00:00Z" }),
    item("z", { status: "done", done_at: "2026-10-01T15:00:00Z" }), item("open", { due: TUE, estimate_minutes: 90 }), item("carried-done", { due: MON, status: "done", done_at: "2026-10-06T09:00:00Z" })];
  const w = todayWork({ day: TUE, today: TUE, items, carried: ["app/carried-done"], doneOn });
  assert.deepEqual(w.done.map((r) => r.item.id).sort(), ["carried-done", "x", "y"]);
  assert.equal(w.done.find((r) => r.item.id === "x").was, "due");
  assert.equal(workLoad(w.open), 90);
  assert.equal(workLoad([{ item: item("n") }]), 60, "unknown estimate: 60 min");
});

test("another day: in-progress and carried items stay on Today; due ones and planned ones show", () => {
  const items = [item("doing", { status: "doing" }), item("wed", { due: WED }), item("c", { due: MON })];
  assert.deepEqual(ids(todayWork({ day: WED, today: TUE, items, carried: [], doneOn }).open), ["wed:due"]);
});

test("a carried item given a new due date since is no longer carried", () => {
  assert.equal(todayWork({ day: TUE, today: TUE, items: [item("moved", { due: WED })], carried: ["app/moved"], doneOn }).open.length, 0);
});

test("carriedOn: only that day's kv, only well-formed keys", () => {
  const v = { date: TUE, items: [{ key: "app/a" }, { key: "nope" }, null, { key: 3 }] };
  assert.deepEqual(carriedOn(v, TUE), ["app/a"]);
  assert.deepEqual(carriedOn(v, WED), []);
  assert.deepEqual(carriedOn({ date: TUE }, TUE), []);
  assert.deepEqual(carriedOn(null, TUE), []);
});

// ---- counts (issue 3): items are in every number, and an item with an old linked todo is one row and one count ----
test("dayList: the day's numbers include items and personal todos, each item once whatever put it there", () => {
  const items = [item("a", { due: TUE, estimate_minutes: 30 }), item("b", { status: "doing" }), item("c", { due: TUE, status: "done", done_at: "2026-10-06T10:00:00Z" }), item("d")];
  const todos = [
    todo({ project_id: "app", item_id: "a", source: "plan" }), todo({ project_id: "app", item_id: "a" }), // two old todos for one item
    todo({ project_id: "app", item_id: "c", done: true }), todo({ project_id: "app", item_id: "d" }),
    todo({ title: "gym" }), todo({ title: "bank", done: true }), todo({ date: WED }), todo({ date: null }),
  ];
  const blocks = [block("a"), block("a", { start: "11:00" }), block("b")];
  const l = dayList({ day: TUE, today: TUE, items, todos, blocks, doneOn });
  assert.deepEqual(l.open.map((r) => r.item.id), ["a", "b", "d"]);
  assert.deepEqual(l.done.map((r) => r.item.id), ["c"]);
  assert.equal(l.personal.length, 2);
  assert.deepEqual({ total: l.total, nDone: l.nDone, left: l.left, minutes: l.minutes }, { total: 6, nDone: 2, left: 4, minutes: 30 + 60 + 60 });
});

test("dayList: with no todos at all (the planner makes none now) the day still counts its items", () => {
  const l = dayList({ day: TUE, today: TUE, items: [item("a", { due: TUE }), item("b")], todos: [], blocks: [block("b")], doneOn });
  assert.deepEqual({ total: l.total, left: l.left }, { total: 2, left: 2 });
});

test("every page counts a day through the same source", () => {
  const board = read("../lib/board.ts");
  assert.match(board, /dayList\(/);
  for (const f of ["../app/(main)/layout.tsx", "../app/(main)/boxes.tsx", "../app/(main)/today/page.tsx"]) assert.match(read(f), /daysWork\(/, f);
  assert.match(read("../app/(main)/week/page.tsx"), /boardData\(/);
  assert.doesNotMatch(read("../app/(main)/layout.tsx"), /getTodos/, "the sidebar badge no longer counts todos alone");
  assert.doesNotMatch(read("../app/(main)/boxes.tsx"), /getTodos/, "Home no longer counts todos alone");
  assert.match(read("../lib/data.ts"), /from todos where done and item_id is null and done_at/, "the heatmap doesn't count a linked todo on top of its item");
});

// ---- issue 1: nothing on Today or Week sets an item in progress ----
test("Today and Week never set an item in progress, and the day actions can't", () => {
  for (const f of ["../components/TodayView.tsx", "../components/Board.tsx", "../components/OverdueQueue.tsx"]) {
    const src = read(f);
    assert.doesNotMatch(src, /setItemStatus/, `${f} must use finishItem / reopenItem, which cannot start an item`);
    assert.doesNotMatch(src, /status:\s*"doing"|,\s*"doing"\s*\)/, `${f} writes "doing"`);
  }
  const actions = read("../lib/actions.ts");
  const day = actions.slice(actions.indexOf("a day's list (Today, Week)"), actions.indexOf("/* ---------- todos ---------- */"));
  assert.match(day, /export async function finishItem/);
  assert.match(day, /export async function reopenItem/);
  assert.match(day, /export async function pinItem/);
  assert.doesNotMatch(day, /doing/, "finishItem, reopenItem and pinItem never write in progress");
  assert.doesNotMatch(day.slice(day.indexOf("export async function pinItem")), /updateItem/, "pinning an item to a day doesn't touch the item");
  // The other writes those pages make to an item: the overdue queue's (due date, done, owner) and unticking a todo (to do).
  const triage = actions.slice(actions.indexOf("export async function triageOverdue"), actions.indexOf("export async function", actions.indexOf("export async function triageOverdue") + 10));
  assert.doesNotMatch(triage, /doing/);
  assert.match(actions, /status: t\.done \? "done" : "todo"/);
});

test("the planner and the roll-forward don't write a status either: their API calls carry none", () => {
  for (const f of ["../../agent/plan.mjs", "../../agent/rollover.mjs"]) {
    const src = read(f);
    assert.doesNotMatch(src, /status:\s*["'`]doing|status=doing/, f);
    assert.doesNotMatch(src, /api\("POST", "\/api\/agent\/todos"/, `${f} creates no todos`);
  }
  assert.doesNotMatch(read("../lib/plan.ts"), /insert into todos/, "saving a plan creates no todos");
});

// ---- the planner ----
test("planner: every open item due this week is a candidate, a linked todo doesn't hide it; only personal timed todos are busy time", () => {
  const items = [item("a", { due: TUE }), item("b", { status: "doing" }), item("bot", { due: TUE, owner: "claude" }), item("later", { due: "2026-11-01" })];
  const c = selectCandidates(items, MON);
  assert.deepEqual(c.founder.map((x) => x.item_id), ["a", "b"]);
  assert.deepEqual(c.claude.map((x) => x.id), ["bot"]);
  const busy = busyByDay([], [todo({ time: "10:00" }), todo({ time: "14:00", project_id: "app", item_id: "a" }), todo({ time: "16:00", source: "plan" })], [TUE]);
  assert.deepEqual(busy[TUE], [[600, 660]]);
});

test("adapt: planned vs done per project comes from the week plans' blocks; old plan todos only when there are no plans", () => {
  const planned = [{ project_id: "app", item_id: "a" }, { project_id: "app", item_id: "b" }, { project_id: "site", item_id: "x" }];
  const h = projectHistory({ planned, todos: [{ project_id: "app", done: true, source: "plan" }], itemsDone: [{ project_id: "app", id: "a" }, { project_id: "app", id: "other" }] });
  assert.deepEqual(h.app, { planned: 2, todosDone: 1, itemsDone: 2, activeMinutes: 0 });
  assert.deepEqual(h.site, { planned: 1, todosDone: 0, itemsDone: 0, activeMinutes: 0 });
  const old = projectHistory({ todos: [{ project_id: "app", done: true, source: "plan" }, { project_id: "app", done: false, source: "plan" }, { project_id: "app", done: true }] });
  assert.deepEqual(old.app, { planned: 2, todosDone: 1, itemsDone: 0, activeMinutes: 0 });
});

// ---- the north-star number ----
test("weekWork: the share of items due this week that are done; a linked todo is never counted on top of its item", () => {
  const items = [item("a", { due: MON, status: "done" }), item("b", { due: TUE }), item("c", { due: WED, status: "cancelled" }), item("bot", { due: WED, owner: "claude", status: "done" }),
    item("both", { due: WED, owner: "both" }), item("next", { due: "2026-10-12", status: "done" }), item("nodate", { status: "done" }), item("s", { project_id: "site", due: TUE, status: "done" })];
  const todos = [todo({ date: MON, project_id: "app", item_id: "a", done: true }), todo({ date: TUE, done: true }), todo({ date: TUE }), todo({ date: null })];
  const w = weekWork({ items, todos, from: MON, to: "2026-10-11" });
  assert.deepEqual(w.yours, { due: 4, done: 2, share: 0.5 });
  assert.deepEqual(w.all, { due: 5, done: 3, share: 0.6 });
  assert.deepEqual(w.personal, { planned: 2, done: 1 });
  assert.deepEqual(w.perProject, { app: { due: 4, done: 2 }, site: { due: 1, done: 1 } });
  assert.deepEqual(w.perDay[1], { date: TUE, due: 2, done: 1, personal: 2, personalDone: 1 });
  assert.equal(w.perDay.length, 7);
  assert.equal(shareLine(w.yours), "2 of 4 (50%)");
  assert.equal(shareLine(weekWork({ from: MON, to: MON }).yours), "none due");
});
