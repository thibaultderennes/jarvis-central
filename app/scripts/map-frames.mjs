#!/usr/bin/env node
// Measure the colony map's frames while panning and zooming, as on a phone, and take screenshots. No dependencies:
// it starts a local Chrome headless and drives it over the DevTools protocol (Node 22+ has fetch and WebSocket).
//
//   1. JARVIS_SESSION_SECRET=<any 32+ characters> npx next dev -p 3123      (in app/; no DATABASE_URL needed)
//   2. JARVIS_SESSION_SECRET=<the same> node scripts/map-frames.mjs [options]
//
// It opens /dev/map (made-up data from lib/mapFixture.ts, served by `next dev` only) with a session cookie it signs
// with the same secret, so the proxy lets it through. Never point it at a real site.
//
// Options:
//   --url http://localhost:3123/dev/map   page to open
//   --width 375 --height 812              viewport; under 760 px it also emulates a phone (touch, mobile)
//   --cpu 4                               CPU slowdown (4 = a mid-range phone, as Lighthouse uses)
//   --theme light|dark                    prefers-color-scheme
//   --reduced-motion                      prefers-reduced-motion: reduce (the scene's own motion stops)
//   --runs 3                              repeat each gesture, report the pooled numbers
//   --shot file.png                       save a screenshot after loading (and skip measuring with --no-measure)
//   --targets                             list the map's controls smaller than 24 × 24 px (WCAG 2.5.8) and stop
//   --json                                print the raw numbers as JSON
// Chrome: $CHROME, else the usual macOS and Linux paths.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeToken, signingKey } from "../lib/sessionToken.ts";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const flag = (k) => process.argv.includes(`--${k}`);
const URL_ = arg("url", "http://localhost:3123/dev/map"), W = +arg("width", 375), H = +arg("height", 812), CPU = +arg("cpu", 4);
const THEME = arg("theme", "light"), RUNS = +arg("runs", 3), SHOT = arg("shot", null), PHONE = W < 760;
const CHROME = process.env.CHROME || ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);
if (!CHROME) { console.error("No Chrome found: set CHROME to its path."); process.exit(1); }
const secret = process.env.JARVIS_SESSION_SECRET;
if (!secret || secret.length < 32) { console.error("Set JARVIS_SESSION_SECRET to the dev server's (32+ characters)."); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Chrome and the protocol ----
const dir = mkdtempSync(join(tmpdir(), "map-frames-"));
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const done = () => { try { chrome.kill(); } catch { /* gone */ } try { rmSync(dir, { recursive: true, force: true }); } catch { /* busy */ } };
process.on("exit", done);
let port = null;
for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = readFileSync(join(dir, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not yet */ } }
if (!port) { console.error("Chrome did not start."); process.exit(1); }
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0; const waiting = new Map(), listeners = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { const { r, j } = waiting.get(d.id); waiting.delete(d.id); d.error ? j(new Error(d.error.message)) : r(d.result); } else listeners.forEach((f) => f(d)); };
const send = (method, params = {}) => new Promise((r, j) => { const id = ++seq; waiting.set(id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

// ---- Set up the page like a phone ----
const u = new URL(URL_);
await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
const token = makeToken(signingKey(secret, process.env.JARVIS_PASSWORD_HASH, process.env.JARVIS_TOTP_SECRET), Math.floor(Date.now() / 1000) + 3600, "mapframes", 0);
await send("Network.setCookie", { name: "jarvis_session", value: token, domain: u.hostname, path: "/" });
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: PHONE ? 3 : 1, mobile: PHONE });
if (PHONE) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: THEME }, ...(flag("reduced-motion") ? [{ name: "prefers-reduced-motion", value: "reduce" }] : [])] });
const loaded = new Promise((r) => listeners.push((d) => d.method === "Page.loadEventFired" && r()));
await send("Page.navigate", { url: URL_ });
await loaded; await sleep(2500); // hydration, fonts, the first fit
await evaluate(`document.fonts.ready.then(() => true)`);

if (SHOT) {
  // Light from the clock would make screenshots depend on the hour: pin it to day, and pause motion for a stable picture.
  await evaluate(`(() => { localStorage.setItem("jarvis.map.settings", JSON.stringify({ light: "day" })); return true; })()`);
  await send("Page.reload"); await sleep(3000);
  const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: await evaluate(`(() => { const r = document.querySelector(".cs").getBoundingClientRect(); return { x: 0, y: 0, width: ${W}, height: Math.ceil(r.bottom + scrollY + 16), scale: 1 }; })()`) });
  writeFileSync(SHOT, Buffer.from(data, "base64"));
  console.log(`Saved ${SHOT}`);
  if (flag("no-measure")) process.exit(0);
}

