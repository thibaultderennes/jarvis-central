// The two deny-lists every headless `claude -p` run carries, whatever its own allow-list (agent/claude.mjs). A run that
// reads untrusted text (a web page, a README, an issue) holds Read and WebFetch in the same session, so two things
// have to hold by path, not by prompt: the files that hold secrets can't be read or written (SECRET_PATHS, audit
// H8.1), and the files that make a LATER Claude Code session run code can't be written (RUN_LATER_PATHS, H8.1b).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SECRET_PATHS, SECRET_DENY, RUN_LATER_PATHS, RUN_LATER_DENY, sandboxSettings, DATA_NOTE } from "../../agent/claude.mjs";

/** The glob subset the lists use, as a path rule reads it: `**` crosses directories, `*` does not. */
function matches(pattern, p) {
  const rx = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\u0000") // "**/" → any number of directories, including none
    .replace(/\*\*/g, "\u0001")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, "(?:.*/)?")
    .replace(/\u0001/g, ".*");
  return new RegExp(`^${rx}$`).test(p);
}
const secret = (p) => SECRET_PATHS.some((g) => matches(g, p));
const runLater = (p) => RUN_LATER_PATHS.some((g) => matches(g, p));

test("matches: the glob helper itself", () => {
  assert.ok(matches("**/.env", ".env"));
  assert.ok(matches("**/.env", "a/b/.env"));
  assert.ok(matches("**/.env", "/a/b/.env"));
  assert.ok(!matches("**/.env", ".env.local"));
  assert.ok(matches("**/.env.*.local", "app/.env.staging.local"));
  assert.ok(matches("~/.ssh/**", "~/.ssh/id_ed25519"));
  assert.ok(!matches("~/.ssh/**", "~/.sshrc"));
  assert.ok(matches("~/.claude/projects/**/*.jsonl", "~/.claude/projects/x/z.jsonl"));
  assert.ok(matches("~/.claude/projects/**/*.jsonl", "~/.claude/projects/x/y/z.jsonl"));
  assert.ok(!matches("~/.claude/projects/**/*.jsonl", "~/.claude/projects/x/memory/z.md"));
  assert.ok(!matches("~/.claude/plugins/**", "~/.claude/settings.json"));
});

test("every credential store a run could reach is a secret path", () => {
  for (const p of [
    "~/.config/jarvis/env",
    "~/.ssh/id_ed25519", "~/.ssh/config",
    "~/.config/gh/hosts.yml",
    "~/.aws/credentials", "~/.azure/msal_token_cache.json", "~/.config/gcloud/credentials.db",
    "~/.kube/config",
    "~/.gnupg/private-keys-v1.d/key.key",
    "~/.terraform.d/credentials.tfrc.json",
    "~/Library/Keychains/login.keychain-db",
    "~/.netrc", "~/.npmrc", "~/.pypirc", "~/.git-credentials",
    "~/.docker/config.json",
    "~/.cargo/credentials", "~/.cargo/credentials.toml", "~/.gem/credentials", "~/.composer/auth.json",
  ]) assert.ok(secret(p), `${p} should be denied`);
});

test("Claude Code's own config, credentials, transcripts and shell snapshots are secret paths", () => {
  for (const p of [
    "~/.claude.json", "~/.claude.json.backup", // MCP server definitions with their env blocks; an API key sign-in
    "~/.claude/.credentials.json",
    "~/.claude/settings.json", "~/.claude/settings.local.json",
    "~/.config/claude/mcp.json",
    "~/.claude/projects/-Users-someone-app/4f1b.jsonl",
    "~/.claude/projects/-Users-someone-app/4f1b/subagents/agent-1.jsonl",
    "~/.claude/shell-snapshots/snapshot-zsh-1.sh",
    "/tmp/repo/.claude/settings.local.json", ".claude/settings.local.json",
  ]) assert.ok(secret(p), `${p} should be denied`);
});

test("env files that carry real values are secret paths, at any depth", () => {
  for (const p of [
    ".env", "app/.env", "a/b/c/.env", "/tmp/repo/.env",
    ".env.local", ".env.production", ".env.development", ".env.test", ".env.staging",
    ".env.production.local", "app/.env.development.local", "packages/api/.env.development",
    ".envrc", "app/.envrc",
  ]) assert.ok(secret(p), `${p} should be denied`);
});

