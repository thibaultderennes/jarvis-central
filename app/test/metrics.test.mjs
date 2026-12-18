// Product metrics (agent/metrics.mjs): picking numbers from a source, and finding live projects with no numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pick, sourceList, expectsNumbers, metricsGaps, reminderTodo, reminderOpen, gapLine, gapOptions, metricsFrozen, frozenLine, frozenOptions } from "../../agent/metrics.mjs";

const TODAY = "2026-10-14";
const proj = (id, o = {}) => ({ id, name: id.toUpperCase(), archived: false, state: null, site_url: null, site: null, ...o });
const live = (id, o = {}) => proj(id, { site: { url: `https://${id}.example`, live: true }, ...o });

test("pick: map paths, array indexes counted from either end, {value: n}, strings", () => {
  const json = { weeks: [{ signups: 3 }, { signups: 5 }], paying: "7", visitors: { value: 40 }, name: "x" };
  assert.deepEqual(pick(json, { first: "weeks.0.signups", last: "weeks.-1.signups", paying_users: "paying", visits: "visitors", gone: "weeks.9.signups" }),
    { first: 3, last: 5, paying_users: 7, visits: 40 });
  assert.deepEqual(pick(json), { paying: 7, visitors: 40 });
  assert.deepEqual(pick({ metrics: { users: 2, Bad: 1 } }), { users: 2 });
});

test("sourceList: one source or several, junk dropped", () => {
  assert.deepEqual(sourceList(undefined), []);
  assert.deepEqual(sourceList({ url: "u" }), [{ url: "u" }]);
  assert.deepEqual(sourceList([{ url: "u" }, null, "x", { command: "c" }]), [{ url: "u" }, { command: "c" }]);
});

test("expectsNumbers: a live site, an owner-set address or a 'live' state; expect and skip win; archived never", () => {
  assert.equal(expectsNumbers(live("a")), true);
  assert.equal(expectsNumbers(proj("b", { site_url: "https://b.example" })), true);
  assert.equal(expectsNumbers(proj("c", { state: "Live" })), true);
  assert.equal(expectsNumbers(proj("d", { state: "Delivered" })), false);
  assert.equal(expectsNumbers(proj("e", { site: { url: "https://e.example", live: false } })), false);
  assert.equal(expectsNumbers(proj("f"), { expect: ["f"] }), true);
  assert.equal(expectsNumbers(live("g"), { skip: ["g"] }), false);
  assert.equal(expectsNumbers(live("h", { archived: true }), { expect: ["h"] }), false);
});

test("metricsGaps: no source, a source that never posted, a stale one; recent numbers are no gap", () => {
  const projects = [live("none"), live("never"), live("stale"), live("fresh"), live("typed"), proj("offline"), live("skipped")];
  const sources = { never: { url: "u" }, stale: [{ url: "u" }, { command: "c" }], fresh: { command: "c" } };
  const snapshots = [
    { project_id: "stale", date: "2026-10-01" }, { project_id: "fresh", date: "2026-10-01" }, { project_id: "fresh", date: "2026-10-13" },
    { project_id: "typed", date: "2026-10-08" },
  ];
  const gaps = metricsGaps({ projects, sources, snapshots, today: TODAY, staleDays: 7, skip: ["skipped"] });
  assert.deepEqual(gaps.map((g) => [g.id, g.why, g.last, g.days]), [
    ["none", "no-source", null, null], ["never", "never", null, null], ["stale", "stale", "2026-10-01", 13],
  ]);
  // A snapshot exactly stale_days old counts as stale; one a day newer doesn't.
  assert.equal(metricsGaps({ projects: [live("x")], snapshots: [{ project_id: "x", date: "2026-10-07" }], today: TODAY }).length, 1);
  assert.equal(metricsGaps({ projects: [live("x")], snapshots: [{ project_id: "x", date: "2026-10-08" }], today: TODAY }).length, 0);
});

