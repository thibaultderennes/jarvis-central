// Plan with the top model, build or draft with a cheaper one, check with the top model: one `claude -p` per job, the
// cheaper model as a subagent of the same run (agent/modelsplit.mjs, agent/claude.mjs claudeArgs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BUILDER, DRAFTER, SUBAGENT_DENY, buildModels, reviewModels, toolNames, subagentDef, planBuildCheckBrief, draftCheckBrief, splitReply, planReviewSection } from "../../agent/modelsplit.mjs";
import { claudeArgs, agentsArg, DATA_NOTE, SECRET_DENY, RUN_LATER_DENY } from "../../agent/claude.mjs";
import { NEVER } from "../../agent/settingsapply.mjs";
import { skillUse } from "../../agent/skillpacks.mjs";

const after = (args, flag) => args[args.indexOf(flag) + 1];

test("buildModels: split by default, opus plans, sonnet builds; build_model still picks the builder", () => {
  assert.deepEqual(buildModels({}), { split: true, lead: "opus", builder: "sonnet" });
  assert.deepEqual(buildModels({ build_model: null, plan_model: null }), { split: true, lead: "opus", builder: "sonnet" });
  assert.deepEqual(buildModels({ build_model: "haiku", plan_model: "fable" }), { split: true, lead: "fable", builder: "haiku" });
  assert.deepEqual(buildModels({ plan_build_check: false, build_model: null }), { split: false, model: undefined }, "off: the old behaviour, the CLI default");
  assert.deepEqual(buildModels({ plan_build_check: false, build_model: "opus" }), { split: false, model: "opus" });
  assert.equal(buildModels({ build_model: "  " }).builder, "sonnet", "a blank string is no model");
});

test("reviewModels: sonnet drafts, opus checks; off = Claude Code's default", () => {
  assert.deepEqual(reviewModels({}), { split: true, check: "opus", draft: "sonnet" });
  assert.deepEqual(reviewModels(undefined), { split: true, check: "opus", draft: "sonnet" });
  assert.deepEqual(reviewModels({ draft_model: "haiku", check_model: "fable" }), { split: true, check: "fable", draft: "haiku" });
  assert.deepEqual(reviewModels({ draft_check: false, draft_model: "haiku" }), { split: false, model: undefined });
});

test("toolNames: rule content dropped, duplicates merged, never the Agent tool", () => {
  assert.deepEqual(toolNames(["Read", "Bash(git add:*)", "Bash(npm test:*)", "Edit", "Agent", "Task(x)", "Skill"]), ["Read", "Bash", "Edit", "Skill"]);
  assert.deepEqual(toolNames([]), []);
});

test("subagentDef: tools no wider than the main run, dontAsk, no nesting, the data note", () => {
  const d = subagentDef({ description: "d", prompt: "p", model: "sonnet", allowedTools: ["Read", "Grep", "Bash(git log:*)"], maxTurns: 40, note: DATA_NOTE });
  assert.deepEqual(d.tools, ["Read", "Grep", "Bash"]);
  assert.equal(d.permissionMode, "dontAsk");
  assert.deepEqual(d.disallowedTools, ["Agent"]);
  assert.equal(d.model, "sonnet");
  assert.equal(d.maxTurns, 40);
  assert.ok(d.prompt.endsWith(DATA_NOTE));
  // A run limited with --tools: the subagent gets only those, even if the allow-list names more.
  assert.deepEqual(subagentDef({ prompt: "p", allowedTools: ["Read", "Skill", "WebFetch"], tools: "Read,Skill" }).tools, ["Read", "Skill"]);
  assert.deepEqual(subagentDef({ prompt: "p", allowedTools: ["Read"], tools: "" }).tools, []);
});

test("claudeArgs: one run carries the subagent; its deny rules are added; without agents nothing changes", () => {
  const base = { prompt: "go", allowedTools: ["Read", "Edit", "Bash(git commit:*)"], disallowedTools: ["Bash(git push:*)"], model: "opus" };
  const plain = claudeArgs(base);
  assert.ok(!plain.includes("--agents"));
  for (const d of SUBAGENT_DENY) assert.ok(!plain.includes(d));
  const args = claudeArgs({ ...base, agents: { [BUILDER]: { description: "b", prompt: "build", model: "sonnet", maxTurns: 60 } } });
  assert.equal(args.filter((a) => a === "-p").length, 1);
  assert.equal(after(args, "--model"), "opus", "the main session is on the top model");
  const agents = JSON.parse(after(args, "--agents"));
  assert.deepEqual(Object.keys(agents), [BUILDER]);
  assert.equal(agents[BUILDER].model, "sonnet");
  assert.deepEqual(agents[BUILDER].tools, ["Read", "Edit", "Bash"]);
  assert.equal(agents[BUILDER].permissionMode, "dontAsk");
  // The deny-lists every run carries are still there, plus the two subagent rules.
  const deny = args.slice(args.indexOf("--disallowedTools") + 1, args.indexOf("--append-system-prompt"));
  for (const d of ["Bash(git push:*)", ...SECRET_DENY, ...RUN_LATER_DENY, ...SUBAGENT_DENY]) assert.ok(deny.includes(d), d);
  assert.equal(after(args, "--permission-mode"), "dontAsk");
  assert.equal(agentsArg({ agents: {} }), null);
  assert.equal(agentsArg({}), null);
});

