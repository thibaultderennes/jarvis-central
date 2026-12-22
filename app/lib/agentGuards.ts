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