if (flag("targets")) {
  // Select the first settlement and open every fold, so the panel's controls are on screen too.
  await evaluate(`(() => { document.querySelector(".cs-view").dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true })); return true; })()`);
  await sleep(800);
  await evaluate(`(() => { document.querySelectorAll(".cs details").forEach((d) => { d.open = true; }); return true; })()`);
  await sleep(200);
  // Every control of the map outside the scene itself; a link inside a sentence is exempt (WCAG 2.5.8 "inline").
  const small = await evaluate(`(() => [...document.querySelectorAll(".cs :is(button, a, summary, select, input, label, [role=button], [tabindex='0'])")]
    .filter((e) => !e.closest("svg.colony") && !e.closest("p") && e.getClientRects().length && getComputedStyle(e).visibility !== "hidden")
    .map((e) => (e.matches("input") && e.closest("label")) || e) // a box inside its label: the label is the target
    .filter((e, i, all) => all.indexOf(e) === i)
    .map((e) => { const r = e.getBoundingClientRect(); return { what: (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) }; })
    .filter((x) => x.w < 24 || x.h < 24))()`);
  console.log(small.length ? small.map((x) => `${x.w}×${x.h}  ${x.what}`).join("\n") : "Every map control is at least 24 × 24 px.");
  process.exit(small.length ? 1 : 0);
}
const scene = await evaluate(`(() => { const s = document.querySelector("svg.colony"); return { elements: s.querySelectorAll("*").length, animations: s.querySelectorAll("animate, animateMotion").length + (s.getAnimations?.({ subtree: true })?.length || 0) }; })()`);
await send("Emulation.setCPUThrottlingRate", { rate: CPU });
// Frame recorder: every requestAnimationFrame delta, and long tasks (50 ms+), between start() and stop().
await evaluate(`(() => {
  window.__mf = { on: false, frames: [], long: [], moves: 0 };
  new MutationObserver(() => { if (__mf.on) __mf.moves++; }).observe(document.querySelector("svg.colony"), { attributes: true, attributeFilter: ["viewBox", "style"] });
  new MutationObserver(() => { if (__mf.on) __mf.moves++; }).observe(document.querySelector(".cs-view"), { attributes: true, subtree: false });
  let last = 0; const tick = () => { const t = performance.now(); if (__mf.on && last) __mf.frames.push(t - last); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  new PerformanceObserver((l) => { if (__mf.on) for (const e of l.getEntries()) __mf.long.push(e.duration); }).observe({ type: "longtask" });
  return true; })()`);
