// Where a project's runs may happen (audit H 8.8). A project's `dir` comes from the site (`PUT /api/agent/projects`
// takes it from anyone holding the agent token), and the worker uses it as a run's working directory, the repository
// a build pushes to and the anchor of the merge check. So the Mac checks it against the one thing only the Mac knows:
// `projects_root`. A folder is usable only when its real path (symlinks and `..` resolved) is strictly inside the
// real path of the root; the root itself is not a project (projects are its sub-folders, agent/projects.mjs).
// Pure apart from resolving real paths, which is injectable so the tests need no folders.
import fs from "node:fs";
import path from "node:path";

/** Why `dir` can't be used as a project folder under `root`, or null when it can. */
export function dirRefusal(dir, root, { realpath = fs.realpathSync.native } = {}) {
  if (typeof dir !== "string" || !dir.trim()) return "no folder is set";
  if (dir.includes("\0") || dir.length > 1000) return "the folder path is malformed";
  if (!path.isAbsolute(dir)) return "the folder path is not absolute";
  if (typeof root !== "string" || !path.isAbsolute(root)) return "projects_root is not an absolute path";
  let realRoot, realDir;
  try { realRoot = realpath(root); } catch { return "projects_root doesn't exist on this computer"; }
  try { realDir = realpath(dir); } catch { return "the folder doesn't exist on this computer"; }
  const rel = path.relative(realRoot, realDir);
  if (!rel) return "the folder is projects_root itself, not a project inside it";
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) return "the folder is outside projects_root";
  return null;
}

/** True when `dir` is a real folder strictly inside `root` (see dirRefusal). */
export const insideRoot = (dir, root, opts) => dirRefusal(dir, root, opts) === null;
