// What the agent token may write: PR links the worker merges (audit H 8.5) and kv keys (audit H 3.5).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parsePrUrl, agentMayWriteKv, agentMayReadKv, AGENT_KV_WRITABLE } from "../lib/agentGuards.ts";
import { parsePrUrl as agentParsePrUrl, githubRepoOf, prMergeRefusal } from "../../agent/prurl.mjs";

test("parsePrUrl: only https://github.com/<owner>/<repo>/pull/<n>", () => {
  for (const parse of [parsePrUrl, agentParsePrUrl]) {
    assert.deepEqual(parse("https://github.com/acme/demo/pull/12"), { owner: "acme", repo: "demo", number: 12 });
    assert.deepEqual(parse("https://github.com/a-b/my.repo_x/pull/1"), { owner: "a-b", repo: "my.repo_x", number: 1 });
    for (const bad of [null, undefined, "", 12, "http://github.com/acme/demo/pull/1", "https://github.com.evil.io/acme/demo/pull/1",
      "https://evil.io/github.com/acme/demo/pull/1", "https://github.com/acme/demo/pull/0", "https://github.com/acme/demo/pull/1/files",
      "https://github.com/acme/demo/issues/1", "https://github.com/acme/../pull/1", "https://github.com/acme/demo/pull/1?x=1",
      "https://github.com/acme/demo/pull/1 --admin", "-https://github.com/acme/demo/pull/1", "https://github.com/-acme/demo/pull/1"])
      assert.equal(parse(bad), null, String(bad));
  }
});

test("githubRepoOf: ssh, scp-style and https GitHub remotes; other hosts null", () => {
  assert.equal(githubRepoOf("git@github.com:Acme/Demo.git"), "acme/demo");
  assert.equal(githubRepoOf("https://github.com/acme/demo"), "acme/demo");
  assert.equal(githubRepoOf("https://github.com/acme/demo.git\n"), "acme/demo");
  assert.equal(githubRepoOf("https://token@github.com/acme/demo.git"), "acme/demo");
  assert.equal(githubRepoOf("ssh://git@github.com/acme/demo.git"), "acme/demo");
  assert.equal(githubRepoOf("https://gitlab.com/acme/demo"), null);
  assert.equal(githubRepoOf("https://notgithub.com/acme/demo"), null);
  assert.equal(githubRepoOf(""), null);
});

test("prMergeRefusal: merges only a PR in the project's own repository", () => {
  const origin = "git@github.com:acme/demo.git";
  assert.equal(prMergeRefusal("https://github.com/acme/demo/pull/7", origin), null);
  assert.equal(prMergeRefusal("https://github.com/ACME/demo/pull/7", origin), null, "GitHub names are case-insensitive");
  assert.match(prMergeRefusal("https://github.com/acme/other/pull/7", origin), /acme\/other, not in this project's repository acme\/demo/);
  assert.match(prMergeRefusal("https://github.com/evil/demo/pull/7", origin), /not in this project's repository/);
  assert.match(prMergeRefusal("https://example.com/acme/demo/pull/7", origin), /not a GitHub pull request URL/);
  assert.match(prMergeRefusal("https://github.com/acme/demo/pull/7", "https://gitlab.com/acme/demo.git"), /not a GitHub repository/);
});

test("kv: the agent writes only its own keys, never session or sign-in state", () => {
  for (const k of ["projects.rescan", "projects.setup", "rollover.today"]) assert.ok(agentMayWriteKv(k), k);
  for (const k of ["session.epoch", "Session.epoch", "auth.lockout", "prefs", "map.choices", "dashboard.layout", "worker.heartbeat", "planner.settings", "projects.ignored", "", null, 1])
    assert.equal(agentMayWriteKv(k), false, String(k));
  assert.equal(agentMayReadKv("session.epoch"), false);
  assert.equal(agentMayReadKv("auth.x"), false);
  // The report-mail token's hash: replaced through PUT /api/agent/mail, never read back, never written through PUT kv.
  for (const k of ["mail.token_hash", "Mail.token_hash", "mail.token"]) { assert.equal(agentMayReadKv(k), false, k); assert.equal(agentMayWriteKv(k), false, k); }
  assert.equal(agentMayWriteKv("mail.types"), false);
  for (const k of ["planner.settings", "projects.ignored", "projects.rescan", "projects.setup"]) assert.ok(agentMayReadKv(k), k);
});

test("kv allow-list covers every key the agent scripts PUT", () => {
  // Each `api("PUT", "/api/agent/kv", { key: … })` in agent/: the key is a literal or a KEY constant in the same file.
  const dir = new URL("../../agent/", import.meta.url);
  const found = new Set();
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".mjs"))) {
    const src = fs.readFileSync(new URL(f, dir), "utf8");
    for (const m of src.matchAll(/"PUT",\s*"\/api\/agent\/kv",\s*\{\s*key:\s*("([^"]+)"|KEY)/g)) {
      const key = m[2] || src.match(/const KEY = "([^"]+)"/)?.[1];
      assert.ok(key, `${f}: a kv PUT whose key the test can't read`);
      found.add(key);
    }
  }
  assert.deepEqual([...found].sort(), [...AGENT_KV_WRITABLE].sort());
});