const start = () => evaluate(`(() => { __mf.frames = []; __mf.long = []; __mf.moves = 0; __mf.on = true; return true; })()`);
const stop = () => evaluate(`(() => { __mf.on = false; return { frames: __mf.frames, long: __mf.long, moves: __mf.moves }; })()`);
const box = await evaluate(`(() => { const r = document.querySelector(".cs-view").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
const reset = async () => { await evaluate(`(() => { document.querySelector(".cs-view").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; })()`); await sleep(800); };

/** A one-finger (phone) or mouse (desktop) drag: across and back, a move every 16 ms, as fast as the page takes them. */
async function dragPan() {
  const pts = []; const dx = box.w * 0.35, dy = PHONE ? 0 : box.h * 0.2; // a phone keeps vertical swipes for page scroll (touch-action: pan-y)
  for (let i = 0; i <= 40; i++) pts.push([box.x - dx * Math.sin((i / 40) * Math.PI * 2), box.y - dy * Math.sin((i / 40) * Math.PI * 2)]);
  if (PHONE) {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pts[0][0], y: pts[0][1] }] });
    for (const [x, y] of pts) { await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] }); await sleep(16); }
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: pts[0][0], y: pts[0][1], button: "left", buttons: 1, clickCount: 1 });
    for (const [x, y] of pts) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 }); await sleep(16); }
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pts.at(-1)[0], y: pts.at(-1)[1], button: "left", buttons: 0, clickCount: 1 });
  }
}
/** Pinch as the browser reports it to pages (ctrl + wheel, the path a trackpad pinch takes): in, then out. */
async function wheelZoom() {
  for (let i = 0; i < 30; i++) { await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: box.x, y: box.y, deltaX: 0, deltaY: i < 15 ? -12 : 12, modifiers: 2 }); await sleep(16); }
}
/** Taps on the on-map zoom buttons: each one glides for 320 ms. */
async function buttonZoom() {
  for (const label of ["Zoom in", "Zoom in", "Zoom out", "Zoom out"]) { await evaluate(`(() => { document.querySelector('.cs-zoom [aria-label="${label}"]').click(); return true; })()`); await sleep(450); }
}

const stat = (xs) => {
  const s = [...xs].sort((a, b) => a - b), q = (p) => s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0;
  return { frames: s.length, median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +(s.at(-1) || 0).toFixed(1), over16: s.length ? +(100 * s.filter((x) => x > 16.7).length / s.length).toFixed(1) : 0, over33: s.length ? +(100 * s.filter((x) => x > 33.4).length / s.length).toFixed(1) : 0, dropped: s.length ? +(100 * s.filter((x) => x > 20).length / s.length).toFixed(1) : 0 };
};
// A trace of the same gesture: how much rendering work each camera update costs, which the frame times above only show
// once it no longer fits in a frame. Main thread: style, layout, pre-paint, paint and layerize (the work a viewBox change
// causes); raster: turning the painted picture into pixels, on Chrome's raster threads.
const RENDER = new Set(["UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize", "UpdateLayer", "Commit"]);
const RASTER = new Set(["RasterTask"]);
async function traced(fn) {
  const events = []; const on = (d) => { if (d.method === "Tracing.dataCollected") events.push(...d.params.value); };
  listeners.push(on);
  const finished = new Promise((r) => listeners.push((d) => d.method === "Tracing.tracingComplete" && r()));
  await send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "toplevel"] } });
  const m0 = await evaluate(`__mf.moves`); await evaluate(`(() => { __mf.on = true; return true; })()`);
  const t0 = Date.now(); await fn(); await sleep(300); const elapsed = Date.now() - t0;
  const moves = (await evaluate(`(() => { __mf.on = false; return __mf.moves; })()`)) - m0;
  await send("Tracing.end"); await finished; listeners.splice(listeners.indexOf(on), 1);
  const main = events.filter((e) => e.ph === "M" && e.name === "thread_name" && e.args?.name === "CrRendererMain").map((e) => `${e.pid}:${e.tid}`);
  const busy = new Map(); for (const e of events) if (e.ph === "X" && e.name === "RunTask" && main.includes(`${e.pid}:${e.tid}`)) busy.set(`${e.pid}:${e.tid}`, (busy.get(`${e.pid}:${e.tid}`) || 0) + e.dur);
  const page = [...busy.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  // Union of intervals, so nested events (a Paint inside a Paint) count once.
  const union = (xs) => { let sum = 0, end = -Infinity; for (const [a, b] of xs.sort((p, q) => p[0] - q[0])) { if (b <= end) continue; sum += b - Math.max(a, end); end = b; } return sum; };
  const render = [], rasters = [], tasks = [];
  for (const e of events) {
    if (e.ph !== "X" || !e.dur) continue;
    const here = `${e.pid}:${e.tid}` === page, span = [e.ts, e.ts + e.dur];
    if (here && RENDER.has(e.name)) render.push(span);
    if (here && e.name === "RunTask") tasks.push(span);
    if (RASTER.has(e.name) && e.pid === +page.split(":")[0]) rasters.push(span);
  }
  return { moves, elapsed, render: union(render) / 1000, raster: union(rasters) / 1000, busy: union(tasks) / 1000 };
}

const out = { url: URL_, width: W, height: H, phone: PHONE, cpu: CPU, theme: THEME, reducedMotion: flag("reduced-motion"), runs: RUNS, scene, gestures: {} };
for (const [name, fn] of [["drag pan", dragPan], ["pinch zoom (ctrl+wheel)", wheelZoom], ["zoom buttons", buttonZoom]]) {
  const frames = [], long = []; let moves = 0;
  for (let r = 0; r < RUNS; r++) { await reset(); await start(); await fn(); await sleep(300); const m = await stop(); frames.push(...m.frames); long.push(...m.long); moves += m.moves; }
  let cost = null;
  if (!flag("no-trace")) { await reset(); await evaluate(`(() => { __mf.moves = 0; return true; })()`); const t = await traced(fn);
    cost = { renderPerUpdate: +(t.render / Math.max(1, t.moves)).toFixed(1), rasterPerUpdate: +(t.raster / Math.max(1, t.moves)).toFixed(1), mainBusy: +(100 * t.busy / t.elapsed).toFixed(0) }; }
  out.gestures[name] = { ...stat(frames), cameraUpdates: moves, longTasks: long.length, longestTask: +(Math.max(0, ...long)).toFixed(0), ...(cost || {}) };
}
if (flag("json")) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`${W}×${H}${PHONE ? " phone (touch)" : ""}, CPU ×${CPU}, ${THEME}${flag("reduced-motion") ? ", reduced motion" : ""}; scene ${scene.elements} elements; ${RUNS} runs each`);
  console.log("gesture                    frames  median  p95    max    >16.7ms  >20ms  >33ms  camera  long tasks (longest)  render/update  raster/update  main busy");
  for (const [k, v] of Object.entries(out.gestures)) console.log(`${k.padEnd(26)} ${String(v.frames).padStart(6)}  ${String(v.median).padStart(6)}  ${String(v.p95).padStart(5)}  ${String(v.max).padStart(5)}  ${String(v.over16 + "%").padStart(7)}  ${String(v.dropped + "%").padStart(5)}  ${String(v.over33 + "%").padStart(5)}  ${String(v.cameraUpdates).padStart(6)}  ${`${v.longTasks} (${v.longestTask} ms)`.padEnd(20)} ${String(v.renderPerUpdate ?? "-").padStart(9)} ms  ${String(v.rasterPerUpdate ?? "-").padStart(9)} ms  ${String(v.mainBusy ?? "-").padStart(6)}%`);
}
process.exit(0);