test("reminderTodo: one todo for the projects to type by hand, none for broken sources", () => {
  assert.equal(reminderTodo([], TODAY), null);
  assert.equal(reminderTodo([{ id: "a", name: "A", why: "stale" }], TODAY), null);
  const one = reminderTodo([{ id: "a", name: "A", why: "no-source" }, { id: "b", name: "B", why: "never" }], TODAY);
  assert.equal(one.project_id, "a");
  assert.equal(one.date, TODAY);
  assert.match(one.title, /^Record this week's product numbers: A \(/);
  const two = reminderTodo([{ id: "a", name: "A", why: "no-source" }, { id: "c", name: "C", why: "no-source" }], TODAY);
  assert.equal(two.project_id, undefined);
  assert.match(two.title, /A, C/);
});

test("gapLine and gapOptions", () => {
  assert.match(gapLine({ id: "a", name: "A", why: "no-source", last: null }), /no source connected and nothing ever typed/);
  assert.match(gapLine({ id: "a", name: "A", why: "no-source", last: "2026-09-01" }), /nothing typed since 2026-09-01/);
  assert.match(gapLine({ id: "a", name: "A", why: "stale", last: "2026-09-01" }), /hasn't posted since 2026-09-01/);
  assert.deepEqual(gapOptions({}), { staleDays: 7, expect: [], skip: [] });
  assert.deepEqual(gapOptions({ stale_days: 14, expect: ["x"], skip: "nope" }), { staleDays: 14, expect: ["x"], skip: [] });
});

test("reminderOpen: an undone earlier reminder blocks a second one", () => {
  const title = reminderTodo([{ id: "a", name: "A", why: "no-source" }], TODAY).title;
  assert.equal(reminderOpen([{ title, done: false }]), true);
  assert.equal(reminderOpen([{ title, done: true }, { title: "Other", done: false }]), false);
  assert.equal(reminderOpen(null), false);
});

// Daily snapshots for one project: `values` is one number per day, ending on `end`; `step` days apart.
const series = (id, end, values, step = 1) => values.map((v, i) => {
  const d = new Date(Date.parse(end) - (values.length - 1 - i) * step * 86_400_000).toISOString().slice(0, 10);
  return { project_id: id, date: d, metrics: { users: v, visits: v * 2 } };
});

test("metricsFrozen: a source that repeats the same numbers for 7 days is flagged with its last-changed date", () => {
  const projects = [live("frozen"), live("moving")], sources = { frozen: { url: "u" }, moving: { command: "c" } };
  const snapshots = [
    ...series("frozen", TODAY, [10, 11, 12, 12, 12, 12, 12, 12, 12, 12]),   // 12 first seen on 10-07, repeated daily since
    ...series("moving", TODAY, [10, 11, 12, 12, 12, 12, 12, 12, 12, 13]),
  ];
  const got = metricsFrozen({ projects, sources, snapshots, today: TODAY });
  assert.deepEqual(got, [{ id: "frozen", name: "FROZEN", changed: "2026-10-07", days: 7, snapshots: 8 }]);
  assert.match(frozenLine(got[0]), /FROZEN \(frozen\): the same numbers since 2026-10-07 \(last changed 7 days ago, 8 snapshots alike\)/);
  // One day short of the threshold: not yet. A higher threshold or 0 (off): not flagged.
  assert.equal(metricsFrozen({ projects, sources, snapshots: series("frozen", TODAY, [10, 12, 12, 12, 12, 12, 12, 12]), today: TODAY }).length, 0);
  assert.equal(metricsFrozen({ projects, sources, snapshots, today: TODAY, unchangedDays: 14 }).length, 0);
  assert.equal(metricsFrozen({ projects, sources, snapshots, today: TODAY, unchangedDays: 0 }).length, 0);
  // Snapshots in any order give the same answer.
  assert.equal(metricsFrozen({ projects, sources, snapshots: [...snapshots].reverse(), today: TODAY })[0].changed, "2026-10-07");
});

test("metricsFrozen: one key that moved, or a key added, counts as a change", () => {
  const projects = [live("a")], sources = { a: { url: "u" } };
  const snaps = series("a", TODAY, [10, 12, 12, 12, 12, 12, 12, 12, 12]);
  assert.equal(metricsFrozen({ projects, sources, snapshots: snaps, today: TODAY }).length, 1);
  const moved = snaps.map((s, i) => (i === 5 ? { ...s, metrics: { ...s.metrics, visits: 99 } } : s));
  assert.equal(metricsFrozen({ projects, sources, snapshots: moved, today: TODAY }).length, 0);
  const added = snaps.map((s, i) => (i >= 5 ? { ...s, metrics: { ...s.metrics, mrr: 5 } } : s));
  assert.equal(metricsFrozen({ projects, sources, snapshots: added, today: TODAY }).length, 0);
});

test("metricsFrozen: no false alarm for little history, rare reports, a stopped source, or projects out of scope", () => {
  const sources = { a: { url: "u" } }, flat = series("a", TODAY, [10, 12, 12, 12, 12, 12, 12, 12, 12]);
  const run = (o) => metricsFrozen({ projects: [live("a")], sources, snapshots: flat, today: TODAY, ...o }).length;
  assert.equal(run({}), 1);
  // Never changed since its first snapshot: no last-changed date, so nothing to say yet.
  assert.equal(run({ snapshots: series("a", TODAY, [12, 12, 12, 12, 12, 12, 12, 12, 12, 12]) }), 0);
  // Read once a week: one repeat 7 days later is not flagged, a second one is.
  assert.equal(run({ snapshots: series("a", TODAY, [10, 12, 12], 7) }), 0);
  assert.deepEqual(metricsFrozen({ projects: [live("a")], sources, snapshots: series("a", TODAY, [10, 12, 12, 12], 7), today: TODAY })
    .map((f) => [f.changed, f.days, f.snapshots]), [["2026-09-30", 14, 3]]);
  // The source stopped posting stale_days ago: that is a gap (metricsGaps), not reported twice.
  assert.equal(run({ snapshots: series("a", "2026-10-07", [10, 12, 12, 12, 12, 12, 12, 12, 12]) }), 0);
  assert.equal(run({ snapshots: series("a", "2026-10-08", [10, 12, 12, 12, 12, 12, 12, 12, 12]) }), 1);
  // No source (typed by hand), archived, paused or skipped: not checked. No snapshots at all: nothing.
  assert.equal(run({ sources: {} }), 0);
  assert.equal(run({ projects: [live("a", { archived: true })] }), 0);
  assert.equal(run({ projects: [live("a", { paused_at: "2026-10-01T00:00:00Z" })] }), 0);
  assert.equal(run({ skip: ["a"] }), 0);
  assert.equal(run({ snapshots: [] }), 0);
});

test("frozenOptions: default 7, 0 turns it off, junk falls back", () => {
  assert.deepEqual(frozenOptions({}), { unchangedDays: 7, staleDays: 7, skip: [] });
  assert.deepEqual(frozenOptions({ unchanged_days: 0, stale_days: 3, skip: ["x"] }), { unchangedDays: 0, staleDays: 3, skip: ["x"] });
  assert.equal(frozenOptions({ unchanged_days: "nope" }).unchangedDays, 7);
  assert.equal(frozenOptions({ unchanged_days: -2 }).unchangedDays, 7);
});
