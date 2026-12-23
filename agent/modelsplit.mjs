// Plan with the top model, do the bulk work with a cheaper one, check with the top model again: in ONE `claude -p`
// run, so a job still counts once against the daily cap (`worker.max_runs_per_day`, agent/runcap.mjs).
//
// The main session runs on the top model and gets one subagent, defined with `--agents`, on the cheaper model:
//   worker builds   lead (worker.plan_model) plans → `jarvis-builder` (worker.build_model, default sonnet) edits,
//                   tests and commits → the lead reviews the diff, sends problems back once, writes Plan / Review.
//   weekly reviews  checker (reviews.check_model) → `jarvis-drafter` (reviews.draft_model) reads the bundle and drafts
//                   → the checker checks every claim against the evidence and sharpens the Top 3.
// A subagent's tool calls go through the session's own permission rules (--allowedTools, --disallowedTools, the
// secret and run-later deny-lists, the Bash sandbox in --settings): its `tools` only narrows further, and is built
// here from the main run's allow-list, so it is never wider. No imports: the site's tests load this file.

export const BUILDER = "jarvis-builder";
export const DRAFTER = "jarvis-drafter";
export const DEFAULT_PLAN_MODEL = "opus";
export const DEFAULT_BUILD_MODEL = "sonnet";
export const DEFAULT_DRAFT_MODEL = "sonnet";
export const DEFAULT_CHECK_MODEL = "opus";

/**
 * Deny rules every split run carries: the lead can't pick a model for the subagent on the call (that would undo the
 * cheaper builder or the configured one), nor send it to another worktree (its commits must land on this branch).
 */
export const SUBAGENT_DENY = ["Agent(model:*)", "Agent(isolation:*)"];

const modelOr = (v, fallback) => (typeof v === "string" && v.trim() ? v.trim() : fallback);

/**
 * The models of a worker build. `split: false` (worker.plan_build_check false) is the old behaviour: one session on
 * worker.build_model (null = Claude Code's default). Split: the lead on worker.plan_model, the builder on
 * worker.build_model, which defaults to sonnet here because a null build_model used to mean "the CLI default".
 */
export function buildModels(W = {}) {
  if (W.plan_build_check === false) return { split: false, model: modelOr(W.build_model, undefined) };
  return { split: true, lead: modelOr(W.plan_model, DEFAULT_PLAN_MODEL), builder: modelOr(W.build_model, DEFAULT_BUILD_MODEL) };
}

/** The models of a weekly review run. `split: false` (reviews.draft_check false): one session on Claude Code's default. */
export function reviewModels(R = {}) {
  if (R.draft_check === false) return { split: false, model: undefined };
  return { split: true, check: modelOr(R.check_model, DEFAULT_CHECK_MODEL), draft: modelOr(R.draft_model, DEFAULT_DRAFT_MODEL) };
}

/** Tool names (no rule content) from an allow-list: `Bash(git add:*)` → `Bash`. Agent is never passed on: no nesting. */
export function toolNames(allowedTools = []) {
  const names = allowedTools.map((t) => String(t).split("(")[0].trim()).filter(Boolean);
  return [...new Set(names)].filter((n) => n !== "Agent" && n !== "Task");
}

/**
 * One `--agents` entry. `tools` is the main run's allow-list reduced to tool names (and, when the run limits its
 * built-in tools with `--tools`, to those), so the subagent can't hold a tool the main session couldn't use;
 * `permissionMode: dontAsk` as the main run, and the data note the main run gets with --append-system-prompt.
 */
export function subagentDef({ description, prompt, model, allowedTools = [], tools, maxTurns, note = "" }) {
  let names = toolNames(allowedTools);
  if (typeof tools === "string") { const only = new Set(tools.split(/[\s,]+/).filter(Boolean)); names = names.filter((n) => only.has(n)); }
  return { description, prompt: note ? `${prompt}\n\n${note}` : prompt, model, tools: names, disallowedTools: ["Agent"], permissionMode: "dontAsk", ...(maxTurns ? { maxTurns } : {}) };
}

/** The builder's system prompt. It never sees the lead's conversation: the lead hands it a task file and a plan. */
export const BUILDER_PROMPT = `You are the builder of a Jarvis worker build: Claude Code running headless, with nobody to answer questions. The lead hands you the path of a task file (the owner's request and every rule of this run) and a plan. Read the task file in full first: its rules bind you exactly as they bind the lead (work only in the current directory, which is a git worktree on its own branch; plain \`git add\` / \`git commit\`, no \`git -C\`, no \`cd\` elsewhere; no push, no PR; never touch .env files, secrets, credentials, billing or production data). Then follow the plan: make the changes, run the project's tests, typecheck or lint if they exist, and commit with clear messages. If the plan is wrong about the code, do what the task needs and say where you departed from it. If the lead sends back problems, fix them and commit again.
Your final message goes to the lead, not the owner: the commits you made, the tests you ran and their result, where you departed from the plan, and anything you could not do.`;

