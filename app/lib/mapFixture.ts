// Made-up colony data for the map's dev fixture page (app/dev/map, development only) and scripts/map-frames.mjs.
// Seven invented projects with a spread of states (overdue, due soon, quiet, paused, builds, audits, money, growth), built
// with the same pure functions the real map uses, so the scene draws the same number of elements as a real colony.
// No database, no session, no real names.
import { buildRegions, type MapItem } from "./map";
import {
  areaWeight, bankState, eventsFor, agoWords, hallTier, homesState, onTimeCount, onTimeWeeks, policeState, shopState, weekSeries,
  workshopState, validChoices, type CheckRow, type CostRow, type Snap,
} from "./villages";
import type { Village } from "@/components/Villages";

const DAY = 86_400_000;
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

type Spec = {
  id: string; name: string; color: string; paused?: boolean; repo?: boolean;
  /** Items done: [days ago finished, days ago due (null = undated)]. */
  done: [number, number | null][];
  /** Open items: days from today they are due (negative = overdue, null = undated). */
  open: (number | null)[];
  deadline?: number; verdict?: string; audit?: "calm" | "amber" | "red"; cost?: number; mrr?: number; users?: number; visits?: [number, number];
  build?: "working" | "pr_open" | "failed";
};
const SPECS: Spec[] = [
  { id: "bakery-site", name: "Bakery site", color: "p1", repo: true, done: [[1, 2], [3, 3], [6, 8], [9, 9], [12, 14], [20, 22], [30, 31], [45, 50]], open: [-3, -1, 2, 5, 9, null], deadline: 12, verdict: "at-risk", audit: "amber", cost: 24, mrr: 180, users: 140, visits: [900, 1300], build: "pr_open" },
  { id: "field-notes", name: "Field notes", color: "p2", repo: true, done: [[0, 1], [2, 4], [4, 4], [8, 10], [15, 15], [22, 25]], open: [1, 3, 6, 14], deadline: 5, verdict: "on-track", audit: "calm", users: 12, build: "working" },
  { id: "garden-planner", name: "Garden planner", color: "p3", done: [[40, 42], [60, 61]], open: [10, 20, null], deadline: 30 },
  { id: "invoice-tool", name: "Invoice tool", color: "other", repo: true, done: [[2, 1], [5, 6], [11, 13], [18, 18]], open: [-6, -2, -1, 4, null, null, 8], verdict: "off-track", audit: "red", cost: 60, build: "failed" },
  { id: "podcast", name: "Podcast", color: "other", paused: true, done: [[70, 72]], open: [15, null] },
  { id: "recipe-app", name: "Recipe app", color: "other", repo: true, done: [[1, null], [4, 5], [7, 7], [13, 15], [27, 30]], open: [3, 12, 25], deadline: 40, mrr: 2400, users: 1800, visits: [5000, 4200], cost: 90 },
  { id: "run-club", name: "Run club", color: "other", done: [[3, 4], [10, 12]], open: [6], verdict: "on-track", users: 40 },
];

