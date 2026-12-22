// Pure checks on what the agent token may write, kept free of imports so `npm test` can load them without a database.

/** A GitHub pull request URL, nothing else: `https://github.com/<owner>/<repo>/pull/<n>`. Null when it isn't one. */
export function parsePrUrl(v: unknown): { owner: string; repo: string; number: number } | null {
  const m = typeof v === "string" ? v.match(/^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})$/) : null;
  if (!m || m[2] === "." || m[2] === "..") return null;
  return { owner: m[1], repo: m[2], number: Number(m[3]) };
}

/**
 * The kv keys the agent token may write (`PUT /api/agent/kv`). Every other key changes only through the signed-in site,
 * so the session epoch (`session.epoch`, logout everywhere) can't be set back to revive a revoked cookie.
 * Writers: `projects.rescan` (agent/rescan.mjs), `projects.setup` (agent/setup.mjs), `rollover.today` (agent/rollover.mjs).
 */
export const AGENT_KV_WRITABLE: readonly string[] = ["projects.rescan", "projects.setup", "rollover.today"];
export const agentMayWriteKv = (key: unknown): boolean => typeof key === "string" && AGENT_KV_WRITABLE.includes(key);

/**
 * Keys the agent token may not even read: sign-in and session state, and the report-mail token's hash
 * (`mail.token_hash`, written only through `PUT /api/agent/mail`, so the agent token can replace it but never read it back).
 */
export const agentMayReadKv = (key: unknown): boolean => typeof key === "string" && !/^(session|auth)\./i.test(key) && !/^mail\.token/i.test(key);

/**
 * A project folder the agent token may set (`PUT /api/agent/projects`, audit H 8.8): null or "" (no folder), or an
 * absolute path of at most 1000 characters with no `..` segment and no NUL. The Mac does the real check: the worker
 * runs in a folder only when its real path is inside `projects_root` (agent/projectdir.mjs); this only keeps an
 * obviously wrong value out of the database.
 */
export function agentProjectDirOk(v: unknown): boolean {
  if (v === null || v === undefined || v === "") return true;
  if (typeof v !== "string" || v.length > 1000 || v.includes("\0")) return false;
  if (!v.startsWith("/")) return false;
  return !v.split("/").includes("..");
}
