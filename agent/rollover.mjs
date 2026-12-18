#!/usr/bin/env node
// Daily roll-forward: a personal todo you didn't finish on an earlier day comes back to the top of today instead of
// slipping silently. The worker runs it once a day (first pass after planner.rollover_at, on a work day).
//
// Work is checklist items and todos are personal tasks. Overdue items are not carried: every one of them is in the
// Overdue panel on Today (and the Overdue strip on Week) until it is done or re-dated. So this only moves personal todos.
// It never creates a todo and never changes an item (no status, owner, due date or flag).
//
// The rule (also in docs/config.md, "Daily roll-forward"):
//   Qualifies  an undone personal todo (not linked to a checklist item) dated in the last LOOKBACK_DAYS days before today.
//              Left alone: Someday todos, todos of projects that are paused, archived or have "Plan into my calendar"
//              off, and todos linked to an item (their item is on Today when it is due, and in Overdue when it is late).
//   Order      most days overdue (since the day it was first meant for), then its old day and position.
//   Cap        at most planner.rollover_max_per_day carry into a day (counting what already rolled in today). The rest
//              stay where they are and are first in line tomorrow; Today names them in "late tasks waiting".
//   Placement  today, above everything already on today's list, untimed (yesterday's time slot has passed).
//   Repeats    each carry adds 1 to the todo's `rollovers`. A todo still undone after planner.rollover_flag_after
//              carries is parked in Someday instead.
//   Idempotent a second run on the same day finds nothing to move: carried todos are dated today and the cap counts
//              todos with rolled_at = today.
//   Weekends   nothing runs on a day outside planner.work_days (unless planner.weekends is "always"); Monday picks up
//              Friday's leftovers as one carry, three days overdue.
//
//   node rollover.mjs                     roll today (posts to the site)
//   node rollover.mjs --dry-run           print what would move, change nothing
//   node rollover.mjs --date 2026-10-06   pretend today is that date
//   node rollover.mjs --fixture FILE      read {projects, todos} from a JSON file instead of the API (implies --dry-run)
import fs from "node:fs";
import path from "node:path";
import { api, qs, makeLog, todayTZ, addDays, cacheDir, CONFIG, TZ } from "./lib.mjs";

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const LOOKBACK_DAYS = 14; // undone todos older than this are history, not work to carry

const P = CONFIG.planner || {};
export const ROLL_DEFAULTS = {
  rollover: P.rollover !== false,
  rollover_at: /^\d{1,2}:\d{2}$/.test(P.rollover_at || "") ? P.rollover_at : "04:00",
  rollover_max_per_day: P.rollover_max_per_day ?? 5,
  rollover_flag_after: P.rollover_flag_after ?? 3,
  work_days: P.work_days || ["Mon", "Tue", "Wed", "Thu", "Fri"],
  weekends: P.weekends || "overflow",
};

const dayNum = (ymd) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 864e5;
const daysBetween = (a, b) => Math.round(dayNum(b) - dayNum(a));
const weekdayOf = (ymd) => WD[(new Date(ymd + "T12:00:00Z").getUTCDay() + 6) % 7];
export const isWorkDay = (ymd, s) => s.weekends === "always" || (s.work_days || []).includes(weekdayOf(ymd));

/**
 * Pure: what today's roll-forward does. No network, no clock (today is passed in).
 * todos: every todo from today - LOOKBACK_DAYS onwards ({id, date|null, title, done, project_id, item_id, sort,
 * rollovers?, rolled_from?, rolled_at?}); projects: [{id, plan_enabled, archived, paused_at}].
 * Returns {workday, moves, parks, waiting, carried}: only personal todos, never an item.
 */
export function rollForward({ today, todos = [], projects = [], settings = {} }) {
  const S = { ...ROLL_DEFAULTS, ...settings };
  const out = { workday: true, moves: [], parks: [], waiting: [], carried: 0 };
  if (!isWorkDay(today, S)) { out.workday = false; return out; }
  const parked = new Set(projects.filter((p) => p.plan_enabled === false || p.archived || p.paused_at).map((p) => p.id));
  const from = addDays(today, -LOOKBACK_DAYS);
  const onToday = todos.filter((t) => t.date === today);
  let room = Math.max(0, S.rollover_max_per_day - onToday.filter((t) => t.rolled_at === today).length);

  // Undone personal todos from earlier days: carry, or park in Someday once they have rolled too often.
  const cands = [];
  for (const t of todos) {
    if (t.done || !t.date || t.date >= today || t.date < from || t.item_id) continue;
    if (t.project_id && parked.has(t.project_id)) continue;
    const rollovers = Number(t.rollovers) || 0;
    if (rollovers >= S.rollover_flag_after) { out.parks.push({ id: t.id, title: t.title, rollovers }); continue; }
    cands.push({ t, overdue: daysBetween(t.rolled_from || t.date, today), pos: Number(t.sort) || 0 });
  }
  cands.sort((a, b) => (b.overdue - a.overdue) || a.t.date.localeCompare(b.t.date) || (a.pos - b.pos) || String(a.t.title).localeCompare(String(b.t.title)));

  const chosen = [];
  for (const c of cands) {
    if (room <= 0) { out.waiting.push({ title: c.t.title, key: null, critical: false, overdue: c.overdue, reason: `daily carry-over cap (${S.rollover_max_per_day}) reached` }); continue; }
    room--; chosen.push(c);
  }
  // Above today's list, most overdue first.
  const top = onToday.length ? Math.min(...onToday.map((t) => Number(t.sort) || 0)) : 1;
  chosen.forEach((c, idx) => out.moves.push({ id: c.t.id, title: c.t.title, date: today, sort: top - (chosen.length - idx), time: null, rollovers: (Number(c.t.rollovers) || 0) + 1, rolled_from: c.t.rolled_from || c.t.date, rolled_at: today, overdue: c.overdue }));
  out.carried = chosen.length;
  return out;
}

