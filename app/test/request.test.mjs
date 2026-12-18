// Body size limits and the caller's address (lib/request.ts): what the login, agent and calendar routes read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BODY_LIMIT, clientIp, formFrom, readCapped } from "../lib/request.ts";

const post = (body, headers = {}) => new Request("https://example.test/x", { method: "POST", body, headers, duplex: "half" });
const chunked = (parts) => new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); } });

test("a body under the limit comes back byte for byte", async () => {
  const bytes = await readCapped(post(JSON.stringify({ a: "é", n: 1 })), 1024);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), { a: "é", n: 1 });
});
test("a body exactly at the limit passes, one byte more is refused", async () => {
  assert.equal((await readCapped(post("x".repeat(100)), 100)).byteLength, 100);
  assert.equal(await readCapped(post("x".repeat(101)), 100), null);
});
test("a declared Content-Length over the limit is refused without reading", async () => {
  let pulled = false;
  const body = new ReadableStream({ pull(c) { pulled = true; c.enqueue(new Uint8Array(10)); c.close(); } }, { highWaterMark: 0 });
  assert.equal(await readCapped(post(body, { "content-length": "5000" }), 100), null);
  assert.equal(pulled, false);
});
test("a streamed body with no length is cut off at the limit", async () => {
  assert.equal(await readCapped(post(chunked(["a".repeat(60), "b".repeat(60)])), 100), null);
  assert.equal((await readCapped(post(chunked(["a".repeat(40), "b".repeat(40)])), 100)).byteLength, 80);
});
test("no body reads as empty", async () => {
  assert.equal((await readCapped(new Request("https://example.test/x", { method: "POST" }), 100)).byteLength, 0);
});

// The sign-in form is posted by the browser as multipart FormData (app/login/page.tsx): the fields must survive the cap.
test("the login form parses to the same fields after the capped read: multipart", async () => {
  const fd = new FormData(); fd.set("password", "correct horse battery staple é&=+"); fd.set("code", "123 456");
  const req = post(fd);
  const form = await formFrom(await readCapped(req, BODY_LIMIT.login), req.headers.get("content-type"));
  assert.equal(form.get("password"), "correct horse battery staple é&=+");
  assert.equal(form.get("code"), "123 456");
});
test("the login form parses to the same fields after the capped read: urlencoded", async () => {
  const req = post(new URLSearchParams({ password: "p w&d=+é", code: "000000" }));
  const form = await formFrom(await readCapped(req, BODY_LIMIT.login), req.headers.get("content-type"));
  assert.equal(form.get("password"), "p w&d=+é");
  assert.equal(form.get("code"), "000000");
});
test("the longest password a person would type fits the login limit", async () => {
  const fd = new FormData(); fd.set("password", "x".repeat(4096)); fd.set("code", "123456");
  const req = post(fd);
  assert.ok(await readCapped(req, BODY_LIMIT.login));
});
test("an oversized login body is refused", async () => {
  const fd = new FormData(); fd.set("password", "x".repeat(BODY_LIMIT.login)); fd.set("code", "123456");
  assert.equal(await readCapped(post(fd), BODY_LIMIT.login), null);
});
test("something that isn't a form is null, not a throw", async () => {
  assert.equal(await formFrom(new TextEncoder().encode("{}"), "application/json"), null);
  assert.equal(await formFrom(new TextEncoder().encode("a=1"), null), null);
});
test("the agent limit leaves room for the largest economics model (2 MB of data)", () => {
  assert.ok(BODY_LIMIT.agent > 2_000_000 * 1.5);
});

test("clientIp: first hop of x-forwarded-for, trimmed; unknown when missing", () => {
  assert.equal(clientIp(new Headers({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" })), "203.0.113.7");
  assert.equal(clientIp(new Headers()), "unknown");
  assert.equal(clientIp(new Headers({ "x-forwarded-for": "" })), "unknown");
  assert.equal(clientIp(new Headers({ "x-forwarded-for": "9".repeat(500) })).length, 64);
});