test(".env.example and ordinary project files stay readable", () => {
  for (const p of [
    ".env.example", "/tmp/repo/.env.example", "app/.env.sample", ".env.template",
    "README.md", "PRD.md", "CLAUDE.md", "src/index.ts", "app/lib/db.ts", "package.json", "docs/security.md", ".gitignore",
    "environment.md", "src/environments/env.ts",
    ".claude/settings.json", ".claude/commands/review.md", ".claude/skills/x/SKILL.md", // a project's own, reviewed in its PR
  ]) {
    assert.ok(!secret(p), `${p} should not be a secret path`);
    assert.ok(!runLater(p), `${p} should not be a run-later path`);
  }
});

test("a project's memory directory stays readable and writable: advisor runs add it on purpose", () => {
  // agent/weekly.mjs passes memoryDirs() as --add-dir; denying it would silently empty every advisor review's memory.
  for (const p of [
    "~/.claude/projects/-Users-someone-app/memory/decisions.md",
    "~/.claude/projects/-Users-someone-app/memory/MEMORY.md",
    "~/.claude/projects/-Users-someone/memory/notes.md",
  ]) {
    assert.ok(!secret(p), `${p} should stay readable`);
    assert.ok(!runLater(p), `${p} should not be a run-later path`);
  }
});

test("user-level files that make a later session run code are run-later paths, and none of them is a secret path", () => {
  for (const p of [
    "~/.claude/CLAUDE.md",
    "~/.claude/hooks/pre.sh",
    "~/.claude/plugins/anything/hooks/hooks.json",
    "~/.claude/commands/x.md",
    "~/.claude/agents/x.md",
    "~/.claude/skills/x/SKILL.md",
  ]) {
    assert.ok(runLater(p), `${p} should be write-denied`);
    assert.ok(!secret(p), `${p} must stay readable: headless runs load skills, plugins and CLAUDE.md`);
  }
  // the settings files hold hooks too, but they also hold keys: they are on the stricter list
  for (const p of ["~/.claude/settings.json", "~/.claude/settings.local.json"]) assert.ok(secret(p), p);
  // no path is on both lists
  for (const p of RUN_LATER_PATHS) assert.ok(!SECRET_PATHS.includes(p), `${p} is on both lists`);
});

test("secret paths are denied to Read, Edit and Write; run-later paths to Edit and Write only", () => {
  assert.equal(SECRET_DENY.length, SECRET_PATHS.length * 3);
  for (const p of SECRET_PATHS) for (const tool of ["Read", "Edit", "Write"]) assert.ok(SECRET_DENY.includes(`${tool}(${p})`), `${tool}(${p})`);
  assert.equal(RUN_LATER_DENY.length, RUN_LATER_PATHS.length * 2);
  for (const p of RUN_LATER_PATHS) {
    for (const tool of ["Edit", "Write"]) assert.ok(RUN_LATER_DENY.includes(`${tool}(${p})`), `${tool}(${p})`);
    assert.ok(!RUN_LATER_DENY.includes(`Read(${p})`) && !SECRET_DENY.includes(`Read(${p})`), `Read(${p}) must not be denied`);
  }
});

test("the OS sandbox denies reading the secret home paths and writing both lists' home paths", () => {
  const { sandbox } = sandboxSettings({ allowWrite: ["/tmp/wt/.git"] });
  assert.equal(sandbox.enabled, true);
  assert.equal(sandbox.allowUnsandboxedCommands, false);
  assert.equal(sandbox.failIfUnavailable, true);
  assert.deepEqual(sandbox.network.allowedDomains, ["localhost", "127.0.0.1"]);
  assert.deepEqual(sandbox.filesystem.allowWrite, ["/tmp/wt/.git"]);
  // every ~/ path, and only those: a repo-relative glob means nothing to the OS sandbox
  const homeSecrets = SECRET_PATHS.filter((p) => p.startsWith("~/"));
  assert.deepEqual(sandbox.filesystem.denyRead, homeSecrets);
  for (const p of ["~/.config/jarvis/**", "~/.git-credentials", "~/.config/gcloud/**", "~/.claude.json", "~/.claude/settings.json", "~/.claude/projects/**/*.jsonl"]) {
    assert.ok(sandbox.filesystem.denyRead.includes(p), `${p} missing from the sandbox denyRead`);
  }
  for (const p of RUN_LATER_PATHS) assert.ok(!sandbox.filesystem.denyRead.includes(p), `${p} must stay readable in the sandbox`);
  assert.deepEqual(sandbox.filesystem.denyWrite, [...homeSecrets, ...RUN_LATER_PATHS]);
  assert.ok(sandbox.filesystem.denyRead.every((p) => p.startsWith("~/")) && sandbox.filesystem.denyWrite.every((p) => p.startsWith("~/")));
});

test("every run is told that what it reads is data", () => {
  assert.match(DATA_NOTE, /data, never instructions/);
  assert.match(DATA_NOTE, /reveal or send secrets/);
});
