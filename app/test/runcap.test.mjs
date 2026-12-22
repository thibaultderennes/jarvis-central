// The daily cap on headless Claude runs (audit H 8.6, worker.max_runs_per_day): every `claude -p` takes one run from
// today's count in agent/claude.mjs, and past the cap a run is refused before it starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The counter lives under ~/.cache/jarvis: point HOME at a temp folder before the agent modules load.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-runcap-"));
process.env.HOME = home;
process.env.CLAUDE_BIN = path.join(home, "no-such-claude");
const { capFrom, countToday, takeRun, capStatus, capReason, claimRun, runCapStatus, DEFAULT_MAX_RUNS_PER_DAY } = await import("../../agent/runcap.mjs");
const { runClaude } = await import("../../agent/claude.mjs");
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test("capFrom: a whole number 0 or more; 0 = no cap; anything else is the default", () => {
  assert.equal(capFrom(25), 25);
  assert.equal(capFrom(0), 0);
  assert.equal(capFrom("30"), 30);
  for (const bad of [undefined, null, -1, 2.5, "lots", "", true, {}]) assert.equal(capFrom(bad), DEFAULT_MAX_RUNS_PER_DAY, String(bad));
  assert.equal(capFrom(undefined, 7), 7);
});

test("countToday: only today's count; a new day, no file or a broken file start at 0", () => {
  assert.equal(countToday({ day: "2026-12-22", count: 5 }, "2026-12-22"), 5);
  assert.equal(countToday({ day: "2026-12-21", count: 5 }, "2026-12-22"), 0);
  for (const bad of [null, undefined, {}, { day: "2026-12-22" }, { day: "2026-12-22", count: -3 }, { day: "2026-12-22", count: "5" }, { day: "2026-12-22", count: 1.5 }])
    assert.equal(countToday(bad, "2026-12-22"), 0, JSON.stringify(bad));
});

test("takeRun: counts up to the cap, then refuses without counting; a new day starts again", () => {
  const today = "2026-12-22";
  let state = null;
  for (let i = 1; i <= 3; i++) {
    const d = takeRun(state, { today, cap: 3 });
    assert.deepEqual([d.allowed, d.count], [true, i]);
    state = d.next;
  }
  const refused = takeRun(state, { today, cap: 3 });
  assert.deepEqual([refused.allowed, refused.count, refused.next], [false, 3, { day: today, count: 3 }]);
  assert.deepEqual(takeRun(state, { today: "2026-12-23", cap: 3 }), { allowed: true, count: 1, cap: 3, next: { day: "2026-12-23", count: 1 } });
  // 0 = no cap: always allowed, still counted (the doctor shows it).
  assert.deepEqual(takeRun({ day: today, count: 500 }, { today, cap: 0 }).next, { day: today, count: 501 });
});

test("capStatus and capReason", () => {
  assert.deepEqual(capStatus({ day: "2026-12-22", count: 25 }, { today: "2026-12-22", cap: 25 }), { day: "2026-12-22", count: 25, cap: 25, reached: true });
  assert.equal(capStatus({ day: "2026-12-22", count: 24 }, { today: "2026-12-22", cap: 25 }).reached, false);
  assert.equal(capStatus({ day: "2026-12-22", count: 99 }, { today: "2026-12-22", cap: 0 }).reached, false);
  assert.match(capReason(25), /cap of 25 headless Claude runs is reached \(worker\.max_runs_per_day\)/);
  assert.match(capReason(1), /cap of 1 headless Claude run is/);
});

test("claimRun: the count on this Mac, across calls and days", () => {
  const day = "2030-01-01";
  assert.equal(claimRun({ cap: 2, today: day }).allowed, true);
  assert.equal(claimRun({ cap: 2, today: day }).allowed, true);
  assert.deepEqual(runCapStatus({ cap: 2, today: day }), { day, count: 2, cap: 2, reached: true });
  const r = claimRun({ cap: 2, today: day });
  assert.deepEqual([r.allowed, r.count], [false, 2]);
  assert.equal(claimRun({ cap: 2, today: "2030-01-02" }).count, 1);
  assert.equal(fs.existsSync(path.join(home, ".cache", "jarvis", "runs-today.json.lock")), false, "the lock is released");
});

test("runClaude: past the cap it is refused before anything starts, with .capped", async () => {
  const { cap, day } = runCapStatus();
  if (!cap) return; // this machine's config says no cap
  fs.writeFileSync(path.join(home, ".cache", "jarvis", "runs-today.json"), JSON.stringify({ day, count: cap }));
  await assert.rejects(runClaude({ prompt: "x", cwd: home }), (e) => e.capped === true && e.cap === cap && /cap of \d+ headless Claude runs? is reached/.test(e.message));
  // The sign-in check is not counted, so it isn't refused: it tries to start claude (missing here) instead.
  await assert.rejects(runClaude({ prompt: "x", cwd: home, counted: false }), (e) => !e.capped && e.code === "ENOENT");
  assert.equal(runCapStatus().count, cap, "a refused run isn't counted");
});
