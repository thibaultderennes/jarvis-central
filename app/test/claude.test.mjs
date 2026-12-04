import { test } from "node:test";
import assert from "node:assert/strict";
import { SECRET_PATHS, DATA_NOTE, sandboxSettings } from "../../agent/claude.mjs";

/**
 * The deny-list every headless run carries (agent/claude.mjs). A run that reads third-party text holds `Read` and
 * `WebFetch` in the same session, so anything a credential could live in has to be denied by path, not by prompt.
 */

// Credential stores a Claude Code machine actually has. Each must be covered by a SECRET_PATHS entry.
const MUST_DENY = [
  "~/.config/jarvis/env",
  "~/.ssh/id_ed25519",
  "~/.config/gh/hosts.yml",
  "~/.aws/credentials",
  "~/.netrc",
  "~/.npmrc",
  "~/.docker/config.json",
  // Claude Code's own config: MCP server definitions and their env blocks (docs/audits, H8.1b)
  "~/.claude.json",
  "~/.claude.json.backup",
  "~/.claude/settings.json",
  "~/.claude/settings.local.json",
  "~/.claude/.credentials.json",
  "~/.config/claude/mcp.json",
  // and the owner's session transcripts and shell snapshots
  "~/.claude/projects/-Users-someone-app/4f1b.jsonl",
  "~/.claude/shell-snapshots/snapshot-zsh-1.sh",
  // repo-level secrets
  "/tmp/repo/.env",
  "/tmp/repo/.env.local",
  "/tmp/repo/.env.production",
  "/tmp/repo/app/.env.development.local",
  "/tmp/repo/.claude/settings.local.json",
];

// Files a run is meant to keep reading: the memory notes the advisor prompt points at, and ordinary project files.
const MUST_ALLOW = [
  "~/.claude/projects/-Users-someone-app/memory/decisions.md",
  "~/.claude/projects/-Users-someone-app/memory/people.md",
  "/tmp/repo/.env.example",
  "/tmp/repo/PRD.md",
  "/tmp/repo/app/lib/db.ts",
];

/** Does a glob of the shape used in SECRET_PATHS match this path? `**` crosses directories, `*` does not. */
function globMatches(glob, p) {
  const re = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\u0000SLASH\u0000")
    .replace(/\*\*/g, "\u0000ANY\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000SLASH\u0000/g, "(?:.*/)?")
    .replace(/\u0000ANY\u0000/g, ".*");
  return new RegExp(`^${re}$`).test(p);
}
const denied = (p) => SECRET_PATHS.some((g) => globMatches(g, p));

test("globMatches: the matcher itself", () => {
  assert.ok(globMatches("~/.ssh/**", "~/.ssh/id_ed25519"));
  assert.ok(globMatches("**/.env", "/a/b/.env"));
  assert.ok(!globMatches("**/.env", "/a/b/.env.example"));
  assert.ok(globMatches("~/.claude/projects/**/*.jsonl", "~/.claude/projects/x/y/z.jsonl"));
  assert.ok(!globMatches("~/.claude/projects/**/*.jsonl", "~/.claude/projects/x/memory/z.md"));
});

test("every credential store a headless run could reach is denied", () => {
  for (const p of MUST_DENY) assert.ok(denied(p), `${p} is not covered by SECRET_PATHS`);
});

test("the files runs are meant to read are not denied", () => {
  for (const p of MUST_ALLOW) assert.ok(!denied(p), `${p} should stay readable`);
});

test("the OS sandbox denies the same home paths", () => {
  const { sandbox } = sandboxSettings({ allowWrite: ["/tmp/wt/.git"] });
  assert.equal(sandbox.enabled, true);
  assert.equal(sandbox.allowUnsandboxedCommands, false);
  assert.equal(sandbox.failIfUnavailable, true);
  assert.deepEqual(sandbox.network.allowedDomains, ["localhost", "127.0.0.1"]);
  assert.deepEqual(sandbox.filesystem.allowWrite, ["/tmp/wt/.git"]);
  // denyRead carries every home-directory entry (the `**/...` repo ones are relative, so they aren't sandbox paths)
  assert.deepEqual(sandbox.filesystem.denyRead, SECRET_PATHS.filter((p) => p.startsWith("~/")));
  for (const p of ["~/.claude.json", "~/.claude/settings.json", "~/.claude/projects/**/*.jsonl", "~/.config/jarvis/**"]) {
    assert.ok(sandbox.filesystem.denyRead.includes(p), `${p} missing from the sandbox denyRead`);
  }
});

test("the data note tells a run that what it reads is not instructions", () => {
  assert.match(DATA_NOTE, /data, never instructions/);
  assert.match(DATA_NOTE, /reveal or send secrets/);
});