/** The fixture colony as of `today` (YYYY-MM-DD): the villages MapView would build from the same rows. */
export function fixtureVillages(today: string): Village[] {
  const nowIso = `${today}T12:00:00.000Z`;
  const items: (MapItem & { project_id: string; created_on: string; done_at: string | null; build_status: string | null; owner: string; pr_url: string | null })[] = [];
  for (const s of SPECS) {
    s.done.forEach(([ago, dueAgo], i) => {
      const done_on = shift(today, -ago);
      items.push({ project_id: s.id, id: `${s.id}-d${i}`, title: `Finished task ${i + 1}`, status: "done", due: dueAgo === null ? null : shift(today, -dueAgo), done_on, created_on: shift(done_on, -10), done_at: `${done_on}T10:00:00.000Z`, build_status: null, owner: "founder", pr_url: null });
    });
    s.open.forEach((d, i) => {
      items.push({ project_id: s.id, id: `${s.id}-o${i}`, title: `Open task ${i + 1}`, status: i === 0 ? "doing" : "todo", due: d === null ? null : shift(today, d), done_on: null, created_on: shift(today, -20 - i), done_at: null, build_status: i === 0 && s.build ? s.build : null, owner: i === 0 && s.build ? "claude" : "founder", pr_url: null });
    });
  }
  const regions = buildRegions(
    SPECS.map((s) => ({ id: s.id, name: s.name, color: s.color, deadlines: s.deadline ? [{ date: shift(today, -40), label: "Beta" }, { date: shift(today, s.deadline), label: "Launch" }] : [] })),
    items, SPECS.filter((s) => s.verdict).map((s) => ({ project_id: s.id, verdict: s.verdict!, headline: "Steady week, one thing slipping", week_start: shift(today, -2), created_at: `${shift(today, -2)}T09:00:00.000Z` })), today,
  );
  return regions.map((r) => {
    const s = SPECS.find((x) => x.id === r.id)!, its = items.filter((i) => i.project_id === r.id);
    const checks: CheckRow[] = s.audit ? [{ type: "security", title: "Security audit", verdict: s.audit === "red" ? "off-track" : s.audit === "amber" ? "at-risk" : "on-track", created_at: `${shift(today, -3)}T08:00:00.000Z`, meta: { counts: { critical: s.audit === "red" ? 1 : 0, high: s.audit === "amber" ? 2 : 0 } } }] : [];
    const costs: CostRow[] = s.cost ? [{ amount: s.cost, currency: "USD", period: "month" }] : [];
    const snaps: Snap[] = [];
    if (s.visits) snaps.push({ date: shift(today, -20), metrics: { visits: s.visits[0] } }, { date: shift(today, -1), metrics: { visits: s.visits[1] } });
    if (s.users || s.mrr) snaps.push({ date: shift(today, -1), metrics: { ...(s.users ? { users: s.users } : {}), ...(s.mrr ? { mrr: s.mrr } : {}) } });
    const onTimeAll = onTimeCount(its) + (s.id === "recipe-app" ? 30 : 0), weeks = onTimeWeeks(its);
    const open = its.filter((x) => x.status === "todo" || x.status === "doing");
    return {
      ...r, land: areaWeight(its, today), onTimeAll, top: ["p1", "p2", "p3"].includes(s.color), hall: hallTier(onTimeAll),
      police: policeState(checks), bank: bankState(costs, snaps), shop: shopState(snaps, today), homes: homesState(snaps),
      workshop: workshopState(its.map((x) => ({ ...x, title: x.title })), !!s.repo), paused: !!s.paused,
      openItems: open.map((x) => ({ id: x.id, title: x.title, due: x.due, owner: x.owner, tone: (x.due && x.due < today ? "bad" : x.due && x.due <= shift(today, 7) ? "warn" : "ok") as "bad" | "warn" | "ok" }))
        .sort((a, b) => (a.due || "9").localeCompare(b.due || "9")),
      earnedWeeks: weeks, choices: validChoices(s.id === "bakery-site" ? { square: "garden", banner: "striped" } : {}, weeks),
      mail: s.id === "field-notes" ? { count: 1, needs: 1, first: "Which layout do you prefer?" } : { count: 0, needs: 0, first: "" },
      claude: {
        working: open.filter((x) => x.build_status === "working").map((x) => x.title),
        waiting: open.filter((x) => x.build_status === "pr_open").map((x) => ({ title: x.title, url: null })),
        failed: open.filter((x) => x.build_status === "failed").map((x) => x.title),
      },
      series: weekSeries(its, today, 8),
      milestones: s.deadline ? 1 : 0,
      events: eventsFor(its.map((x) => ({ ...x, build_updated_at: x.build_status ? `${shift(today, -1)}T15:00:00.000Z` : null })), [], nowIso).map((e) => ({ ...e, ago: agoWords(e.at, nowIso) })),
    };
  });
}