test("the briefs name the subagent, the task file, no model parameter, one send-back", () => {
  const b = planBuildCheckBrief({ builder: "sonnet", base: "main", taskFile: "/c/builds/x/task.md" });
  assert.match(b, new RegExp(`subagent_type "${BUILDER}", no model parameter`));
  assert.match(b, /\/c\/builds\/x\/task\.md/);
  assert.match(b, /git diff origin\/main\.\.\.HEAD/);
  assert.match(b, /\*\*once\*\*/);
  assert.match(b, /^## Plan$/m);
  assert.match(b, /^## Review$/m);
  const d = draftCheckBrief({ drafter: "sonnet", taskFile: "/b/acme-ceo.task.md", owner: "Alex" });
  assert.match(d, new RegExp(`subagent_type "${DRAFTER}", no model parameter`));
  assert.match(d, /\/b\/acme-ceo\.task\.md/);
  assert.match(d, /Top 3/);
  assert.match(d, /advice Alex rejected/);
});

test("splitReply: summary, plan and review, in either order; none → the whole text", () => {
  const r = splitReply("Built `A1`.\n- commit abc\n\n## Plan\n- change x\n- test y\n\n## Review\nChecked the diff; sent back one bug, fixed.\n");
  assert.equal(r.summary, "Built `A1`.\n- commit abc");
  assert.equal(r.plan, "- change x\n- test y");
  assert.equal(r.review, "Checked the diff; sent back one bug, fixed.");
  const rev = splitReply("Done.\n## Review\nok\n## Plan\nsteps");
  assert.equal(rev.plan, "steps");
  assert.equal(rev.review, "ok");
  assert.deepEqual(splitReply("Just a reply."), { summary: "Just a reply.", plan: null, review: null });
  assert.equal(splitReply("x\n### Plan details\ny").plan, null, "a ### heading is not the section");
});

test("planReviewSection: the PR body's section, empty when the run wrote neither", () => {
  const s = planReviewSection({ plan: "- a", review: "fine", lead: "opus", builder: "sonnet" });
  assert.match(s, /^## Plan \/ Review/);
  assert.match(s, /Planned and reviewed by opus, built by sonnet/);
  assert.match(s, /\*\*Plan\*\*\n- a/);
  assert.match(s, /\*\*Review\*\*\nfine/);
  assert.equal(planReviewSection({ plan: null, review: null, lead: "opus", builder: "sonnet" }), "");
  assert.doesNotMatch(planReviewSection({ plan: null, review: "r", lead: "opus", builder: "sonnet" }), /\*\*Plan\*\*/);
});

test("the model keys are a hand edit, like the run cap", () => {
  for (const k of ["worker.plan_build_check", "worker.plan_model", "reviews.draft_check", "reviews.draft_model", "reviews.check_model", "worker.max_runs_per_day"]) assert.ok(NEVER.includes(k), k);
});

test("skillUse: a skill the subagent opened counts for the run", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "split-")), prev = process.env.HOME;
  const pack = { skills: { "stop-slop": "/p/skills/stop-slop/SKILL.md", "north-star-metric": "/p/skills/north-star-metric/SKILL.md" } };
  const line = (name, input) => JSON.stringify({ message: { role: "assistant", content: [{ type: "tool_use", name, input }] } });
  const dir = path.join(home, ".claude", "projects", "-w");
  fs.mkdirSync(path.join(dir, "s2", "subagents"), { recursive: true });
  fs.writeFileSync(path.join(dir, "s2.jsonl"), line("Agent", { subagent_type: DRAFTER, prompt: "Your task is in x" }));
  fs.writeFileSync(path.join(dir, "s2", "subagents", "agent-1.jsonl"), line("Skill", { skill: "jarvis-reviews:stop-slop" }));
  process.env.HOME = home;
  try { assert.deepEqual(skillUse("s2", pack), { used: ["stop-slop"], missing: ["north-star-metric"], found: true }); }
  finally { process.env.HOME = prev; }
});