/** Appended to a split build's prompt: how the lead works. */
export function planBuildCheckBrief({ builder, base, taskFile }) {
  return `## How this build runs: plan, build, check (one session)
You are the lead. The bulk of the editing goes to the \`${BUILDER}\` subagent (it runs on ${builder}); you plan and you review. Don't do the builder's work yourself unless it fails.
1. **Plan.** Read only what you need (the item, the project's CLAUDE.md, the files involved) and write a concrete plan: files to change, the steps, the tests to run, what done looks like. Short: under 300 words.
2. **Build.** Start \`${BUILDER}\` with the Agent tool (subagent_type "${BUILDER}", no model parameter) and wait for its result. It doesn't see this conversation: give it the task file \`${taskFile}\` (everything above, including any skills it must use), your plan, and anything you learned that it needs.
3. **Check.** Review the change yourself: \`git log origin/${base}..HEAD\` and \`git diff origin/${base}...HEAD\`, plus \`git status\`. Look for bugs, missed requirements, rules of the project's CLAUDE.md broken, missing or failing tests, secrets, and changes unrelated to the request. If you find problems, send them back to the builder **once** (continue the same builder with SendMessage if you have it, else start \`${BUILDER}\` again with the task file, the plan and the list of problems), then check again. Never a second send-back: fix a small leftover yourself, or list it in your final message.
4. **Your final message** is as asked above, and ends with these two sections, short (they go in the pull request):
## Plan
3 to 6 bullets.
## Review
What you checked, what you sent back and whether it was fixed, and anything left for the owner.`;
}

/** The drafter's system prompt: it reads the task file the checker names and returns the draft. */
export const DRAFTER_PROMPT = `You are the drafter of a Jarvis weekly review: Claude Code running headless, with nobody to answer questions. The checker hands you the path of a task file. Read it in full and do exactly what it asks: read the bundle and the sources it names, and write the report. Return only the JSON object the task asks for, nothing before or after. Never invent numbers, dates or checklist codes: everything you state must come from the bundle or a source you cite.`;

/** Put in front of a split review's prompt: how the checker works. The task itself follows it. */
export function draftCheckBrief({ drafter, taskFile, bundle, owner = "the owner" }) {
  return `## How this run works: draft, then check (one session)
You are the checker. The \`${DRAFTER}\` subagent (it runs on ${drafter}) does the reading and writes the draft; you make it right. Don't redo its research.
1. **Draft.** Start \`${DRAFTER}\` with the Agent tool (subagent_type "${DRAFTER}", no model parameter) with this prompt, and wait for its result: "Your task is in ${taskFile}. Read it in full and do it. Return only the JSON object it asks for."
2. **Check accuracy against the evidence.** Every number, date, checklist code, commit, pull request, metric and quote in the draft must be in the bundle${bundle ? ` (\`${bundle}\`)` : ""} or in a source the draft cites: Grep or Read for each one you can't vouch for, and fix or cut what you can't find. Make sure the task's rules hold (follow-through, advice ${owner} rejected never comes back, the required sections, the length).
3. **Sharpen the Top 3.** Each entry concrete and doable this week, tied to a checklist code in backticks or marked "new item:", the most leveraged first, no two saying the same thing.
4. **Output** only the final JSON object, in the exact shape the task below asks for. If the drafter failed or returned nothing usable, write the report yourself from the bundle.

---
# The task (the drafter reads the same text from ${taskFile})

`;
}

/** Split a split build's final message into the summary and its "## Plan" / "## Review" sections (null when absent). */
export function splitReply(text) {
  const s = String(text || "");
  const at = (h) => { const m = new RegExp(`^##\\s+${h}\\s*$`, "im").exec(s); return m ? m.index : -1; };
  const p = at("Plan"), r = at("Review");
  const starts = [p, r].filter((i) => i >= 0).sort((a, b) => a - b);
  if (!starts.length) return { summary: s.trim(), plan: null, review: null };
  const section = (i) => { if (i < 0) return null; const next = starts.find((j) => j > i); return s.slice(i, next ?? s.length).replace(/^##[^\n]*\n?/, "").trim() || null; };
  return { summary: s.slice(0, starts[0]).trim(), plan: section(p), review: section(r) };
}

/** The "Plan / Review" section of a split build's pull request body, or "" when the run wrote neither. */
export function planReviewSection({ plan, review, lead, builder }) {
  if (!plan && !review) return "";
  return [`## Plan / Review`, `_Planned and reviewed by ${lead}, built by ${builder}, in one run._`, "",
    ...(plan ? ["**Plan**", plan, ""] : []), ...(review ? ["**Review**", review, ""] : [])].join("\n").trim();
}
