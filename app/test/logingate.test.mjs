// The login lockout (lib/loginGate.ts), against an in-memory stand-in for the login_attempts table.
// Each store call is its own committed statement, as on the Neon HTTP driver the route uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_FAILS, WINDOW_MIN, reserveAttempt } from "../lib/loginGate.ts";

function table({ now = () => Date.now(), delay = false } = {}) {
  const rows = []; let seq = 0;
  const tick = () => (delay ? new Promise((r) => setTimeout(r, Math.random() * 3)) : Promise.resolve());
  const store = {
    async open(ip) { await tick(); const id = String(++seq); rows.push({ id, ip, ok: false, at: now() }); return id; },
    async otherFails(ip, id, min) { await tick(); return rows.filter((r) => r.ip === ip && !r.ok && r.id !== id && r.at > now() - min * 60_000).length; },
    async drop(id) { await tick(); const i = rows.findIndex((r) => r.id === id); if (i >= 0) rows.splice(i, 1); },
    async markOk(id) { await tick(); rows.find((r) => r.id === id).ok = true; },
  };
  return { rows, store };
}
/** One sign-in as the route does it: reserve, then check the credentials. Returns the HTTP status. */
async function signIn(store, ip, good) {
  const a = await reserveAttempt(store, ip);
  if (a.locked) return 429;
  if (!good) return 401;
  await store.markOk(a.id);
  return 200;
}

test("the limits are the documented ones", () => { assert.equal(MAX_FAILS, 5); assert.equal(WINDOW_MIN, 15); });

test("a correct sign-in passes and leaves one successful row", async () => {
  const { rows, store } = table();
  assert.equal(await signIn(store, "1.1.1.1", true), 200);
  assert.deepEqual(rows.map((r) => [r.ip, r.ok]), [["1.1.1.1", true]]);
});
test("a correct sign-in still passes after four failures", async () => {
  const { store } = table();
  for (let i = 0; i < 4; i++) assert.equal(await signIn(store, "1.1.1.1", false), 401);
  assert.equal(await signIn(store, "1.1.1.1", true), 200);
});
test("successful sign-ins never count towards the lockout", async () => {
  const { store } = table();
  for (let i = 0; i < 20; i++) assert.equal(await signIn(store, "1.1.1.1", true), 200);
});
test("the sixth attempt after five failures is refused, even with the right password", async () => {
  const { rows, store } = table();
  for (let i = 0; i < 5; i++) assert.equal(await signIn(store, "1.1.1.1", false), 401);
  assert.equal(await signIn(store, "1.1.1.1", true), 429);
  assert.equal(await signIn(store, "1.1.1.1", false), 429);
  assert.equal(rows.length, 5, "refused attempts add no rows");
});
test("being refused doesn't extend the lockout: it ends 15 minutes after the failures", async () => {
  let t = 1_000_000_000;
  const { store } = table({ now: () => t });
  for (let i = 0; i < 5; i++) await signIn(store, "1.1.1.1", false);
  t += 14 * 60_000;
  for (let i = 0; i < 30; i++) assert.equal(await signIn(store, "1.1.1.1", true), 429);
  t += 61_000;
  assert.equal(await signIn(store, "1.1.1.1", true), 200);
});
test("one address being locked out doesn't lock another", async () => {
  const { store } = table();
  for (let i = 0; i < 6; i++) await signIn(store, "6.6.6.6", false);
  assert.equal(await signIn(store, "1.1.1.1", true), 200);
});
test("parallel wrong attempts can't get more than five password checks in a window", async () => {
  for (let round = 0; round < 25; round++) {
    const { rows, store } = table({ delay: true });
    const got = await Promise.all(Array.from({ length: 40 }, () => signIn(store, "6.6.6.6", false)));
    assert.ok(got.filter((s) => s === 401).length <= MAX_FAILS, `checked ${got.filter((s) => s === 401).length} passwords`);
    assert.ok(rows.length <= MAX_FAILS);
    // and later bursts in the same window get no further
    const more = await Promise.all(Array.from({ length: 40 }, () => signIn(store, "6.6.6.6", false)));
    assert.ok(got.concat(more).filter((s) => s === 401).length <= MAX_FAILS);
  }
});
test("a refused attempt whose row can't be removed is still refused", async () => {
  const { store } = table();
  for (let i = 0; i < 5; i++) await signIn(store, "1.1.1.1", false);
  store.drop = async () => { throw new Error("database away"); };
  assert.equal(await signIn(store, "1.1.1.1", true), 429);
});
