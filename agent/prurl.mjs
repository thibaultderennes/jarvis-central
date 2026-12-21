// Which pull request the worker may merge: only a GitHub PR in the item's own project repository (its git remote).
// Pure, so app/test can load it.

/** `https://github.com/<owner>/<repo>/pull/<n>` → {owner, repo, number}; anything else → null. Same shape as app/lib/agentGuards.ts. */
export function parsePrUrl(v) {
  const m = typeof v === "string" ? v.match(/^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})$/) : null;
  if (!m || m[2] === "." || m[2] === "..") return null;
  return { owner: m[1], repo: m[2], number: Number(m[3]) };
}

/** `owner/repo` of a GitHub remote (ssh, scp-style or https, with or without .git), lower case; null for any other host. */
export function githubRepoOf(remote) {
  const m = String(remote || "").trim().match(/^(?:(?:https?|ssh|git):\/\/(?:[^@/\s]+@)?github\.com(?::\d+)?\/|[^@/\s:]+@github\.com:)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/** Why the worker must not merge `prUrl` for a project whose remote is `origin`, or null when it may. */
export function prMergeRefusal(prUrl, origin) {
  const pr = parsePrUrl(prUrl);
  if (!pr) return "the PR link is not a GitHub pull request URL (https://github.com/<owner>/<repo>/pull/<n>)";
  const repo = githubRepoOf(origin);
  if (!repo) return "this project's git remote is not a GitHub repository";
  if (`${pr.owner}/${pr.repo}`.toLowerCase() !== repo) return `the PR is in ${pr.owner}/${pr.repo}, not in this project's repository ${repo}`;
  return null;
}
