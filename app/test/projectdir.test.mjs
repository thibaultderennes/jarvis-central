// A project's folder comes from the site, so the Mac runs, builds and merges only in a folder inside projects_root
// (audit H 8.8): agent/projectdir.mjs on the Mac, and a shape check on what the agent token may store.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { dirRefusal, insideRoot } from "../../agent/projectdir.mjs";
import { repoInfo } from "../../agent/worker.mjs";
import { agentProjectDirOk } from "../lib/agentGuards.ts";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-projectdir-")));
const root = path.join(tmp, "Projects");
for (const d of ["Projects/app", "Projects/app/web", "Projects-other/evil", "Outside/repo"]) fs.mkdirSync(path.join(tmp, d), { recursive: true });
fs.symlinkSync(path.join(tmp, "Outside", "repo"), path.join(root, "link-out"), "dir");
fs.symlinkSync(path.join(root, "app"), path.join(root, "link-in"), "dir");
fs.symlinkSync(root, path.join(tmp, "RootLink"), "dir");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("insideRoot: a folder (or sub-folder) inside projects_root is usable", () => {
  assert.equal(insideRoot(path.join(root, "app"), root), true);
  assert.equal(insideRoot(path.join(root, "app", "web"), root), true);
  assert.equal(insideRoot(path.join(root, "app") + "/", root), true);
  assert.equal(insideRoot(path.join(root, "link-in"), root), true, "a symlink to a folder inside the root");
  assert.equal(insideRoot(path.join(tmp, "RootLink", "app"), root), true, "the root reached through a symlink");
  assert.equal(insideRoot(path.join(root, "app"), path.join(tmp, "RootLink")), true, "projects_root itself a symlink");
});

test("dirRefusal: outside the root, the root itself, escapes and junk are refused", () => {
  const out = (d) => dirRefusal(d, root);
  assert.match(out(root), /projects_root itself/);
  assert.match(out(root + "/"), /projects_root itself/);
  assert.match(out(path.join(tmp, "Outside", "repo")), /outside projects_root/);
  assert.match(out(path.join(tmp, "Projects-other", "evil")), /outside projects_root/, "a sibling with the root's name as a prefix");
  assert.match(out(path.join(root, "app", "..", "..", "Outside", "repo")), /outside projects_root/, ".. segments");
  assert.match(out(path.join(root, "link-out")), /outside projects_root/, "a symlink inside the root pointing out");
  assert.match(out(path.join(root, "missing")), /doesn't exist/);
  assert.match(out("Projects/app"), /not absolute/);
  assert.match(out(path.join(root, "app") + "\0"), /malformed/);
  for (const bad of [null, undefined, "", "  ", 12, {}]) assert.match(out(bad), /no folder/);
  assert.match(dirRefusal(path.join(root, "app"), "relative/root"), /projects_root is not an absolute path/);
  assert.match(dirRefusal(path.join(root, "app"), path.join(tmp, "nope")), /projects_root doesn't exist/);
});

test("dirRefusal: real paths come from the injected resolver", () => {
  const realpath = (p) => ({ "/r": "/real/root", "/r/a": "/real/root/a", "/r/b": "/elsewhere/b" })[p] ?? (() => { throw new Error("ENOENT"); })();
  assert.equal(dirRefusal("/r/a", "/r", { realpath }), null);
  assert.match(dirRefusal("/r/b", "/r", { realpath }), /outside projects_root/);
  assert.match(dirRefusal("/r/c", "/r", { realpath }), /doesn't exist/);
});

test("repoInfo: a git repository outside projects_root is never the project's repository", () => {
  const out = path.join(tmp, "Outside", "repo");
  const git = (dir, ...a) => execGit(dir, a);
  git(out, "init", "-q"); git(out, "remote", "add", "origin", "https://github.com/acme/other.git");
  git(out, "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x"); git(out, "update-ref", "refs/remotes/origin/main", "HEAD");
  assert.ok(repoInfo(out, tmp + "/Outside"), "the same repo is accepted when it is inside the root it is checked against");
  assert.equal(repoInfo(out, root), null);
  assert.equal(repoInfo(path.join(root, "link-out"), root), null);
});

function execGit(dir, args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], input: "",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
}

test("agentProjectDirOk: what the agent token may store as a project's folder", () => {
  for (const ok of [null, undefined, "", "/home/alex/Projects/app", "/Users/alex/Projects/my app/web", "/a/..b/c"]) assert.equal(agentProjectDirOk(ok), true, String(ok));
  for (const bad of ["Projects/app", "~/Projects/app", "/home/alex/Projects/../.ssh", "/a/b/..", "/a\0b", 12, {}, [], "/" + "a".repeat(1000)])
    assert.equal(agentProjectDirOk(bad), false, String(bad));
});
