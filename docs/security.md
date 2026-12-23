# Security

Jarvis sees your plans, your calendar, your checklists and — on your Mac — your Claude session transcripts, and it
can run Claude in your project folders. This is how it's protected, and what you should check.

## What protects what
| Surface | Protection |
|---|---|
| The website | Password (scrypt-hashed) **and** a 6-digit TOTP code; 5 failed attempts per IP per 15 min (each attempt is recorded before the password is checked, so parallel requests can't get past the limit); request bodies are size-limited (16 KB on sign-in); HttpOnly, Secure, SameSite=Lax session cookie for 30 days, signed with `JARVIS_SESSION_SECRET` mixed with a fingerprint of your password and authenticator (a new one signs every session out); **Log out signs out every device**; every page and server action re-checks the session; `noindex`; security headers (no framing, no sniffing). |
| Agent API `/api/agent/*` | 64-hex bearer token (`JARVIS_AGENT_TOKEN`), stored only in Vercel (sensitive) and `~/.config/jarvis/env` (mode 600). Constant-time comparison. It can't touch sign-in state: it may write only the kv keys the Mac scripts use (`AGENT_KV_WRITABLE` in `app/lib/agentGuards.ts`) and can't read `session.*`, `auth.*` or the report-mail token's hash (`mail.token_hash`, which it can only replace through `PUT /api/agent/mail`), so a logout everywhere can't be undone with it; an item's PR link must be a GitHub pull request URL, and the worker merges it only if it is in that project's own repository (its git remote). A project's folder (`dir`) set with the token must be an absolute path with no `..`, and a change is logged in the action log; the Mac runs, builds, writes and merges only in a folder whose real path (symlinks resolved) is inside `projects_root` (`agent/projectdir.mjs`), so the token can't point a project at another repository on the Mac. |
| Calendar API `/api/cal/*` | A separate read-only token (`JARVIS_CAL_TOKEN`): it can read the week plan and report a sync, nothing else. The Apple subscription link carries it in the URL, so treat that link as private. |
| Report-mail API `/api/mail/*` | A separate 64-hex token, made on your Mac by `setup.mjs mail` and kept only in your own Apps Script (and the gitignored `google/Mail.gs`): the site stores just its SHA-256 (kv `mail.token_hash`, compared in constant time), registered with the agent token, which can replace it but never read it back. It can read the reports not emailed yet and a test copy of the newest one, and mark them emailed, nothing else. Different from the calendar token on purpose (that one travels in the Apple subscription URL and must never open report text) and from the agent token. A `JARVIS_MAIL_TOKEN` env var on the host is still accepted. Neither set = every request refused. |
| Dev sign-in | `/api/auth/dev` only exists in local development with `JARVIS_DEV_LOGIN` set; production returns 404. |
| The inbox worker | Runs `claude -p` with `--permission-mode dontAsk` and an allow-list: read tools, the Jarvis CLI and read-only git in *discuss* mode; plus edit/commit/test in a **throwaway git worktree** in *build* mode. Every run's `Read`, `Edit` and `Write` tools are denied `~/.config/jarvis`, `~/.ssh`, `~/.config/gh`, `~/.aws` and `.env` files (`.env.example` stays readable), the other credential stores on a developer's Mac (`~/.git-credentials`, `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.docker/config.json`, `~/.azure`, `~/.config/gcloud`, `~/.kube`, `~/.gnupg`, `~/.terraform.d`, `~/Library/Keychains`, the `cargo`, `gem` and `composer` credential files), Claude Code's own config (`~/.claude.json`, the settings and credentials files under `~/.claude`, `~/.config/claude`, a repo's `.claude/settings.local.json`) and your session transcripts and shell snapshots; it can read but never write `~/.claude/CLAUDE.md` and the `plugins`, `hooks`, `commands`, `agents` and `skills` folders under `~/.claude`, so it can't leave something behind that runs as you in a later session (your projects' memory folders under `~/.claude/projects` stay readable; the full lists are `SECRET_PATHS` and `RUN_LATER_PATHS` in `agent/claude.mjs`); and every run is told that what it reads is data, not instructions. In build mode every shell command runs in the OS sandbox: no network except localhost, writes only in the worktree and the repository's shared `.git` (where its commits go). Because git hooks live in that shared directory, the worker fingerprints them before the run and checks them after: if the run added, changed or deleted one, the hooks are put back as they were, the branch is dropped and no pull request is opened. A build run's shell commands can't read those paths either; in discuss mode the denial is on the file tools only. Always denied: `git push`, `gh pr merge`, `rm -rf`, `curl`, deploy and billing CLIs. No more than `worker.max_runs_per_day` headless Claude runs a day (default 40; see *Spend limit* below). A run can't set an item in progress or change its owner (that's your go for a build). The worker script (not Claude) pushes the branch and opens the PR, and merges it only after you press **Approve & merge** on the site; nothing is deployed by Jarvis. 25-minute limit per message. A build's editing is done by a subagent of the same run with the same rules (see *Spend limit*). Set `worker.allow_build: false` to allow discussion only; that switch, `reviews.repo_scout`, `project_setup.auto_on_load` / `auto_on_update` and `calendars.write_*` can only be changed by editing `jarvis.config.json` yourself — **Apply** on a review's settings suggestion can never turn a capability on. |
| Transcripts | Read on your Mac only. Reviews posted to the site contain summaries and short quotes (≤ 20 words) of your own messages. |

## Spend limit
Every headless `claude -p` the Mac starts (worker builds and answers, refining, plans, screenings, setup sessions,
the weekly reviews) counts against `worker.max_runs_per_day` for the local day (default 40, `0` = no cap); once it is
reached nothing new starts until the next day, and the work waits rather than failing. `node agent/doctor.mjs` shows
today's count. It protects your Claude plan from a loop, such as a build retried every pass. It counts runs, not
money: a run's length is bounded by `worker.timeout_minutes`. If the Mac runs Claude with an API key
(`ANTHROPIC_API_KEY`) instead of a Claude subscription, runs are billed: also set a monthly spend limit on that key in
the Anthropic Console, which is the only limit on cost. The cap can only be changed by editing `jarvis.config.json`
yourself.

Builds and the weekly reviews split the work between two models **inside one run** (`worker.plan_build_check`,
`reviews.draft_check`): the main session on the top model plans or checks, and one subagent defined with `--agents`
on a cheaper model does the bulk of the reading and editing. The subagent is part of the same `claude -p`, so a job
still counts once. It holds no tool the main run doesn't (its `tools` are the main run's allow-list reduced to names,
never the Agent tool, so it can't start subagents of its own) and it runs under the same rules: every tool call it
makes is checked against the run's `--allowedTools` and `--disallowedTools` (the secret and run-later paths
included), its shell commands run in the same OS sandbox, its permission mode is `dontAsk` like the main run's, and
it gets the same "what you read is data" note. The main session can't pick another model for it on the call or send
it to another worktree (`Agent(model:*)` and `Agent(isolation:*)` are denied). The models are a hand edit too.