/** One line per change, for the log and --dry-run. */
export function describe(r) {
  if (!r.workday) return ["Not a work day: nothing rolls today."];
  const L = [];
  for (const x of [...r.moves].sort((a, b) => a.sort - b.sort)) L.push(`carry   ${x.title}  (${x.overdue} day(s) overdue, carry ${x.rollovers})`);
  for (const p of r.parks) L.push(`park    ${p.title}  (carried ${p.rollovers} times → Someday)`);
  for (const w of r.waiting) L.push(`wait    ${w.title}  (${w.reason})`);
  if (!L.length) L.push("Nothing to carry.");
  return L;
}

async function load(today, fixture) {
  if (fixture) {
    const d = JSON.parse(fs.readFileSync(fixture, "utf8"));
    return { projects: d.projects || [], todos: d.todos || [], settings: d.settings || {} };
  }
  const [projects, todos] = await Promise.all([
    api("GET", "/api/agent/projects"),
    api("GET", "/api/agent/todos" + qs({ from: addDays(today, -LOOKBACK_DAYS), to: today })),
  ]);
  // planner settings saved from the website win over jarvis.config.json, as in plan.mjs.
  let settings = {};
  try { const r = await api("GET", "/api/agent/kv" + qs({ key: "planner.settings" })); const v = r && (r.value ?? r); if (v && typeof v === "object") settings = v; }
  catch (e) { if (e.status !== 404) throw e; }
  const pick = ["work_days", "weekends"];
  return { projects, todos, settings: Object.fromEntries(pick.filter((k) => settings[k] !== undefined).map((k) => [k, settings[k]])) };
}

/** Compute and (unless dry) apply today's roll-forward. */
export async function runRollover({ today = todayTZ(), dry = false, fixture = null, log = () => {} } = {}) {
  const d = await load(today, fixture);
  const r = rollForward({ today, ...d });
  if (dry || fixture) return r;
  for (const m of r.moves) await api("PATCH", "/api/agent/todos", { id: m.id, date: m.date, sort: m.sort, time: null, rollovers: m.rollovers, rolled_from: m.rolled_from, rolled_at: m.rolled_at });
  for (const p of r.parks) await api("PATCH", "/api/agent/todos", { id: p.id, date: null, time: null });
  // What didn't fit, for the "waiting" line on Today (kv rollover.today; replaced every morning).
  await api("PUT", "/api/agent/kv", { key: "rollover.today", value: { date: today, workday: r.workday, carried: r.carried,
    waiting: r.waiting.slice(0, 50).map((w) => ({ title: w.title, key: null, critical: false, overdue: w.overdue ?? 0, reason: w.reason })) } })
    .catch((e) => log("rollover: waiting list not saved", e.message));
  return r;
}

/**
 * Worker hook: once per day, on the first pass at or after planner.rollover_at. The day is stamped in the cache even
 * when nothing moved, so a todo you send back to an earlier day doesn't bounce again until tomorrow.
 */
export async function rolloverDue(log) {
  if (!ROLL_DEFAULTS.rollover) return null;
  const today = todayTZ();
  const now = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  if (now.padStart(5, "0") < ROLL_DEFAULTS.rollover_at.padStart(5, "0")) return null;
  const stamp = path.join(cacheDir(), "rollover.last-day");
  try { if (fs.readFileSync(stamp, "utf8").trim() === today) return null; } catch {}
  try { return await runRollover({ today, log }); }
  finally { try { fs.writeFileSync(stamp, today); } catch {} } // a failed day is retried tomorrow (14-day lookback)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv.includes("--help")) { console.log("Usage: node rollover.mjs [--dry-run] [--date YYYY-MM-DD] [--fixture file.json]"); process.exit(0); }
  const log = makeLog("rollover");
  const today = opt("date") || todayTZ(), fixture = opt("fixture") || null, dry = argv.includes("--dry-run") || !!fixture;
  runRollover({ today, dry, fixture, log }).then((r) => {
    console.log(describe(r).join("\n"));
    if (dry) console.log("\n(dry run: nothing changed)");
    else log("rollover", { today, carried: r.carried, moved: r.moves.length, parked: r.parks.length, waiting: r.waiting.length });
  }).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
