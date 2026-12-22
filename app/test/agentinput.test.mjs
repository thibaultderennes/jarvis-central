// What the agent token may write as an item or a message status (audit H 6.7): bounded text, known owners and
// statuses, so a token holder (or a buggy script) gets a 400 instead of junk rows or a 500.
import { test } from "node:test";
import assert from "node:assert/strict";
import { itemInputError, ITEM_LIMITS, ITEM_OWNERS, ITEM_STATUSES } from "../lib/itemStatus.ts";
import { MESSAGE_STATUSES, isMessageStatus } from "../lib/inbox.ts";

const ok = { project_id: "demo", section: "build", title: "Ship the thing" };

test("itemInputError: a normal item passes, with every optional field", () => {
  assert.equal(itemInputError(ok), null);
  assert.equal(itemInputError({ ...ok, detail: "steps", owner: "claude", due: "2027-01-31", note: "", sort: 3, status: "doing" }), null);
  for (const owner of [...ITEM_OWNERS, null, ""]) assert.equal(itemInputError({ ...ok, owner }), null, String(owner));
  assert.equal(itemInputError({ ...ok, title: "t".repeat(ITEM_LIMITS.title), detail: "d".repeat(ITEM_LIMITS.detail) }), null);
});

test("itemInputError: missing, overlong and unknown values are refused", () => {
  for (const bad of [null, undefined, [], "x"]) assert.match(itemInputError(bad), /must be an object/);
  for (const k of ["project_id", "section", "title"]) {
    assert.match(itemInputError({ ...ok, [k]: "" }), new RegExp(`${k} is required`));
    assert.match(itemInputError({ ...ok, [k]: 12 }), new RegExp(`${k} is required`));
  }
  assert.match(itemInputError({ ...ok, title: "t".repeat(ITEM_LIMITS.title + 1) }), /title is at most 300/);
  assert.match(itemInputError({ ...ok, section: "s".repeat(81) }), /section is at most 80/);
  assert.match(itemInputError({ ...ok, detail: "d".repeat(ITEM_LIMITS.detail + 1) }), /detail is at most/);
  assert.match(itemInputError({ ...ok, detail: { a: 1 } }), /detail is at most/);
  assert.match(itemInputError({ ...ok, id: "i".repeat(121) }), /at most 120/);
  assert.match(itemInputError({ ...ok, owner: "mallory" }), /owner must be one of founder, claude, both/);
  assert.match(itemInputError({ ...ok, status: "archived" }), /status must be one of/);
  assert.match(itemInputError({ ...ok, due: "next week" }), /due must be YYYY-MM-DD/);
  assert.match(itemInputError({ ...ok, created_at: "yesterday" }), /created_at must be an ISO date/);
  assert.match(itemInputError({ ...ok, sort: "first" }), /sort must be a number/);
});

test("itemInputError: an import row also needs its id", () => {
  assert.match(itemInputError(ok, { full: true }), /id is required/);
  assert.equal(itemInputError({ ...ok, id: "ship-the-thing", status: "done", created_at: "2026-01-01T00:00:00Z" }, { full: true }), null);
  assert.deepEqual([...ITEM_STATUSES], ["todo", "doing", "done", "cancelled"]);
});

test("message statuses: the ones the worker, the CLI and the site use, nothing else", () => {
  assert.deepEqual(MESSAGE_STATUSES, ["new", "seen", "working", "answered", "done", "needs_you", "error"]);
  for (const s of MESSAGE_STATUSES) assert.equal(isMessageStatus(s), true, s);
  for (const s of ["", "deleted", "NEW", null, 1, ["new"]]) assert.equal(isMessageStatus(s), false, String(s));
});
