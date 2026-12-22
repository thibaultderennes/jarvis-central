// The agent API's bearer check (lib/auth.ts agentOk → lib/bearer.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bearerHashOk, bearerOk, isSha256Hex, sha256Hex } from "../lib/bearer.ts";

const T = "a".repeat(64);

test("accepts the exact token", () => assert.equal(bearerOk(`Bearer ${T}`, T), true));
test("refuses a wrong, longer or shorter token", () => {
  assert.equal(bearerOk(`Bearer ${"b".repeat(64)}`, T), false);
  assert.equal(bearerOk(`Bearer ${T}x`, T), false);
  assert.equal(bearerOk(`Bearer ${T.slice(1)}`, T), false);
});
test("refuses a missing header or another scheme", () => {
  assert.equal(bearerOk(null, T), false);
  assert.equal(bearerOk("", T), false);
  assert.equal(bearerOk(`Basic ${T}`, T), false);
  assert.equal(bearerOk(T, T), false);
});
test("refuses everything when the token isn't configured or is too short", () => {
  assert.equal(bearerOk("Bearer ", undefined), false);
  assert.equal(bearerOk("Bearer ", ""), false);
  assert.equal(bearerOk("Bearer short", "short"), false);
});

// The report-mail token: the site keeps only its SHA-256 (kv mail.token_hash, set by `setup.mjs mail`).
test("hash check: accepts the token whose SHA-256 is stored, nothing else", () => {
  const h = sha256Hex(T);
  assert.ok(isSha256Hex(h));
  assert.equal(bearerHashOk(`Bearer ${T}`, h), true);
  assert.equal(bearerHashOk(`Bearer ${"b".repeat(64)}`, h), false);
  assert.equal(bearerHashOk(`Bearer ${h}`, h), false, "the hash itself is not a token");
  assert.equal(bearerHashOk(T, h), false);
  assert.equal(bearerHashOk(null, h), false);
});
test("hash check: refuses everything without a well-formed stored hash, or with a short token", () => {
  for (const bad of [undefined, null, "", "x", sha256Hex(T).toUpperCase(), { hash: sha256Hex(T) }]) assert.equal(bearerHashOk(`Bearer ${T}`, bad), false, String(bad));
  assert.equal(bearerHashOk("Bearer short", sha256Hex("short")), false);
});
