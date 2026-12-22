// A daily cap on headless Claude runs (audit H 8.6, `worker.max_runs_per_day`). Every `claude -p` the scripts start
// goes through runClaude (agent/claude.mjs), which takes one run from today's count first; once the cap is reached a
// run is refused before it starts, so a loop (a build retried every pass, a message that never leaves "new") can't use
// up the plan or an API budget. The day is the local calendar day in the Jarvis timezone; the count lives in
// <cache>/runs-today.json on the Mac and starts again at 0 on a new day. 0 = no cap.
import fs from "node:fs";
import path from "node:path";
import { CONFIG, cacheDir, todayTZ } from "./lib.mjs";

export const DEFAULT_MAX_RUNS_PER_DAY = 40;

/** The cap from the config value: a whole number, 0 or more (0 = no cap); anything else is the default. */
export function capFrom(v, fallback = DEFAULT_MAX_RUNS_PER_DAY) {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** Runs already counted today: the stored count when it is today's, else 0 (a new day, or no or a broken file). */
export function countToday(state, today) {
  return state && state.day === today && Number.isInteger(state.count) && state.count > 0 ? state.count : 0;
}

/**
 * Pure. May one more run start today? `{allowed, count, cap, next}`: `count` is today's count after the decision (it
 * goes up by one only when the run is allowed), `next` the state to store.
 */
export function takeRun(state, { today, cap }) {
  const count = countToday(state, today);
  if (cap > 0 && count >= cap) return { allowed: false, count, cap, next: { day: today, count } };
  return { allowed: true, count: count + 1, cap, next: { day: today, count: count + 1 } };
}

/** Pure. Today's count against the cap, for the doctor and the worker's checks. */
export function capStatus(state, { today, cap }) {
  const count = countToday(state, today);
  return { day: today, count, cap, reached: cap > 0 && count >= cap };
}

/** The sentence a refused run carries: logged, and shown where the run would have answered. */
export const capReason = (cap) =>
  `today's cap of ${cap} headless Claude run${cap === 1 ? "" : "s"} is reached (worker.max_runs_per_day), so nothing was started; runs start again tomorrow`;

// ---------- the counter on this Mac ----------
const maxRuns = () => capFrom(CONFIG.worker?.max_runs_per_day);
const stateFile = () => path.join(cacheDir(), "runs-today.json");
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch { return null; } };
const writeState = (s) => { const f = stateFile(), t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(s)); fs.renameSync(t, f); };

/** A short lock around the read-and-write, so two jobs starting a run at once (worker and weekly) both count. */
function locked(fn) {
  const lock = stateFile() + ".lock", until = Date.now() + 5_000;
  let held = false;
  while (!held) {
    try { fs.mkdirSync(lock); held = true; }
    catch (e) {
      if (e.code !== "EEXIST") break;
      let stale = false;
      try { stale = Date.now() - fs.statSync(lock).mtimeMs > 30_000; } catch { continue; } // gone: try again
      if (stale) try { fs.rmdirSync(lock); continue; } catch {}
      if (Date.now() > until) break; // a stuck lock never blocks a run for long: count without it
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { if (held) try { fs.rmdirSync(lock); } catch {} }
}

/** Take one run from today's count (or refuse it). A counter that can't be written never blocks a run. */
export function claimRun({ cap = maxRuns(), today = todayTZ(), log = () => {} } = {}) {
  try {
    return locked(() => {
      const d = takeRun(readState(), { today, cap });
      if (d.allowed) writeState(d.next);
      return d;
    });
  } catch (e) {
    log("run counter unavailable, run not counted", e.message);
    return { allowed: true, count: null, cap, next: null };
  }
}

/** Today's count against the cap on this Mac: `{day, count, cap, reached}`. */
export const runCapStatus = ({ cap = maxRuns(), today = todayTZ() } = {}) => capStatus(readState(), { today, cap });
