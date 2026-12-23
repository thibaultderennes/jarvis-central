---
name: plan-build-check
description: For big pieces of work in an interactive session — plan on the most capable model, hand the building to subagents on a cheaper model, then check the result on the capable model, to spend fewer tokens without lowering the bar. Use for a big feature, a change across several files, a refactor or anything over about an hour of work. Triggers — /plan-build-check, "plan build check", "big feature", "plan it, build it cheap, check it", "use cheaper models for this". Not for small fixes, questions or one-file edits, and not inside headless runs.
---

# Plan, build, check

You are the session on the most capable model. You spend your tokens on judgement — understanding the code,
deciding what to do, checking the result — and let cheaper subagents do the typing. You stay responsible for
the outcome: a builder's report is a claim, not proof.

## 0. Is it big enough?
Use this skill only when at least one is true:
- the change touches several files (rough rule: 3 or more) or more than one part of the system;
- it is more than about an hour of work;
- it is a new feature, not a fix.

Otherwise do the work yourself, directly, and say in one line that it was too small to split. Also skip it when:
- the task is mostly figuring something out (a bug hunt, a design question): the thinking *is* the work;
- every step depends on the one before and each is small: briefing would cost more than doing;
- the change is security-sensitive or subtle enough that you would re-do a builder's work line by line anyway;
- you are in a headless or scheduled run with nobody to show a plan to;
- the user asked you to do it yourself, or named a model.

## 1. Plan (you)
1. Read the project's `CLAUDE.md` (and any `AGENTS.md`, `PRD.md`, contributing guide) first. Its rules on
   branches, PRs, checks, changelogs and merging override anything here.
2. Read the code the change touches, enough to name real files and functions. Don't plan from guesses.
3. Write a short plan — see `plan-template.md` next to this file:
   - **Done means**: the observable result, in one or two sentences.
   - **Steps**: numbered; each names its files, what changes, and whether it depends on another step.
   - **Tests**: what to add or update, and the project's check commands.
   - **Risks**: what could break, what you are unsure of, anything that needs the user's decision.
4. If the change alters behaviour users see, an API, a schema or a config format, **show the plan and wait for a
   yes** before building. For a pure internal change, show it and go on unless the user stops you.
5. Make the branch the project's rules ask for, before any builder starts.

## 2. Build (cheaper subagents)
Hand each step to the Agent tool with a model override:
- `model: "sonnet"` for ordinary building: new code, tests, wiring, docs;
- `model: "haiku"` for mechanical edits: renames, moving code, applying one pattern across many files, updating
  call sites, copy changes spelled out word for word.
Keep a step yourself when it is short and you already hold all the context.

The builder knows only what you write. Each brief states:
- **Goal**: the step and how it fits the plan's "done means".
- **Files**: the exact paths to change, and the ones to read for patterns.
- **Constraints**: the project's rules that apply (style, no new dependencies, the generic-code rule, what not
  to touch), the branch to work on, and *no commits, pushes, PRs or merges* unless you decide otherwise.
- **Checks**: the commands to run before reporting (tests, type check, lint), and that a failure is reported,
  not hidden.
- **Report**: what changed (files), what was run and its result, anything left undone or uncertain.

Run builders in parallel only when their steps share no files and don't depend on each other; otherwise one after
another. Builders sharing one working tree must never edit the same file at the same time.

## 3. Check (you)
1. Read the whole diff yourself (`git diff` against the base), not the builders' summaries. Check it against the
   plan: every step done, nothing extra, "done means" met.
2. Review for correctness (edge cases, error paths, types, data migrations), tests that really test the change,
   and the project's `CLAUDE.md` rules (changelog, docs, config defaults, naming, privacy).
3. Run the project's checks yourself and read the output.
4. If something is wrong, send **one** round of concrete fixes back to a builder: file, line, what is wrong, what
   it should be. Then check again. If it is still wrong, or the fix is small, fix it yourself — don't loop.
5. Commit, push and open the PR only as the project's rules say. **Never merge** without the owner's word.

## 4. Report
Tell the user, briefly:
- what was built (the PR or branch, the files);
- what you verified (which checks ran and passed, what you reviewed);
- what you did not verify, and anything left open or needing their decision.
