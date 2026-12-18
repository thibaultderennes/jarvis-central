// A build run commits from a throwaway worktree, so its sandbox must be able to write the repository's **shared**
// `.git` (that is where the commits go, agent/worker.mjs). Git hooks live in that same shared directory and are run
// by every worktree, so a run that wrote `hooks/pre-push` would have it executed by the worker's own `git push`,
// outside the sandbox (docs/audits, H8.3). This module takes a fingerprint of the hooks before the run, compares it
// after, and puts them back, so nothing a run wrote there ever runs.
//
// The hook files themselves are never read as instructions and never shown: only names, sizes and hashes are reported.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** A hook big enough that it is hashed but not kept in memory (so it can be removed but not rewritten). */
export const MAX_HOOK_BYTES = 1024 * 1024;
/** `.sample` files ship with git and are never run; ignore them so a fresh clone isn't reported as a change. */
const ignored = (name) => name.endsWith(".sample");

/** `<common .git>/hooks`, or the path `core.hooksPath` points at when the repository sets one. */
export function hooksDirOf(commonDir, hooksPath = "") {
  const p = String(hooksPath || "").trim();
  if (!p) return path.join(commonDir, "hooks");
  return path.isAbsolute(p) ? p : path.resolve(commonDir, "..", p);
}

/** Pure: one line per hook, `name sha256:<hex> <octal mode>`, sorted. Keyed by name. */
export function fingerprint(files) {
  const out = {};
  for (const f of files) {
    if (!f || !f.name || ignored(f.name)) continue;
    const h = crypto.createHash("sha256").update(f.content ?? Buffer.alloc(0)).digest("hex");
    out[f.name] = `sha256:${h} ${(f.mode & 0o777).toString(8)}`;
  }
  return out;
}

/** Pure: what changed between two fingerprints. `names` is every hook involved, sorted. */
export function hookChanges(before, after) {
  const b = before || {}, a = after || {};
  const added = Object.keys(a).filter((k) => !(k in b)).sort();
  const removed = Object.keys(b).filter((k) => !(k in a)).sort();
  const changed = Object.keys(a).filter((k) => k in b && a[k] !== b[k]).sort();
  return { added, changed, removed, names: [...new Set([...added, ...changed, ...removed])].sort() };
}

/** Pure: the sentence the owner reads. `restored` is how many files were put back, or null when none could be. */
export function hookChangeNote(changes, restored) {
  const names = changes.names.slice(0, 6).join(", ") + (changes.names.length > 6 ? `, +${changes.names.length - 6} more` : "");
  const back = restored === null ? "They could not be put back automatically: check `.git/hooks` before using this repository again."
    : restored === 0 ? "Nothing needed putting back."
      : `They have been put back as they were (${restored} file${restored === 1 ? "" : "s"}).`;
  return `Nothing was pushed: the run changed this repository's git hooks (${names}). ${back} A build run must not touch them, so the branch was dropped and no pull request was opened.`;
}

/** Read the hooks directory: the fingerprint, plus each file's bytes when it is small enough to rewrite. */
export function snapshotHooks(hooksDir) {
  let names = [];
  try { names = fs.readdirSync(hooksDir); } catch { return { dir: hooksDir, prints: {}, files: {}, oversized: [] }; }
  const files = {}, oversized = [], read = [];
  for (const name of names) {
    if (ignored(name)) continue;
    let st;
    try { st = fs.lstatSync(path.join(hooksDir, name)); } catch { continue; }
    if (!st.isFile()) continue;
    let content = Buffer.alloc(0);
    if (st.size > MAX_HOOK_BYTES) oversized.push(name);
    try { content = fs.readFileSync(path.join(hooksDir, name)); } catch { continue; }
    read.push({ name, content, mode: st.mode });
    if (st.size <= MAX_HOOK_BYTES) files[name] = { content, mode: st.mode };
  }
  return { dir: hooksDir, prints: fingerprint(read), files, oversized };
}

/**
 * Put the hooks back exactly as the snapshot found them: rewrite what changed, remove what appeared, recreate what
 * vanished. Returns the number of files written or removed, or null when a file in the snapshot was too big to keep.
 */
export function restoreHooks(snapshot, changes) {
  if (changes.names.some((n) => snapshot.oversized.includes(n))) return null;
  let n = 0;
  try {
    fs.mkdirSync(snapshot.dir, { recursive: true });
    for (const name of changes.added) { fs.rmSync(path.join(snapshot.dir, name), { force: true }); n++; }
    for (const name of [...changes.changed, ...changes.removed]) {
      const f = snapshot.files[name];
      if (!f) return null;
      fs.writeFileSync(path.join(snapshot.dir, name), f.content, { mode: f.mode & 0o777 });
      n++;
    }
  } catch { return null; }
  return n;
}
