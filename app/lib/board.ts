import { cache } from "react";
import * as D from "./data";
import { getEvents, calendarConfigured } from "./calendar";
import { getPlan, type Block } from "./plan";
import { itemsOnce, projectsOnce } from "./once";
import { addDays, isoInTZ, mondayOf, timeInTZ, today, zonedToUtc } from "./time";
import { meetingMinutes } from "./meetings";
import { dayList, isPersonal, type DayList, type TodayRow } from "./today";
import type { BItem } from "@/components/Board";

/** Focus capacity per day, in minutes (the planner's `max_focus_minutes_per_day`, set as JARVIS_FOCUS_MINUTES on the site). */
export const CAP_MINUTES = Math.max(60, Number(process.env.JARVIS_FOCUS_MINUTES) || 360);

/** One checklist row of a day, as the pages get it. */
export type WorkRow = TodayRow<BItem>;
/** A plan block whose item is still on the board (not cancelled, not in a paused or removed project). */
export type DayBlock = Block & { status: string };
export type Day = DayList<BItem, D.Todo> & { blocks: DayBlock[] };

/**
 * What each day of a range lists and counts (lib/today.ts): checklist items due, in progress or planned, plus
 * personal todos. The one source for Today, Week, the sidebar badge and Home, so their numbers agree. No calendar
 * call, so the layout can use it; cached per request (so are its projects and items reads, lib/once.ts).
 */
export const daysWork = cache(async (from: string, to: string) => {
  const t = today();
  const weeks: string[] = [];
  for (let w = mondayOf(from); w <= to; w = addDays(w, 7)) weeks.push(w);
  const [projects, items, allTodos, plans] = await Promise.all([
    projectsOnce(), itemsOnce(), D.getTodos(from, to, true),
    Promise.all(weeks.map((w) => getPlan(w).catch(() => null))),
  ]);
  // A paused project is out of Today and the Week board: its todos too, not only its items (getItems leaves those out).
  const paused = new Set(projects.filter((p) => p.paused_at).map((p) => p.id));
  const todos = allTodos.filter((x) => !x.project_id || !paused.has(x.project_id));
  const secName = (pid: string, s: string) => projects.find((p) => p.id === pid)?.sections.find((x) => x.id === s)?.name || s;
  const toB = (i: D.Item): BItem => ({ project_id: i.project_id, id: i.id, title: i.title, due: i.due, status: i.status, critical: i.critical, owner: i.owner, secName: secName(i.project_id, i.section), estimate_minutes: i.estimate_minutes });
  const status = new Map(items.map((i) => [`${i.project_id}/${i.id}`, i.status]));
  const blocks: DayBlock[] = plans.flatMap((p) => p?.blocks || []).filter((b) => b.date >= from && b.date <= to)
    .map((b) => ({ ...b, status: status.get(`${b.project_id}/${b.item_id}`) || "" })).filter((b) => b.status && b.status !== "cancelled");
  const doneOn = (i: D.Item) => (i.done_at ? isoInTZ(new Date(i.done_at)) : null);
  const days: Record<string, Day> = {};
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const l = dayList({ day: d, today: t, items, todos, blocks, doneOn });
    const row = (r: TodayRow<D.Item>): WorkRow => ({ ...r, item: toB(r.item) });
    days[d] = { ...l, open: l.open.map(row), done: l.done.map(row), blocks: blocks.filter((b) => b.date === d) };
  }
  // Todos that stay todos on the pages (dated in the range, or Someday): everything not shown as its item.
  const known = new Set(items.map((i) => `${i.project_id}/${i.id}`));
  return { today: t, projects, items, toB, days, personal: todos.filter((x) => isPersonal(x, known)) };
});

/** Everything the Today/Week board needs for a date range. */
export async function boardData(from: string, to: string) {
  const [w, cal] = await Promise.all([daysWork(from, to), getEvents(from, to)]);
  const { today: t, projects, items, toB } = w;
  const topIds = new Set(D.splitFeatured(projects).featured.map((p) => p.id));
  const horizon = addDays(t, 14);
  // Backlog: open work (cancelled and done are closed) due within two weeks, overdue included, or already in progress.
  const backlog = items.filter((i) => D.isOpen(i) && ((i.due && i.due <= horizon) || i.status === "doing"))
    .sort((a, b) => (a.due || "9").localeCompare(b.due || "9") || Number(b.critical) - Number(a.critical)).map(toB);
  // Meeting minutes per day of the range, from that day's midnight to the next in the owner's timezone.
  const meetings: Record<string, number> = {};
  for (let d = from; d <= to; d = addDays(d, 1)) {
    meetings[d] = meetingMinutes(cal.events.filter((e) => e.date === d), zonedToUtc(d, "00:00").getTime(), zonedToUtc(addDays(d, 1), "00:00").getTime());
  }
  return {
    meetingMinutes: meetings,
    today: t, nowTime: timeInTZ(new Date()), todos: w.personal, backlog, work: w.days, capMinutes: CAP_MINUTES,
    events: cal.events, calendarOn: calendarConfigured(), calendarError: cal.error,
    projects: projects.map((p) => ({ id: p.id, name: p.name, color: D.displayColor(p, topIds) })),
  };
}