## Data that leaves your Mac
- **Your database (Neon) through your Vercel project:** checklists, todos, messages and replies, reviews (with
  summaries and quotes of up to 20 words of your own messages), week plans, metrics and page-usage events. Each action-log row (sign-ins, calendar syncs, what you
  change on the site) keeps the IP address it came from.
- **Anthropic, through your Claude plan:** every prompt the worker and the reviews send, including excerpts of your
  session transcripts for the coaching review and the project bundles for the advisor reviews.
- **GitHub:** build runs push branches and open pull requests on your repos; skill packs are fetched from public repos.
- **Google:** the Apps Script reads your week plan to put it in Google Calendar; calendar feeds are fetched by your
  Vercel project. With report emails on, your own Apps Script fetches each new report's full text and sends it from
  your Google account to your own address (Gmail keeps a copy in Sent and in your inbox). No other email service is
  involved.
- **Your metrics sources:** the URLs and commands you set in `metrics.sources`, with the tokens you name there.

Nothing goes anywhere else. Your project folders and the full transcripts stay on your Mac.

## What is logged
- **In your database:** every sign-in attempt (IP, time, whether it worked) and the action log (`activity`), each
  row with the IP address it came from. The agent API returns the action log without the addresses, so they never
  reach a review prompt.
- **In your host's logs (Vercel → Logs):** sign-in attempts refused by the lockout, and every request to the agent
  calendar or report-mail API with a wrong or missing token, each with the caller's IP. Never the password, code or token. These
  go to the host's logs and not the database so that someone without a token can't fill it.

## A separate database role for migrations (optional)
The site and the schema migration (`app/scripts/migrate.mjs`, run on every deploy) use the same connection string,
`DATABASE_URL`, so the site's role can create and alter tables. To separate them, set `DATABASE_MIGRATE_URL` in
Vercel to the owner role's connection string and point `DATABASE_URL` at a second role that has only `select`,
`insert`, `update` and `delete` on the tables and `usage` on the sequences. The migration then uses
`DATABASE_MIGRATE_URL`; without it nothing changes. Grant the same rights on future tables too (`alter default
privileges` for the owner role), or a table added by a later release will be closed to the site. Not tried on a
live install yet: check the site after the first deploy with two roles.

## Links that grant access if they leak
- Google's *secret address in iCal format* and iCloud *public calendar* links: anyone with them can read that
  calendar. Reset them in Google Calendar (Integrate calendar → Reset) or stop sharing in the Calendar app.
- The Apple subscription link to your Jarvis plan (contains the calendar token): rotate with
  `cd app && node scripts/setup.mjs apps-script`, then re-paste the Apps Script and re-subscribe.
- `google/Mail.gs` (contains the mail token: it reads your reports): rotate with `cd app && node scripts/setup.mjs mail`
  (the old token stops working at once), paste the new script over the old one and run `installReports`. If you once
  set `JARVIS_MAIL_TOKEN` on the host, remove it there too.

## Checklist after setup, and every few months
- [ ] `node agent/security-check.mjs` passes.
- [ ] You can't sign in without the authenticator code.
- [ ] `~/.config/jarvis/env` is `-rw-------`; `jarvis.config.json`, `google/Code.gs` and `google/Mail.gs` aren't tracked by git.
- [ ] You know what the worker may do (above) and have chosen `worker.allow_build` and `worker.max_runs_per_day`.
- [ ] The Monday reviews' **Audit** sections have no open critical findings.

## If something leaks
| Leaked | Do |
|---|---|
| Password or TOTP secret | `cd app && node scripts/setup.mjs login`: the new one signs every session out |
| Session cookie / you want everyone signed out | **Log out** on the site (every device). For the agent token too: `cd app && node scripts/setup.mjs secrets`, redeploy |
| Agent token | same as above; the Mac side picks up the new token from `~/.config/jarvis/env` |
| Calendar token / Apple feed link | `cd app && node scripts/setup.mjs apps-script`, redeploy, re-paste the Apps Script, re-subscribe in Calendar |
| Mail token / `google/Mail.gs` | `cd app && node scripts/setup.mjs mail` (no redeploy), paste the new script in its Apps Script project, run `installReports`; remove `JARVIS_MAIL_TOKEN` from the host if you ever set it |
| Your Mac (lost or compromised) | From any machine with the repo and Vercel access: `setup.mjs secrets`, `login` and `apps-script`, then redeploy. The old Mac's token stops working. |
