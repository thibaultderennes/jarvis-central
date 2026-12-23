# Changelog

All notable changes to Jarvis Central. Versions follow semver; see `CLAUDE.md` for what counts as what.

## Unreleased
- **New Claude Code skill: `plan-build-check`, for big work in your own sessions.** For a big feature or a change across several files, the session on the most capable model reads the code and writes a short plan (files, steps, tests, risks, what "done" means) and shows it before anything that changes behaviour; hands self-contained steps to subagents on a cheaper model (Sonnet, or Haiku for mechanical edits), each with a brief naming its goal, files, constraints and checks, in parallel only when steps are independent; then reads the whole diff itself against the plan, runs the project's checks, sends one round of concrete fixes back, and reports what was verified and what wasn't. Small tasks are just done directly. It follows the project's own `CLAUDE.md` (branches, PRs, never merging without you). Start it with `/plan-build-check` or "plan build check". `node agent/install-skill.mjs` now installs every skill in `skills/`, not only `jarvis`.
- **Upgrade notes:** run `node agent/install-skill.mjs` again to install `plan-build-check`.
- **Fewer tokens per build and per review: the top model plans and checks, a cheaper one does the bulk, in one run.** A worker build (an item, "Build it (PR)", a website) now runs on `worker.plan_model` (default `opus`), which plans, hands the editing, tests and commits to a `jarvis-builder` subagent on `worker.build_model` (default `sonnet` when the split is on), reviews the diff, sends problems back to the builder once, and ends with a plan and a review that the worker puts in a **Plan / Review** section of the pull request. Each weekly report with tools (the advisors, the recap, coaching, the Jarvis review) runs on `reviews.check_model` (`opus`) with a `jarvis-drafter` subagent on `reviews.draft_model` (`sonnet`) that reads the bundle and drafts; the main session checks every number, date and code against the evidence and sharpens the Top 3 before posting. The synthesis has no tools and runs on the check model alone. The subagent is defined with `--agents` inside the same `claude -p`, so every job still counts **once** against `worker.max_runs_per_day`: a normal Monday stays at the same count. Its tools are the main run's allow-list reduced to names (never the Agent tool), its calls go through the run's allow-list, deny-lists and sandbox, its mode is `dontAsk`, and the main session can't override its model or send it to another worktree. A skill the subagent opened counts for the run, so no follow-up run is started for it. New config `worker.plan_build_check`, `worker.plan_model`, `reviews.draft_check`, `reviews.draft_model`, `reviews.check_model` (all hand edits: **Apply** can't change them); `false` on either switch is the old one-model behaviour.
- **Upgrade notes:** `git pull` is enough. Builds and weekly reviews switch to the split on their own; if your `worker.build_model` was `null` the builder is now `sonnet` (set it to keep another model), and if it was `opus` the build runs opus throughout (no saving). Set `worker.plan_build_check: false` or `reviews.draft_check: false` in `jarvis.config.json` for the old behaviour. Needs a Claude Code with `--agents` (any 2026 release); restart the worker to pick it up.
- **Report emails: a permission left unticked is asked for again.** Google lets you allow some of a script's permissions and refuse others; if "Connect to an external service" was left unticked, the mail script failed with "Couldn't reach Jarvis". `installReports` and `testReports` now ask Google again for any missing permission, and the error says to tick Select all. Paste the script again only if you hit this.
- **Report emails carry the whole report, denser.** The key numbers sit four to a row, each with its change since the report before (`+5 (was 2)`, green or red by which way is good), and a "Since last week" line gives the verdict then and now and what that report said. A project review's Top 3 shows, under each step, the proposal it names (what "done" means, who, how long) and lists the other proposed tasks; each advisor gets one line with their own verdict and headline before their full notes. Coaching leads with its habits (line breaks kept), the recap with its one change and the Top 3 outcomes counted across projects, the Jarvis review with its settings to decide (and which key **Apply** would set). A last line says how the report was made: advisors, run time, cost, skills used or missing, the audit file. The text is smaller and tighter, a soft-wrapped paragraph reads as one paragraph, and tables are striped and lighter, so a 40 KB security audit now arrives whole instead of past Gmail's clipping point; a report that still doesn't fit drops the background of inline code, then the advisors' full notes, then whole sections, naming the ones left out. The plain-text part has all of it. The site builds the email, so the Apps Script needs no change.
- **Security (audit H9.8): a calendar error no longer shows the raw message.** When a feed can't be read, the Meetings box, Today, Week and `GET /api/agent/calendar` now say only where it broke, in a fixed phrase ("the calendar feed answered 404", "didn't answer in time", "couldn't be reached", "couldn't be read"); the full error goes to the host's logs. Nothing to do.
- **Security (audit H6.7): the agent API checks what it stores.** `POST /api/agent/items` refuses an overlong title (300), section (80), id (120) or detail (20 000 characters) and an owner other than you, Claude or both; the single-message `PATCH /api/agent/messages` takes only the known statuses and a `meta` object, and no other field; `POST /api/agent/import` takes at most 500 projects, 10 000 items and 2 000 reviews and checks every row before it writes any. A bad request gets a 400 that names the problem instead of a junk row or a 500. The scripts already send only valid values: nothing to do.
- **Upgrade notes:** `worker.max_runs_per_day` is new with a default of 40, so an install that starts more than 40 headless Claude runs a day now waits until the next day for the rest; set it in `jarvis.config.json` (`0` = no cap as before). `git pull` is enough; nothing to re-run.
- **Security (audit H8.6): a daily cap on headless Claude runs, `worker.max_runs_per_day` (default 40).** Every `claude -p` the Mac starts — worker builds and answers, refining new items, plans, screenings, setup sessions, the weekly reviews — counts once against the local day (the one-word sign-in check doesn't), in `~/.cache/jarvis/runs-today.json`. Once the cap is reached nothing new starts until the next day: messages wait in the inbox, a build item goes back to the queue (still sent back, if it was), new items stay pending and the Monday run starts on the next day's first worker pass; none of it is marked failed. A loop, such as a build retried every pass, can no longer use up your plan. `node agent/doctor.mjs` shows today's count against the cap, and `docs/security.md` has a new *Spend limit* section (set a monthly limit on the key too if Claude runs on an API key). 40 is above the busiest day seen so far, a setup week; set your own number, or `0` for no cap. Like `worker.allow_build`, it is a hand edit only: **Apply** on a review suggestion can't change it.
- **Security (audit 2026-12-22, H8.8 HIGH): a project's folder must be inside `projects_root`.** The site holds each project's folder, and the agent token can set it, while the worker used it as the working directory of a run, the repository a build pushes to and the anchor of the merge check. A token holder could point a project at any git repository on the Mac and have Approve & merge merge a PR there. Now the worker runs, builds, opens PRs and merges only in a folder whose real path (symlinks and `..` resolved) is strictly inside `projects_root` (`agent/projectdir.mjs`); otherwise nothing runs or merges, the message says why and a build item is marked failed with the reason. The weekly advisors, the refine step and the milestone write-back skip such a folder too, and a build never falls back to the Jarvis folder for a project whose own folder is missing. `PUT /api/agent/projects` refuses a `dir` that isn't an absolute path or holds a `..` segment, and logs a changed `dir` to the action log. Nothing to re-run: projects registered by `projects.mjs sync` are already inside the root (only a `projects.overrides.<id>.dir` that climbs out with `..` would now be refused).
- **The public site (`site/`) describes the product as it is now**: Today lists checklist items, meetings with join links count against the day's focus, every new report can be emailed from your own Gmail, the Map (beta), stalled metrics flagged, the weekly audits and the tighter limits on the worker; a "Is it finished?" answer gives 1.0 as April 2027, and the privacy page covers report emails. Both pages were checked in the light and dark schemes. The audit cadence is now weekly in `CLAUDE.md`, `docs/audits/PROMPTS.md`, `docs/conventions.md`, the templates and the set-up items Jarvis suggests (it was every 3 days); nothing to re-run, reschedule your own audit routine if you want the new cadence.
- **Each new report, emailed to you in full.** Turn it on and every report that reaches the site (advisor reviews, the week recap, coaching, the Jarvis review, security audits, screenings, analyses, routine trials) arrives in your inbox within 15 minutes, so you can read it properly and react. The email is built by the site: a subject like `[At risk] Shop · Project review · headline`, a header with the project, the report type, the week and a coloured verdict, a strip of the report's own numbers (items done, slipped, overdue, commits, PRs merged, Claude sessions, active time, product numbers and last week's Top 3 outcomes for a project review; findings by severity for an audit; check results for a screening; the analysis's figures), the Top 3 for this week in its own block, then the whole report (tables, lists, links) and the advisors' notes, and buttons to open it on the site or discuss or adjust it with Claude (the review page's discussion box). A plain-text part is included, and a report too long for Gmail drops the advisors' notes and then the end of the body, with a link to the rest. Delivery is your own Google Apps Script (`google/Mail.template.gs`) sending from your Google account to yourself with `MailApp`: no other email service. Setup is one command and no Vercel step or redeploy: `cd app && node scripts/setup.mjs mail` makes a token on your Mac, registers only its SHA-256 with the site through the agent API (stored in the database, `kv mail.token_hash`; the agent token can replace it but never read it back), sends which report kinds to mail, opens a new Apps Script project in your browser and copies the filled-in script to your clipboard. You paste, run `installReports` and allow Gmail: it sends one test email straight away (a `[Test]` copy of your newest report, not marked as sent), then checks every 15 minutes; `testReports` resends the test any time, and when the site or Gmail fails the error says what to do. The token can only read reports and mark them sent (new API `GET /api/mail/reports`, `GET /api/mail/test`, `POST /api/mail/sent`, agent `PUT /api/agent/mail`; new column `reviews.mailed_at`, added on deploy); a `JARVIS_MAIL_TOKEN` / `JARVIS_MAIL_TYPES` env var on the host is still accepted. Re-running `setup.mjs mail` rotates the token. Only reports that arrive after you switch it on are sent, never the backlog, and a re-run report is sent again in its new version. New config `mail.reports`, `mail.types` (plans, project setup and other strategy documents are off by default; change them and run `setup.mjs mail-types`, no redeploy) and `mail.to` (empty = you). The mail script lives in its own Apps Script project, and the calendar script's `install` now removes only its own trigger, so neither can wipe the other's.
- **Map (beta): shipments and the replay never show a gap or a missed week.** A shipment choice you made stays, even if the count of weeks with on-time work later drops (a due date moved earlier, an item reopened or deleted); before, the choice quietly disappeared and the slot locked again. A slot now opens only once it is earned (the site checks when you pick). The heading no longer says "0 weeks": before the first week it says the first one earns a choice. The 8-week chart in the panel draws a bar only for weeks with something finished, leaves out a zero total, and stays inside its frame. Covered by `app/test/villages.test.mjs`.
- **Map (beta): pan buttons and larger targets.** Four arrow buttons on the map's lower left move it a third of the view per tap, for anyone who can't or won't drag, and on a phone, where a vertical swipe scrolls the page, they are the way to move up and down (WCAG 2.5.7). They are ordinary buttons: Tab reaches them, each has a label ("Pan up") and the arrow keys still work on the map. Every map control is now at least 24 × 24 px (WCAG 2.5.8): the minimap's diamonds, the time slider, the settings checkboxes' rows, "← All settlements", "Open …" and the panel's lists; the buttons on the map are 32 px. `map-frames.mjs --targets` lists any control that is smaller.
- **Map (beta): smoother drags, pinches and glides.** While you drag, pinch or the camera glides, the map now moves and scales the picture it last drew, and its own motion (smoke, walkers, water) holds still; the scene is drawn again once, where the gesture ends. Before, every step redrew all of the scene's 3,000-odd elements. A drag that the browser takes over for scrolling on a phone now ends cleanly where it got to. Before and after numbers are in `docs/map-plan.md`.
- **Map (beta): frame measurements.** `app/scripts/map-frames.mjs` measures the map's frames while panning and zooming as a phone (375 px, touch, CPU slowed 4×) with headless Chrome and no new dependency, on `/dev/map`, a page drawn from made-up data (`app/lib/mapFixture.ts`) that only `next dev` serves (or a local production server started with `JARVIS_DEV_FIXTURES=1`). Method and numbers are in `docs/map-plan.md` ("Frames on a phone").
- **Security: Next.js 16.4.2 → 16.4.6**, the latest 16.4 patch, which fixes the seven moderate Next.js advisories of November 2026 (cache leaks between users, image and cookie exposure), so builds no longer stop on the security notice.
- **Security (audit H9.9): `semver` 7.8.6.** `npm audit` flagged `semver` 7.8.5 (GHSA-rfgr-cjwv-66j6, a ReDoS in range parsing), pulled in by `next` → `sharp`; an npm `overrides` entry in `app/package.json` now forces `^7.8.6`, the first patched version. Nothing to do on an install.
- **Security (audit 2026-12-16, H8.5 and H3.5, both HIGH): the agent token can no longer aim "Approve & merge" at another PR or undo a logout.** `PATCH /api/agent/items` accepts a `pr_url` only of the form `https://github.com/<owner>/<repo>/pull/<n>`, Approve & merge needs one, and before `gh pr merge` the worker checks that the PR's repository is the project's own git remote; otherwise it merges nothing and marks the item failed with the reason. `PUT /api/agent/kv` now writes only the keys the Mac scripts use (`projects.rescan`, `projects.setup`, `rollover.today`) and `GET` refuses `session.*` and `auth.*`, so the session epoch behind "Log out" (every device) changes only through the signed-in site. Nothing to re-run: the worker picks it up with `git pull`.
- **Map (beta): the details sit beside the map.** On a wide screen the panel is now a column to the right of the map, the same height, so selecting a settlement or an item never needs a scroll; on a narrow screen it stays under the map. The map opens framed on your settlements instead of the empty land around them, banner text keeps one readable size at every zoom, and zoom and "Whole map" moved onto the map's corner with the minimap. The toolbar is down to "Next that needs you" and Settings (which now holds "Pause all motion" and the light). The chronicle no longer covers the map: it is the "Lately" list in the panel, under "Needs you" and the settlements. The camera lands at once when the tab is in the background.
- **Security (audit 2026-12-01, H8.3 critical): a build run can no longer leave a git hook behind.** A build run commits from a throwaway worktree, so the sandbox around its shell commands has to be able to write the repository's shared `.git` — and git hooks live there and are shared by every worktree. A run steered by something it read could write `.git/hooks/pre-push`, which the worker itself would then execute when it pushed the branch, outside the sandbox. The worker now fingerprints the shared hooks directory (`core.hooksPath` included) before the run and checks it after: if anything there was added, changed or deleted, it puts the hooks back exactly as they were, drops the branch, opens no pull request, and says so in the inbox reply and on the item. Hooks you installed yourself, such as the privacy guard, keep working untouched; nothing is disabled and no hook content is ever read into a prompt or shown. The same check covers the project-setup session's branch.
- **Security (audit H8.5): "Apply" on a review's settings suggestion can no longer switch a capability on.** A suggestion is text Claude wrote from what it read, so the keys that would give the tool something it didn't have — `worker.allow_build` (the switch `docs/security.md` tells you to use to allow discussion only), `reviews.repo_scout` (which gives a headless review the web), `project_setup.auto_on_load` / `auto_on_update` (unattended setup sessions) and `calendars.write_google` / `write_apple_feed` — now stay a hand edit in `jarvis.config.json`, in either direction, and a batch containing one of them writes nothing. Everything else in those sections still applies as before, so no existing config changes meaning and nothing needs re-running. Found by the 3-day audit (`docs/audits/2026-12-10-audit.md`).
- **Meetings count against the day's focus.** The load bars on Today and Week now take the day's meetings out of your focus time (`JARVIS_FOCUS_MINUTES`) before measuring the work against it: with 6 h of focus and 2 h of meetings, 5 h of due work is over by 1 h. Meetings are the calendar events with a time; overlapping ones are counted once and only the part inside the day counts. All-day events, events marked free and the Sunday plan's own focus blocks are left out. When meetings are what makes the work not fit, Today says so in a sentence with how much to move, and Week names the days. With no calendar connected nothing changes. `GET /api/agent/calendar` events gain a `busy` field.
- **Upcoming meetings with join links.** Home has a new box, "Upcoming meetings", and Week shows the same list above the board on the week you're in: the meetings of the next 7 days from the calendars you already connected (all-day events left out, meetings that are over dropped), each with a "Join Meet", "Join Zoom" or "Join Teams" link when the event holds one (Webex and Whereby too). The link is read from the event's URL, location or description; only an https link to one of those services becomes a link, so text in an invite can't put any other address on the page. Read-only, no new setting. `GET /api/agent/calendar` events gain a `join` field. If you already arranged Home, the box is under Customize → Add box.
- **Security hardening from the audits' LOW findings** (`docs/audits/`, checks H1.5, H4.5, H5.4, H6.7, H6.9, H9.8, H10.2, H10.4, H10.5, S1.1e). Signing in works as before; what changed is around it:
  - **Request bodies are size-limited**: 16 KB on sign-in and the calendar sync, 4 MB on the agent API. Larger ones get a 413, whether or not they declare their length.
  - **The sign-in lockout can't be raced.** Each attempt is recorded before the password is checked and the others are counted after, so requests sent in parallel no longer all pass on the same count. Still 5 failed attempts per IP per 15 minutes; an attempt refused by the lockout doesn't extend it.
  - **More is logged.** Refused sign-ins and requests to the agent or calendar API with a wrong token go to the host's logs with the caller's IP (never the token). Action-log rows keep the IP they came from (new column `activity.ip`, added on deploy; the agent API doesn't return it).
  - **Errors say less.** Agent API 503s return a fixed sentence and log the detail; a malformed `Origin` on sign-in is a 403, not a 500; the calendar sync refuses a `week_start` that isn't a date.
  - **The database client is server-only.** A client component that imports `app/lib/db.ts` (directly or through `lib/data.ts`) now fails the build. `isOpen`/`isClosed` moved to `app/lib/itemStatus.ts` for client code.
  - **Optional `DATABASE_MIGRATE_URL`**: the deploy migration uses it when set, so the site can run as a database role that can't alter tables (`docs/security.md`). Unset, nothing changes.
  - The public privacy page lists page views and clicks, and the IP kept with sign-ins and the action log.
- **Security (audit H8.1 and H8.1b): headless Claude runs are denied more credential files, Claude Code's own config and your transcripts, and can't leave code behind for a later session.** Every `claude -p` run carries two lists from `agent/claude.mjs`, whatever its own allow-list. `SECRET_PATHS` (no reading, editing or writing) now also covers `~/.git-credentials`, `~/.pypirc`, `~/.azure`, `~/.config/gcloud`, `~/.kube`, `~/.gnupg`, `~/.terraform.d`, `~/Library/Keychains`, the `cargo`, `gem` and `composer` credential files, `~/.claude.json`, the settings and credentials files under `~/.claude`, `~/.config/claude`, a repo's `.claude/settings.local.json`, the session transcripts (`~/.claude/projects/**/*.jsonl`), `~/.claude/shell-snapshots`, and `.env.development`, `.env.test`, `.env.staging` and `.envrc`. The new `RUN_LATER_PATHS` (readable, never editable or writable) covers `~/.claude/CLAUDE.md` and the `plugins`, `hooks`, `commands`, `agents` and `skills` folders under `~/.claude`: a build run holds `Edit` and `Write`, so text it read on a web page or in a README could otherwise have it write a hook that runs as you the next time you open Claude Code, with nothing about it in the pull request. The build sandbox denies reading the first list's home paths and writing both. Still readable: a project's `.env.example`, and the memory folders under `~/.claude/projects` that the advisor reviews use. Covered by `app/test/claude.test.mjs`.
- **Today shows checklist items; todos are for personal tasks.** Work used to appear twice: as a checklist item and as a todo the planner or the roll-forward made for it, each ticked and counted apart. Today now lists the checklist items themselves, across projects: due that day, in progress (yours or shared), or given a block by the week's plan. Ticking one marks the item done. Overdue items are in the Overdue panel, as before, and only there. Todos are what you type in the quick add.
  - The Sunday planner schedules items into calendar blocks and creates no todos. The blocks show on Today's agenda, on each Week day in front of their item, and on Home.
  - The roll-forward only moves personal todos. It no longer makes a todo for an overdue item, and no longer flags an item "check: re-scope" (it carried a todo for the item before; now the item simply stays in Overdue).
  - "+ Today" and a drag onto a Week day set the item's due date to that day instead of making a todo. Nothing on Today or Week sets an item in progress, so they can never start a Claude build. Start stays on the project page.
  - One count everywhere: "N of M done" on Today, the sidebar's Today badge, Home's today line and week box, and each Week day's count and load include the items shown, once each. The heatmap no longer counts a linked todo on top of its item.
  - The Monday recap reports the share of checklist items due that week that got done (the PRD's north-star number, reworded), with personal todos apart. The planner's "planned X, done Y" per project counts the items the last two plans gave blocks to. The MCP server's overdue list shows personal todos only.
  - Work todos from before this change are kept and show as their items on the same day; nothing is migrated or deleted. See `docs/today-week.md`.
- **The Map: your projects as a colony.** A new Map tab under Home, marked **Beta** while it is tried out, draws every project as a walled settlement on one isometric map you can drag, zoom and click. Each building is one part of the project and opens it: the town hall is the checklist (it grows with items done on time), the workshop is Claude's builds, the watchtower security, the vault money, the market growth, the homes customers. Open items are crates on the square: click one to mark it done, move its date or give it to Claude. Lenses recolour every settlement by one question (deadlines, activity, money, security, growth). A chronicle lists what happened in the last 7 days, wagons arrive for items you just finished, and Claude stands at the workshop while a build runs or at the gate when a pull request waits. A time slider replays the last 8 weeks, rebuilt from item dates. Weather follows the latest review, the season follows the calendar, and night falls in the evening. "Next that needs you" (or N) jumps to the next settlement with something overdue or due this week, villagers say why when you point at them, and a courier stands at the gate when a reply or decision waits in the inbox. Weeks with on-time work earn each settlement choices for good (a landmark at 1 week, a square at 3, banners at 6); nothing earned is ever taken away. You can pin up to three settlements side by side, record a project's numbers from its panel, and turn on a calm map (no fire, no storms), a chime, southern seasons or fixed light under Settings (saved in the browser). "Pause" and the system's reduced-motion setting stop all motion; the same projects are listed as cards under the map. No new tables: choices are stored in kv `map.choices`. The plan and the evidence behind it are in `docs/map-plan.md`.
- **A metrics source that repeats the same numbers is flagged.** A source whose own job had stopped kept answering with its last numbers, so every daily snapshot looked fine. `node agent/metrics.mjs status` and `node agent/doctor.mjs` now name a source whose numbers haven't changed in `metrics.unchanged_days` (default 7, `0` = off) or more, with the day they last changed. Not flagged: a source that stopped posting (already a gap), one that has never changed (too little history), one with fewer than 3 identical snapshots (read weekly), and archived, paused or skipped projects. New optional config key `metrics.unchanged_days`; nothing to do on upgrade.
- **Pull requests merged or closed on GitHub clear their "waiting" state.** The worker now checks each item that says "pull request waiting" (read-only, at most 20 a pass): a merged one becomes "merged" and a closed one loses its build state with a note. The item's own status is left alone.

- **An item can stay open after its PR merges.** Merging an approved PR always marked the item done, even when its work went on after the merge (a check over the next two report cycles, a rollout to watch), so it closed early. Set `keep_open=true` (`jarvis set <project> <id> keep_open=true`, or `keep_open` on `PATCH /api/agent/items`): the worker then records the merge, leaves the item open and says so in its inbox note. "Refresh this project checklist" doesn't tick such an item done either. The CLI shows "(stays open after merge)" on the item. New column `items.keep_open`, added on deploy; items without it behave as before.
- The weekly "record this week's product numbers" reminder is added once: if last week's is still open, no second one is stacked on top.
- **Today's "late tasks waiting" list stays current.** The morning roll-forward saves it once, so an item you closed, cancelled or paused later that day stayed listed until the next morning. Today now drops those against the live checklist and shows each item once, even when several of its todos waited (split and weekend blocks). A paused project's todos also leave Today and the Week board, not only its items. A one-time fix on deploy ticks the todos left undone by items the agent closed before 0.7.5, when the agent API didn't tick linked todos yet: they counted as missed in "planned vs done".
- **The Monday run checks before it spends anything, and catches up if it never started.** It first waits for the website (retrying for about 15 minutes after the Mac wakes, when the network or a cold database isn't ready yet), then makes one tiny Claude call. If Claude isn't signed in, it stops, posts one **Needs you** message ("run `claude` once in Terminal to sign in", at most every 12 hours) and charges nothing. The worker does the same check before it answers inbox messages, so a signed-out Mac no longer turns every message into an error. If the Monday run never got past these checks (Mac asleep or offline, site down, signed out), the next worker pass that week starts it again. A model answer with no JSON now shows its first line instead of "no JSON object in model output".
- **SETUP.md rehearsed against the current code** before a clean-machine install test. Calendar and secrets commands now run from `app/` (the folder linked to Vercel; run from the repo root they failed), and `doctor`, `install.sh`, `security-check` and the docs print that path. The install now turns off the per-project setup session until the end (otherwise the worker's first pass queues one PR-opening session per project ahead of the inbox test), deletes the example config's placeholders, uses the production alias for `site_url`, and keeps the first session to two projects to stay inside 45 minutes. Also corrected: what the `scaffold` and `checklist` dry runs show, that `apple-feed` needs `apps-script` first, the Linux cron step, and which doctor and security-check lines may stay red at each phase. The example config no longer points to a schema file that doesn't exist.
- **Pause a project** from its page (Pause project / Resume project). A paused project keeps its checklist and page, but drops out of the weekly plan, Today, the overdue queue, Needs you, the sidebar's counts (it reads "paused"), the Monday and scheduled reviews, Claude's automatic builds, metrics syncs and setup runs. Messages about it are still answered, and a merge you approve still lands. Its audits pause too: audit reports in its folder aren't synced, Screenings and "Run now" reviews are declined with a reply, and a routine review (`agent/routine.mjs start`) stops without posting. Scheduled audit routines on claude.ai can't see the switch: pause those on claude.ai. Resuming doesn't move due dates. New column `projects.paused_at`, added on deploy.

- **Analysis reports on the Stats view.** A project's own analysis job (a stats digest, a growth review, an ads report) can post its conclusions with `jarvis analysis <project> --file report.json`: a title, a headline, the full text, headline numbers, dated series (a cohort view is a series whose x is the cohort's start, e.g. retention by publish week), dated markers (a change, when it first reached people) and the tools it read from and posted to. The newest report per job shows at the top of the project's Stats view with its charts and a **Connected tools** list; every report is under Docs and reviews → **Analyses**. Reports are review rows (`type: doc`, `meta.kind: analysis`), so there is no new table; re-posting the same job and date updates the report. Format: [`docs/analysis.md`](docs/analysis.md); two sample reports in `agent/fixtures/analysis-*.json`.
- The Mac worker checks every hour by default instead of every minute (`worker.interval_seconds`, now 3600). Each check wakes the database, and checking every minute kept a free-tier Neon database awake around the clock until it ran out of compute hours. **Jarvis Check Now** (an app `agent/install.sh` puts in ~/Applications) and `jarvis check` run a check at once.
- Each check now works through every waiting message, not just three.
- Pages that refresh themselves while something runs (Inbox, threads, checklists, reviews) pause while their tab is hidden, so a forgotten tab doesn't keep the database awake.
- The site reads the interval from the worker's heartbeat: "checks every hour" in the sidebar and the Inbox, and the worker counts as offline only after two missed checks.

**Upgrade notes**
- Report emails are optional. To turn them on, once the site runs this version: from `app/` run `node scripts/setup.mjs mail` (no Vercel login or redeploy needed: it uses the agent token in `~/.config/jarvis/env`), then in the new Apps Script project it opens, paste over Code.gs, save, run `installReports`, allow Gmail, and look for the `[Test]` email. Use a new project, not the calendar one: the calendar script's old `install` deletes every trigger of its project.
- After the site deploys, run `git pull` in the repo folder your Mac jobs run from (no `agent/install.sh`, no new setting, no database change). Until you do, the old morning roll-forward keeps putting up to `planner.rollover_max_per_day` overdue items on Today's list as todos, and the Monday recap and the planner's "planned X, done Y" lines still count todos. Nothing is lost either way. Todos the old planner made for a week are removed when that week is planned again (done ones are kept); open ones from earlier weeks show as their checklist items.
- Re-run `agent/install.sh` to pick up the new interval and get Jarvis Check Now. If your `jarvis.config.json` sets `worker.interval_seconds`, that value still wins: raise it (3600 or more) on a free database plan.

## 0.7.5 — 2026-10-21
Version chosen for the 14 Oct builds plus the first audit's fixes (`docs/audits/2026-10-21-audit.md`).

- **Security (audit H8.1–H8.4): headless Claude runs are locked down.** Every run is denied reading or writing
  `~/.config/jarvis`, `~/.ssh`, `~/.config/gh`, `~/.aws` and `.env` files, and is told that what it reads is data,
  not instructions. Build runs execute every shell command in the OS sandbox: no network except localhost, writes only
  in the worktree and its git dir, no retry outside it. A headless run can no longer set an item in progress or change
  its owner (your go for a build), the agent API refuses `build_status: merge_requested` (only Approve & merge on the
  site) and refuses Apply on a settings suggestion, and the setup run can't create files that run code later
  (`.claude/`, `.github/`, `.husky/`, `.envrc`, `package.json`, …).
- **Security (audit H3.1/H3.2): sessions end when they should.** Log out signs out every device (a copied cookie stops
  working), and a new password or authenticator (`setup.mjs login`) signs every session out with no second step.
- **Security (audit H9.9):** `next` 16.4.2 (16.0.0–16.3.7 had six high advisories); `npm audit` is clean.
- **Privacy (audit SUED):** the public site and `docs/security.md` now say exactly where data goes (Anthropic,
  GitHub, Google, your metrics sources); a privacy page (`site/privacy.html`); advisor reviews and screenings on the
  site are labelled as Claude's, screenings as not legal advice; the fonts ship the full OFL text; `docs/updating.md`
  has uninstall steps.
- **Fixes on merge:** a Run again on a failed cross-project report no longer ends as an error; a Run again message
  isn't treated when its failed report is marked read (and the reverse); failed reviews stay out of Needs you; an
  idle or failed week no longer hides the previous Top 3 from the follow-through ledger; the routine trial's prompt
  drops web search and treats what it reads as data (`docs/routines.md` warns about the token in the environment).
- **Upgrade notes:** you'll be asked to sign in once (the session cookie format changed). Re-run `agent/install.sh`
  so the worker restarts with the sandboxed build runs and the settings applier. Build runs need the Claude Code
  sandbox (macOS, Linux, WSL2); a test that needs the internet will fail inside it.
- **The Monday run survives sleep and timeouts.** On a Mac, `weekly.mjs` now holds `caffeinate -is` until it exits
  (one-project runs from the worker too), so the machine no longer sleeps mid-run and times out every step after it.
  An advisor or report whose `claude` hits its time limit (including the exit-143 kill) is retried once on a shorter
  copy of its bundle. The Jarvis project's review runs first among the projects, and the Jarvis review first among the
  cross-project reports (before the recap and coaching, so it no longer quotes them in the Monday run). A step that
  still dies is posted as a red **failed** report in its place, with **Run again**: the worker re-runs that week's
  project review, or that one report from the project reviews already posted (`weekly.mjs --report jarvis|recap|coaching
  --week YYYY-MM-DD`). A failed report never replaces one that finished.
- **Jarvis as an MCP server for Claude Code** (`agent/mcp.mjs`, no dependencies). Triage in the terminal where the
  work is: `jarvis_overdue` (open items due today or earlier, unticked todos of the last 14 days), `jarvis_tick_item`,
  `jarvis_tick_todo`, `jarvis_digest` (the latest weekly recap and that week's reports, or one project's latest
  review), `jarvis_proposals` and `jarvis_push_proposal`. It uses the same agent token as the CLI.
- **Agent API ticks like the site.** `PATCH /api/agent/todos` takes `done` (a linked item follows), and an item set
  to done, cancelled or todo through `PATCH /api/agent/items` ticks or unticks its linked todos, as the checklist
  and Today page already did. The CLI's `set <project> <id> status=done` now ticks the item's todos too.
- **Upgrade notes:** to use the MCP tools, register the server once:
  `claude mcp add --scope user jarvis -- node /path/to/jarvis/agent/mcp.mjs` (then `/mcp` in Claude Code lists it).
- **Trial: a project's advisor review as a Claude Code routine** (a cloud session, no awake computer). New
  `agent/routine.mjs`: `prompt` prints the routine's instructions, `start` / `next` let the routine's own session answer
  each advisor and the synthesis and post the review, `compare` lists routine runs next to this computer's (time,
  cost, failed advisors, runs that never posted). Trial runs post a separate "Routine trial · …" report so they never
  replace that week's review. Project reviews now record `meta.runner` and `meta.duration_s`; `JARVIS_AGENT_TOKEN=proxy-injected`
  lets the CLI run behind a cloud environment's network secret. Setup and the trial plan: `docs/routines.md`.
- **Treat inbox messages in bulk.** In the inbox lanes (below), "Got it for all" on a project bundle (⇧E) or on the
  whole lane clears them in one update, with an Undo for a few seconds. Decisions (needs you, failed) and work still
  with Claude are never swept up. `PATCH /api/agent/messages` takes
  `{ids, treated}` (one update), and the CLI has `jarvis treat <id…>` / `jarvis treat --kind fyi --project P` and
  `jarvis untreat <id…>`.
- **Inbox lanes replace New / Pending / Treated.** Five lanes: Needs you, Shipped, Reports, FYI and With Claude,
  picked from each conversation's status, mode, `meta.kind` and `meta.pr_url`. Inside a lane, conversations are
  bundled by project, one line each: the reply's first bold sentence (the "due →" line for new-item notes), unread in
  bold; open a line for the whole thread and the reply box. "Got it" treats a conversation (or a whole project
  bundle), "Later" hides it until tomorrow at 8:00, "Unread" brings it back; got-it and later ones stay listed under
  each lane. Keys: `j`/`k` move, `o` open, `e` got it, `⇧E` got it for the project, `r` reply, `h` later, `u`
  unread, `1`–`5` lanes. On a phone, swipe a line right for got it, left for later.
- **A report is cleared once, not twice.** Marking a report read also marks the inbox message that delivered it as
  treated, and "Mark treated" on that message marks the report read (unread / back to pending work the same way).
  Review runs now write `meta.review_id` on their reply, like plans, screenings and setup; older messages are matched
  on `meta.review`.
- **FYI inbox replies treat themselves.** Refine and comment notes and plain discussion answers no longer pile up in
  Pending: once you opened one `inbox.auto_treat_fyi_days` days ago (default 3, `0` = off) the worker marks it
  treated (hourly, `agent/inbox.mjs`). "Needs you", errors and anything with a branch or PR are never touched, and a
  reply you move back to Pending stays there. `node agent/inbox.mjs auto-treat --dry-run` shows what it would mark.

### Upgrade notes
- Inbox auto-treat is on by default after updating the agent (`git pull`): replies you opened 3+ days ago that are
  only FYI move to Treated on the next worker pass. Set `inbox.auto_treat_fyi_days` to `0` in `jarvis.config.json`
  to keep the old behaviour. No site redeploy needed.
- **From Claude digest on Home and atop the Inbox.** What Claude finished since you last looked, one line per
  conversation (the reply's first bold sentence) grouped by project, each tagged Shipped, Report or FYI. "Got it"
  clears one project or everything (kv `inbox.digest_at`); it never reaches back more than 7 days and hides itself
  when there's nothing new.
- **Home's Needs you shows only real decisions.** Reply rows now come only from conversations where Claude stopped and
  needs you (needs-you or failed status, or a reply opening "NEEDS YOU:"), until you treat them or put them off; FYI,
  shipped and report replies go to the digest instead. The sidebar's Inbox count leaves FYI replies out.
- **One overdue queue across projects.** Every open item past its due date, from every project, in one list:
  critical first, then the oldest. Re-date, Later (next Monday), Give to Claude (Claude becomes the owner) or Done on
  one row, or tick several (or all) and do it once from the bar. It is a new Home box, **Overdue**, and a panel on
  Today that replaces the Overdue group under Later. Date moves are logged like any other, so the Monday reviews still
  see the slips. The Now rail's "N late" link opens the Today panel, and "Do next" falls back to the top of the queue.
- **Upgrade notes:** if you saved a Home layout with Customize, the Overdue box isn't on it yet: Customize → Add box →
  Overdue. A default layout gets it under Needs you.
- **Monday digest in Needs you.** Each project's newest advisor review, while unread, is a "Review" row in Needs you
  on Home (and in its count). The row opens in place to a short digest: the verdict, the Top 3 with their item codes,
  Add all to checklist, Mark as read and a link to the review, with the full text folded below. Opening it logs
  `review_open` for the Jarvis review. Marking it read (here or on the project's Docs and reviews) clears the row; a
  newer review replaces it, and reviews older than 14 days drop out. Reviews appear only here, never in the inbox's
  replies, so there is one digest of them, not two.
- **Cleaner usage data for the Jarvis review.** Automated browsers (Playwright, headless Chrome, anything with
  `navigator.webdriver`) no longer record page views or clicks, so a screenshot pass can't make pages look like dead
  ends; open any page with `?notrack` to stop a browser recording (`?notrack=0` turns it back on). Calendar feed polls
  and syncs are one "machine" line in the review's bundle instead of most of its events. `review_open` and
  `calendar_view` are now logged (they were listed as "never used" because nothing wrote them). Every disclosure has a
  name: no more "(disclosure)", and button labels keep spaces between their parts.
- **Reviews skill pack v1.** The Monday reviews (and a project's own-schedule or Run now reviews) now load pinned,
  MIT-licensed skills, one set per report, checked in the transcript like the build packs: hardikpandya/stop-slop on
  every report as the last pass; garrytan/gstack openclaw ceo-review for the CEO (pick one scope mode, name one thing
  to stop); phuryn/pm-skills north-star-metric for the PO and strategy-red-team for the synthesis ("Fails if", kill
  criterion, cheapest test). The synthesis aims for 500 words or fewer. Every review prompt now says "headless: don't
  ask, decide and note it". Each review records word counts before and after the stop-slop pass (`meta.words`);
  `node agent/reviewrun.mjs words` lists them next to older reviews.
- **Follow-through ledger in every review.** Advice used to repeat week after week with no record of what happened
  to it. Now every advisor review's Top 3 is recorded in the database (new `advice` table), and the next project
  review and the Monday recap open with **Last week's Top 3**: each entry marked done, started, ignored or rejected,
  read from the checklist (an item it names or was pushed as) and written by the agent, not the model. On a review,
  **Follow-through** lets you mark an entry done, reject it (with an optional reason) or reopen it. Rejected advice
  is never proposed again: the advisors and the synthesis get the list, and an entry that repeats one in other words
  is recorded as rejected at once. CLI: `advice <project> [--review ID] [--rejected]`, `advice <review-id> <key>
  done|rejected|open [--reason T]`. API: `GET|PATCH /api/agent/advice`. Adapted from the decision-logger skill in
  alirezarezvani/claude-skills (MIT), with the database as the log.
  Upgrade notes: deploy the site together with the agent update (the table is created on deploy). Older reviews are
  recorded the first time they're read, so the first Monday after the upgrade already opens with the previous Top 3.
- **A lighter default Home.** It now opens on what asks for action: Needs you, a new **Overdue** box (open items past
  their due date across projects, oldest first, critical first on the same day), this week's reviews, then your top 3.
  The eight stats boxes start folded to their titles under the Stats section; unfold the ones you use.
- **Upgrade notes:** a Home layout you already saved stays as it is. To get the new default, open Customize and press
  **Reset layout**; or add the Overdue box from the library.
- **Apply, Done and Dismiss on the Jarvis review's "Your settings".** Each suggestion is now a card under the review
  (Reviews → Jarvis itself). Apply hands the config keys it names (e.g. `planner.hours` → `[["13:00","17:00"]]`) to
  your Mac, which writes them into `jarvis.config.json` on the worker's next pass and reports applied or why not;
  Done is for the ones you do by hand; Dismiss says no (Undo puts either back). The Mac only writes planner, reviews,
  worker, project_setup, usage and calendars keys and a few metrics/audits timings, with the same type as before:
  anything that points at a file, folder or command stays a hand edit. Next week's Jarvis review reads what you chose
  and won't push a dismissed one again without new evidence. Older reviews get the cards too, parsed from their text.
  The review now also returns its settings as data (`meta.settings`). CLI: `settings <review-id> [<key> done|dismiss|undo]` (Apply only from the review page: the agent token can't change your config).
  API: `GET|POST|PATCH /api/agent/settings`. Database: `reviews.decisions` (additive).
  Upgrade notes: deploy the site together with the agent update (an older site has no `/api/agent/settings`; the
  worker skips it), then `agent/install.sh` so the worker restarts with `settingsapply.mjs`.

## 0.7.4.9 — 2026-10-14
- **Timeline: critical items are ink, not amber.** Amber means "now" (the today line) everywhere else, so critical due-date
  ticks, their legend swatch and tooltip lines now use ink; overdue stays red.
- **A live project with no product numbers is no longer silent.** Until now a project with no metrics source and
  nothing typed by hand just showed an empty panel, and the Monday reviews said "none recorded" week after week.
  Now `node agent/metrics.mjs status` lists every live project (a website that answers, or a state that says live)
  with no snapshot in `metrics.stale_days` and why (no source, a source that never posted, one that stopped);
  `doctor` names them; each project review is told whether a source exists, and the recap and Jarvis review bundles
  get a "Live projects with no product numbers" section the Jarvis review must turn into a setting to fix. Once a
  week the worker adds one todo, "Record this week's product numbers: …", for the projects with no source
  (`metrics.remind: false` turns it off). `metrics.expect` / `metrics.skip` adjust which projects count as live.
- **Several metrics sources per project.** `metrics.sources.<id>` may be a list (e.g. a funnel endpoint and a billing
  endpoint): the numbers are merged into one snapshot, and one failing source no longer stops the others. In `map`
  paths, a negative array index counts from the end (`weeks.-1.signups`).
- **Public site for sentientdash.com** (`site/`): a static one-page site, separate from the app (plain HTML and CSS,
  no JavaScript, no build step), with the app's tokens, fonts and mark in light and dark. It covers what Sentient Dash
  does, who it's for, how it runs on your own Mac, Vercel and Neon, a 3-step install and an FAQ; the one call to action
  is "Install from GitHub". Clean URLs, a `www` redirect and a strict CSP in `site/vercel.json`; robots, sitemap, Open
  Graph card and a 404 page. `site/README.md` lists the steps to deploy it as its own Vercel project and attach the domain.

### Upgrade notes
- Metrics: nothing required. New optional keys `metrics.stale_days`, `metrics.remind`, `metrics.expect`,
  `metrics.skip` (defaults in `agent/lib.mjs`); re-run `node agent/doctor.mjs` to see which projects have no numbers.
- The public site is a second Vercel project (Root Directory `site`): see `site/README.md`.

## 0.7.4.8 — 2026-10-14
- **Spacing scale tokens** (`--s-1` … `--s-10`, 4px base) on `:root`. Every padding, margin and gap in the app now
  sits on the scale (385 odd values rounded, e.g. 6/10/14px → 8/8/16px; hairlines of 0–2px and three documented
  layout offsets stay). `app/test/spacing.test.mjs` fails on new off-scale values. DESIGN.md names the tokens. Most
  visible: the page gutter is 24px (was 28px) and panels pad 12px 16px.

## 0.7.4.7 — 2026-10-14
- **The privacy guard no longer blocks re-pushing public commits.** Updating a branch with `main` pulled in GitHub's
  merge commit of a PR (authored with your GitHub name), and the pre-push check flagged it although it was already
  public. The push check now looks only at commits no remote has yet; everything new is checked as before.
- **A PRD in `docs/` counts, and a PRD without dates is flagged.** Projects that keep `docs/PRD.md` instead of a
  root `PRD.md` now get their milestones read (sync, plan, Timeline moves, first checklist). `sync` and `doctor` list
  every PRD with no dated milestones table, whose Timeline deadlines were silently kept as they were.
- **Screenshot pass** (Login, Home, Today, a project, Docs and reviews, Finance; desktop and phone; light and dark;
  axe contrast check). Fixed what it found:
  - A Home layout that held a box a release took out kept an empty band where it was: a saved layout now floats every
    box up into free space when it's loaded.
  - Contrast: past days on the timeline's day strip (1.5:1, now full ink-3), "Open project" on your top 3 (project
    colours as text, 3.7:1: now ink with a project-colour underline), the "on track" pill (4.3:1) and the counts in a
    project's menu in dark mode (4.5:1). Every checked page now has no contrast failure.

## 0.7.4.6 — 2026-10-07
- **Skills are checked, not assumed.** Website, Lugh and project setup runs must open their skills first; afterwards the
  worker reads the run's transcript, and a run that skipped a required skill gets one follow-up turn (same session) to
  read it and apply it. The PR and reply say "Skills used: X of N". (A 0.7.4 website run opened 1 of its 5 skills.) The
  `Skill` tool is now allowed in those runs.
- **Runs never ship tool output.** Browser-check snapshots (`.playwright-cli/`), test reports, `node_modules` and
  `.DS_Store` are left out of the leftover commit, and any the run committed itself are removed in a last commit before
  the PR opens.
- **Refresh project folders proposes every new folder**, even when `projects.include` lists only older ones; a project
  you approve stays registered (sync no longer archives it for being outside the include list).
- **Docs and reviews**: each project has one place for all its reports (advisor reviews, strategy docs, plans, project
  setup, screenings with the Website card, security audits), newest first, with a kind filter and an "Unread" filter and
  count. It replaces the Docs and Reviews views; old links still open it. **Mark as read** / Mark as unread on every
  report (a report re-posted with new content counts as unread again). Under each report, its proposed tasks: what a
  run already added links to the checklist; "new item" proposals get **Push to checklist** (section, owner, estimate),
  or **Add all to checklist** in one click, and can't be added twice. The report's header (read state, Add all, a jump
  to the tasks) stays in view while you scroll it. Advisor review syntheses now return their proposals as data. CLI: `reviews --unacked`,
  `ack` / `unack <id>` (mark as read / unread), `proposals <id>`, `push <id> <key>`, `push <id> --all`. API: `PATCH /api/agent/reviews`,
  `GET|POST /api/agent/proposals`, `GET /api/agent/reviews?unacked=1`. The project description moved to Settings.
- **Home is one page.** Overview, Timeline and Stats are no longer tabs: every box is on one grid, **your top 3 first**,
  then needs you, reviews and sprints, the timeline and the stats, with jump links under the date (old `?tab=`
  links land on their section). **↑ / ↓ on every box** swaps it with its neighbour without Customize, and a
  box dragged in Customize scrolls the page near its edges. A layout saved per tab before this starts from the new default.
### Upgrade notes
- The deploy adds `reviews.acked_at` and `reviews.pushed`; reports older than 7 days start as read.
- Run `node agent/install-skill.mjs` (or `agent/install.sh`) so the Claude Code skill lists `ack`, `unack`,
  `proposals` and `push`.

## 0.7.4.5 — 2026-10-06
- **Try a new visual now shows real alternatives.** It builds 3 clearly different directions of the home page (A safe
  but fresh, B bold, C unexpected), each with its own palette, type and layout from a different design reference, as
  previews under `/visuals/` next to the live site, which isn't touched. Only the name, logo and copy stay fixed; brand
  rules that lock colours or fonts don't bind the previews unless you tick **Keep my colours**. A **What should change?**
  box on the Website card goes straight into the brief. With the Playwright CLI installed the run screenshots the
  current home page and each direction (desktop and phone), commits them and embeds them in the PR. Reply "apply B"
  to make one the real site. (0.7.4's version restyled the existing pages and stayed too close to them.)

### Upgrade notes
- Install the Playwright CLI on the Mac (`npm i -g @playwright/cli`) so website runs can screenshot what they build.

## 0.7.4 — 2026-10-06
- **Build website / Try a new visual** (Reviews → Screenings). A Website card shows what Jarvis knows about the
  project's site and one button: **Build website** when there's none, **Try a new visual** when there is one. The Mac
  worker builds it from the project's docs on a `jarvis/website-…` branch and opens a PR (never merged, never deployed),
  with a pinned design skills pack: taste-skill (taste, redesign, image-to-code), Vercel's web design guidelines audit,
  the awesome-design-md design systems and the Playwright CLI for screenshots. The site is detected on each projects
  sync (site code, an address in `package.json` / the GitHub repo / PRD.md or README, whether it answers, a Vercel or
  Netlify link); a **Website address** you type on the card wins over the guess.
- **Start new project** on the Admin page: type a name and the Mac worker creates the folder in your projects folder,
  adds it to the dashboard and runs the new **project setup session** (`agent/setup.mjs`, message mode `setup`). Claude
  analyses the folder with pinned planning and writing skills from mattpocock/skills (MIT) and drafts the missing
  foundation: PRD (value, pain, ideal customer, non-goals), CLAUDE.md, README, .gitignore, `docs/architecture.md`
  (stack, data and auth, staging and production, error tracking), `.env.example`, brand doc, DESIGN.md. New files only,
  on a `jarvis/setup-<id>` PR when the folder is a GitHub repo. After the upgrade each existing project gets one run. Its questions for you become decide items; what it
  can't write becomes critical checklist items. It also runs on its own for a project folder loaded for the first time,
  and for one updated with a foundation gap no earlier run handled (at most weekly). `node agent/setup.mjs check` shows
  what it would do; `queue <id>` runs it by hand. `projects.mjs sync` now keeps a project name typed on the dashboard.
- **Project Settings view**: calendar planning, hours per week, top 3, the advisor review, the checklist refresh
  ("Plan this project" / "Refresh this project checklist", moved here from the page header) and the build mode. The
  "At a glance" settings drawer now links to it.
- **Review schedule per project**: run a project's advisor review every N days (default 7, the weekly run), or press
  **Run now**. Projects on another cadence are reviewed by the worker when due, over their last N days
  (`weekly.mjs --only <id> --days N`, `agent/reviewrun.mjs`).
- **Build modes per project**: **Jarvis (Goibniu)** builds quick and direct (default). **Jarvis (Lugh)** loads 8
  engineering skills from addyosmani/agent-skills (MIT, pinned) for small steps, tests first, debugging, code review,
  simplification, docs, security and frontend work; slower and uses more tokens. The PR and the inbox reply name the
  mode. Global default: `worker.build_mode`.
- **Daily roll-forward**: once a day (first worker pass after `planner.rollover_at`, work days only), undone todos from
  earlier days and overdue items you own with no todo go back to the top of today: critical first, then most overdue,
  then priority, at most `planner.rollover_max_per_day` (5) and within `max_focus_minutes_per_day`. A todo carried
  `planner.rollover_flag_after` (3) times is parked in Someday and its item flagged "check: re-scope". What doesn't fit
  shows on Today as "N late tasks are waiting" (critical and most late first), so a full day never hides overdue work.
  `node agent/rollover.mjs --dry-run` shows what today's run would do.
- **The Monday Jarvis review looks wider.** New sections *Projects this week* and *Pain points* (what keeps coming back
  in the reviews, the coaching report and the worker's failed runs), and, with `reviews.repo_scout` (on by default),
  *Repos worth adding*: up to 3 GitHub repos (agent skills, plugins, CLIs, DESIGN.md libraries) that address those pain
  points, with stars, licence, last commit and how they'd plug in. The scout searches read-only (WebSearch, WebFetch,
  `gh search repos`, `gh repo view`), skips installed skills and `reviews.repo_scout_skip`, treats what it reads as
  untrusted, and never installs anything.
- **Audit prompts**: the HACKED prompt now has concrete checks for sessions and cookie flags, reset links, user
  enumeration, lockout, uploads, webhooks, server-side prices, prompt injection, AI spend caps, body size limits, CORS,
  CSRF, HSTS, admin routes, security logging and database least privilege; every verdict cites a file and line, with a
  severity guide.
- **"Who it's waiting on" chart**: owner colours are one slate ramp (`--own-you`, `--own-both`, `--own-claude`, light
  and dark), checked with the dataviz validator, so amber means only "now"; segments run you → both → Claude.
- Skill packs (`agent/skillpacks.mjs`): third-party skills are fetched at pinned commits into the cache and loaded for
  one run with `claude --plugin-dir`; nothing is installed user-wide.
- API: `PATCH /api/agent/todos` (date, sort, time, carry count); `POST /api/agent/todos` accepts `sort`, `source`,
  `rolled_from`, `rolled_at`. New message modes `website`, `review`, `setup`.

### Upgrade notes
- Redeploy the site and `git pull` on the Mac at the same time (an older site stores the new message modes as
  discussions; the version-skew guard keeps the roll-forward and scheduled reviews off until both match). The deploy
  adds `projects.site`, `site_url`, `review_every_days` (default 7), `build_mode` (null = `worker.build_mode`) and
  `todos.rollovers`, `rolled_from`, `rolled_at`.
- New config keys, all with defaults, so an old config keeps working: `reviews.repo_scout`, `reviews.repo_scout_skip`,
  `worker.build_mode`, `planner.rollover`, `rollover_at`, `rollover_max_per_day`, `rollover_flag_after`,
  `project_setup.auto_on_load`, `auto_on_update`, `cooldown_days`, `check_minutes`, `model`. Set
  `planner.rollover` or `project_setup.auto_on_*` to `false` to opt out.
- Press "Refresh project folders" on Admin (or run `node agent/projects.mjs sync`) to detect existing websites.
- After the upgrade every existing project gets one setup run, one at a time (each opens a PR or writes only new
  files). Set `project_setup.auto_on_load: false` first if you'd rather start them by hand with
  `node agent/setup.mjs queue <project-id>`.
- Optional: `npm i -g @playwright/cli` on the Mac so website builds can screenshot what they built.

## 0.7.3 — 2026-10-05
- **One dashboard: Home, Timeline and Stats are tabs of one page** (`/?tab=overview|timeline|stats`; the old `/timeline`
  and `/stats` links redirect, filters included). The **Now rail** above every tab replaces the four tiles: the next
  thing in one sentence with its button, today as a line with your place on it, and one summary line (late, due today,
  next deadline). Every section is a box: **Customize** lets you drag a box anywhere on a 12-column grid by its title
  bar, resize it from its corner, fold it, remove it and add it back from the library (arrow keys move, Shift + arrows
  resize); boxes never overlap. The layout is saved per tab on the site (kv `dashboard.layout`), so it follows you
  across devices. New boxes: Sprints this week, Inbox, the next 7 days. The sidebar drops Timeline and Stats (they are
  tabs now); `g l` and `g s` and the ⌘K palette open those tabs. Tests cover the layout cleaning and collision rules.
- **Fix: deploys failed once a screening existed.** Every deploy runs the whole `schema.sql`, and the 0.5.0 block
  re-created the review-type check without `screening`, which the first screening row then violated. Every copy of
  the check now lists `screening`; a test fails if any copy of a check is narrower than the last one.
- **Design pass from the first VibeCoded Screening** (`DESIGN.md`, new): the rules the site follows (tokens, type
  roles, a 4px spacing scale, radii, motion, copy) and a CLAUDE.md rule to run the screening before shipping UI.
  - Muted text (`--ink-3`) darkened to 4.96:1 on the light page background (was 3.6:1).
  - Labels and panel titles in sentence case; caps stay only on pills, verdicts and table headers.
  - IBM Plex Mono replaces JetBrains Mono (numbers, times, codes).
  - New project palette `--p1`…`--p7` (blue, rust, teal, plum, olive, magenta, sky), validated for adjacent slots in
    light and dark, avoiding the amber, red and green the site reserves for "now" and status.
  - Page-title icons without the tile; designed hover and pressed states for buttons and chips.
  - Removed the create-next-app SVGs from `app/public`.
  - `docs/landing-copy.md` rewritten: the decided headline, and sections that follow the week around real screenshots.

## 0.7.2 — 2026-10-05
- **Screenings: three new reviews you run on demand** (a project's Reviews → **Screenings** → Run). Claude checks the
  project folder, read-only, against a researched check list in `screenings/`, marks every check fail / warn / pass /
  n/a / needs the live site with file evidence, writes the report there, and adds what to fix to the checklist
  (blockers critical, the owner's choices in decide), scheduled like "Plan this project".
  - **VibeCoded Screening** (`screenings/vibecoded.md`, 68 checks): the tells of a generic AI-made site: default
    gradients, fonts and UI kits, stock motion, buzzword and em-dash copy, placeholder proof, builder leftovers.
  - **Website pre-launch** (`screenings/prelaunch.md`, 90 checks, 45 core): legal pages, HTTPS and security headers,
    secrets, SEO and social cards, Core Web Vitals, accessibility, 404/500, forms and spam, email authentication,
    analytics and monitoring, domains, one clear call to action.
  - **Pre-launch rights & compliance** (`screenings/rights.md`, 68 checks across Canada/Québec, the US, the EU and the
    UK): policies, consent and cookies, data minimisation, user rights, children, marketing consent, subscriptions and
    cancellation, fake reviews and claims, accessibility, licences, AI disclosure. Not legal advice.
  New message mode `screen`, review type `screening` (the type check is widened by the migration), `agent/screen.mjs`.

## 0.7.1 — 2026-10-05
- **Checklist: today + overdue in one go.** The Due filter gets **Due today** (combines with Overdue and the date
  ranges), and Select mode gets **Select all shown**: filter Overdue + Due today, select them all, then Create sprint,
  Add to sprint or Take out.
- **Removed projects leave every view.** Items and todos of archived projects (removed on Admin, or whose folder is
  gone) no longer count in the sidebar, Home, Needs you, Today, Week, Stats (all projects), the Timeline or the agent
  API's all-projects item list, so they stop showing as overdue. The project's own page still shows them, and Restore
  brings everything back. `getItems({includeArchived: true})` keeps the old behaviour where needed.

## 0.7.0 — 2026-10-05
- **Admin: approve new projects, remove old ones.** "Refresh project folders" no longer registers new folders on its
  own: each one is listed with **Approve** / **Decline**, and a declined folder isn't proposed again. Each project has
  **Remove** (two clicks), which archives it, keeps its checklist history and keeps it out of every future scan.
  **Restore** undoes either. The ignore list is kv `projects.ignored`, and `projects.mjs sync` honours it too.
  Upgrade notes: deploy the site together with the agent update. An older site doesn't show the proposals, so a refresh
  would find new folders and nothing would let you approve them.
- **Timeline moves**: ← 4 weeks / Today / 4 weeks → shift the window (`?w=`, from half a year back to a year ahead) on the
  Timeline page and a project's Timeline view. Days are at least 22 px wide, so the chart scrolls sideways on desktop too
  (before, it squeezed to fit and never scrolled). Sunday-plan blocks load for every week in range.
- **Item dependencies**: "Blocked by" in an item's comment bar takes item codes from the same project. While a blocker
  is open, the item shows a "blocked by …" badge that links to it. Loops and unknown codes are refused, and nothing is
  enforced. New column `items.blocked_by` (additive); the API and CLI accept it (`jarvis set <p> <id> blocked_by=a,b`).
- **Sprints** (one project each, per the 5 Oct decision): on a checklist, **Select** → tick items → **Create sprint**
  (name, start, end), **Add to sprint** or **Take out**. Sprint cards above the sections show the dates, done %, and the
  open estimate against the project's weekly hours; a Sprint filter chip narrows the list. On the Timeline, sprints are
  bands, items get a lead-in bar (from their sprint's start, or from their estimate), and a project's Timeline has an
  **Unscheduled** panel: drag an undated item onto a day, or pick a date. New table `sprints` and column
  `items.sprint_id` (additive); `GET/POST/PATCH/DELETE /api/agent/sprints`; CLI `sprints <p>`, `sprint add|set|rm`.
- **Planner sizes the week from what got done** (`planner.adapt`, `agent/adapt.mjs`): the plan notes show the last
  2 weeks per project (planned vs done, items closed, Claude Code minutes) and, when most of your activity falls
  outside `planner.hours`, the hours you actually work. `"apply"` also caps a project where nothing moved at
  `planner.adapt_min_todos` (3) tasks; explicit caps win. Default `"suggest"` only adds notes; `"off"` plans as before.
- **PRD.md filled in** (audience, the market gap, 1.0 = a stranger installs it in 45 min or less on 15 Nov, the north-star
  metric, dated milestones, risks) and **`docs/landing-copy.md`**: the one-page site's copy draft, with three calls to action.
- **Sidebar**: the project badge reads "within 7d" (it counts everything due in the next 7 days).
- **Tests**: `cd app && npm test` (Node's built-in runner, no new dependency) covers the query builders behind item and
  project writes (placeholder numbering, the #8 regression, the PATCH field whitelist, blocked_by) and the agent
  API's bearer check. They moved to `app/lib/sqlbuild.ts` and `app/lib/bearer.ts`. CLAUDE.md rule 7 now runs it.

## 0.6.0 — 2026-10-03
- **Sentient Dash**: the product is renamed in the UI (sidebar, login, browser title, Home, Admin), with the Lane S mark
  as favicon, app icon, sidebar and login logo. The repo, CLI, docs and calendar names keep "Jarvis" for now.
- **Identity kit**: one quiet visual language from the mark (rounded lanes, hairlines, one amber "now" dot): a Lane icon
  set for navigation (the dot turns amber on the current page), a glyph tile and a faint header drawing on every page,
  coloured section lanes on checklists (build blue, decide amber, done green), sidebar group lanes, status stickers and
  empty-state drawings. `components/icons.tsx`, `components/brand.tsx`.
- **Sidebar**: Stats and Finance move to the You section; each project shows "N late" in red, or, when nothing is late,
  "N in 7d" in yellow for items due in the next 7 days.
- **Today redesigned** around "what do I do next, and am I on track?": one ordered list with **Next up** highlighted, a
  header with "N of M done" and a load meter against your daily focus, a slim agenda rail (calendar + timed blocks, a
  now-line; a one-line strip on narrow screens), and one closed "Later" section (overdue, what the plan couldn't fit,
  the next two weeks, Someday) with counts. Quick add reads "14:00 …" as a time; Alt+↑/↓ reorders; "+ Today" and ↓
  replace dragging between the backlog, the day and Someday.
- **Project Stats rebuilt**: **Product** (users, active users, visitors, revenue, expenses, cost per active user, each
  with the change against a week earlier and a sparkline, plus users and visitors over time) and **Delivery**
  (throughput, lead time, age of open work, overdue, scope added vs finished, a 50%/85% forecast to the next milestone
  with on/off track, the oldest open items). Day-by-day added/finished stays on Stats.
- **Product metrics**: new `metrics_snapshots` table, `GET/POST /api/agent/metrics`, `jarvis metrics <project> [--set
  k=v …]`, and `agent/metrics.mjs`, which reads each project's source (`metrics.sources.<id>`: a URL with a token from
  an env var, or a command) daily through the worker. Keys in `docs/metrics.md`. The Monday project review gets the
  last 8 weekly snapshots and the project's recurring costs.
- **New navigation (UI Proposal A)**: a left sidebar replaces the top tab bar: You (Home, Today, Week, Timeline,
  Inbox), Pinned (your top 3), every project with open/late counts, and Library (Reviews, Finance, Stats, Admin). It
  collapses to an icon rail (remembered; automatic under 1100px) and becomes a bottom bar with a Menu drawer on phones.
- **⌘K / Ctrl+K (or `/`) jump palette**: pages, projects, and checklist items by code or title words (case- and
  accent-insensitive, open first), plus quick actions; new site endpoint `GET /api/search` (owner session).
  Shortcuts: `g h` Home, `g t` Today, `g w` Week, `g i` Inbox, `g l` Timeline, `g s` Stats; `?` lists them.
- **Home replaces the Overview**: four tiles (next event, today's list, overdue across projects, next deadline), a
  **Needs you** list (your decide items, PRs waiting for Approve & merge, unread replies, oldest first; its count is on
  Home in the sidebar), and the top-3 cards with pace against the next milestone. The charts moved to a new **Stats**
  page (`/stats`).
- **Project pages open on the checklist**, with an "At a glance" column (a strip on narrower screens) in place of the
  Dashboard view, and a view bar along the top instead of the left menu. Old `?v=dashboard` and `?tab=` links still work.
- **Checklist status is a checkbox** (done ↔ to do in one click); a separate "Start ▸" ("Start build ▸" on Claude's
  items) marks an item in progress, shown as "◐ In progress" with Stop. Ticking an item done can no longer queue a build
  by passing through "doing"; unticking a linked todo on Today/Week sends the item back to "to do".
- Usage tracking records the project view and checklist filter chips (codes only); the weekly aggregate groups pages by
  view, counts back-to-back views of one page as one visit, and lists the filters used.
- **Build runs can commit again**: headless build runs were denied `git -C <dir> add/commit` (the allow list only
  matched `git add …`). The worktree's own `git -C` path is now allowed (push stays denied), the prompt asks for plain
  `git add`/`git commit`, permission denials are logged and named on a failed item, and edits a run leaves uncommitted
  are committed by the worker as the last commit on the PR.
- **Worker guards**: the merge pass only touches items that are `merge_requested` with a PR (it no longer trusts the
  API filter); the build queue filters client-side too; `POST /api/agent/heartbeat` returns the site version and the
  worker pauses its build and merge passes when the agent and site differ in major.minor; repeated identical log lines
  are written once per state change.
- **Timeline drag**: drag a milestone diamond or a due-date tick to another day (mouse, touch hold, or ←/→ with Shift for
  a week, then Enter). A ghost pin shows "Oct 9 → Oct 14 (+5 d)" and a confirm popover saves only on Confirm (Esc or
  clicking away cancels); a tick with several items lists them so you pick which move. No dates before today. Items
  change due date through the logged path (a later date still shows as a slip in the Monday review). A milestone moves
  the project deadline at once, and the Mac worker writes the new date into that row of the project's PRD.md on its next
  pass (file only, no commit; `agent/milestones.mjs`); sync and plans do it first, so they no longer revert a move.
- **Timeline** (new top-level page and a "Timeline" view in each project's left menu): last week to 8 weeks out, one
  lane per project (per section on a project page). PRD milestones are diamonds, open items are due-date ticks per day
  (red overdue, amber critical, taller when more), this and next week's Sunday-plan blocks are bars, calendar events
  have their own lane, plus a line for today. "Upcoming milestones" lists days left and the open, critical and overdue
  work due before each. Built from existing data.
- **"Added and finished" chart**: switch between days (14), weeks (12, Monday start) and months (12); filter by
  project on the home page; tap or keyboard-select a bar to list the items added and completed in that period, each
  linking to the item on its project's checklist. `GET /api/agent/stats` takes `bucket=day|week|month`, `n`,
  `project` and `items=1` (defaults unchanged); new `jarvis stats` CLI command.
- **Checklist filters combine**: several sections, owners and due ranges (OR within a group, AND across groups);
  Overdue and Next 7 days can be on together; undated items match neither. Filters live in the URL, with a visible
  "Clear filters", an item count and an empty state. The project dashboard's Overdue card opens the checklist filtered.
- **Inputs**: Enter does what the button does everywhere (in the chat-like boxes Enter sends and Shift+Enter is a new
  line, IME-safe). Text is cleared only after a successful save; a failure keeps it and says why. Each save shows a
  pending state and a brief "Added" / "Saved" / "Sent", and a newly added checklist item is highlighted.
- **Project Finances: unit economics**. A project that keeps a model file (`jarvis.economics.mjs|cjs|js`, or
  `economics.models.<id>`) gets profit by users per vendor option with decision thresholds, a users × usage profit
  grid, margin per subscriber per plan (monthly/yearly), fixed vs per-user cost lines, and controls for plan, mix,
  usage and a project-specific driver. The Mac agent evaluates the model hourly (`agent/economics.mjs`) and uploads it
  (`GET/PUT /api/agent/economics`, kv `economics.<id>`). Contract: `docs/unit-economics.md`. New config keys
  `economics.files`, `economics.models`, `economics.sync_minutes`, `economics.timeout_seconds`.
- **Usage tracking for the Monday Jarvis review**: the site records your page views and clicks (first-party, in your
  own database; only the labels the tool gives its links, buttons and tabs, never what you type) in a new
  `click_events` table via `POST /api/usage`. The Jarvis review gets a weekly aggregate (top clicks, dead-end pages,
  page-to-page sequences and backtracks, rarely used features; `GET /api/agent/usage`) and files its flow suggestions
  under "Your settings" or "Tool changes". Raw events are pruned after `usage.retention_days` (default 90). Turn it off
  with `usage.track_clicks: false` (new `setup.mjs usage` command). Page views no longer go to the `activity` log.
- **Silent refine**: adding a checklist item no longer posts a "New checklist item" note to the Inbox; Claude's refine
  stays on the item. Replies to your comments on an item still go to the Inbox. New config key
  `worker.refine_inbox_notes` (default `false`) brings the old note back.
- **Plan this project / refresh**: the PRD, PRD milestones, "How we work" and audit-prompts setup items are skipped when
  you already have an open or done item with a matching title; `planproject.mjs <id> --dry-run` lists the ones skipped.
- This repo has a `PRD.md` draft, a "How we work" section in `CLAUDE.md`, and `docs/audits/PROMPTS.md` (the 3-day audit).

**Upgrade notes**
- Redeploy: the migration also creates `metrics_snapshots`; until then project Stats shows its Product empty state.
- Optional: add `metrics.sources.<project id>` to `jarvis.config.json` (tokens in `~/.config/jarvis/env`), or record numbers with `jarvis metrics <id> --set …`.
- Redeploy: the migration adds the `click_events` table (additive; tracking is silently skipped until it exists).
- `git pull` on the Mac: the worker pauses building and merging until the agent and the site run the same release.
- Refining a new item is now silent. To keep the Inbox note, set `"worker": { "refine_inbox_notes": true }`.
- Click tracking is on by default; to turn it off set `"usage": {"track_clicks": false}`, run
  `node app/scripts/setup.mjs usage` and redeploy.
- Unit economics: add a model file to a project's folder (see `docs/unit-economics.md`); nothing to do otherwise.

## 0.5.0 — 2026-09-30
- **Project page with a left menu**: Dashboard (open / overdue / in progress / latest review / recurring costs, next up,
  in progress, deadlines, latest reports, the project settings), Checklists, Project (description + strategy documents),
  Reviews (weekly reviews and security audits), Finances, Statistics (burn-up, added/finished per day; users and
  visitors wait for an analytics source). Dashboard is the landing view; old `?tab=` links still open the right view.
- **Checklists**: done and cancelled items are hidden until "Show completed (N)"; filters are three groups combined
  (Everything / Yours / Claude's · Critical only, Show completed · Any date / Overdue / Next 7 / Next 14 days) with
  "Reset filters", remembered per project in the browser; a section with only completed items says so.
- **Cancel an item** ("Comment" → "Cancel this item", with a reason and optionally the item it duplicates): it stays
  under "Show completed" but leaves every open count, deadline, load and card. Every create path (site, API, CLI, plans)
  refuses an exact duplicate title in the same project and flags a near match; `jarvis dupes [--cancel]` lists (and
  cancels, keeping the oldest) the duplicates already there; `jarvis cancel <project> <id> [--reason] [--dup ID]`.
- **Decide: "Send to Claude"** on the answer box: the note is a draft (kept in the browser) until sent; sending saves it
  and hands it to Claude as a comment, and the box shows "Sent · Claude has not read it yet" then "Claude read it".
- **Claude builds in-progress items**: an item owned by Claude (or both) set to in progress is picked up by the Mac
  worker within a minute, built on its own branch `jarvis/item-<id>`, and comes back on the item as a PR with
  "Approve & merge" (the worker merges, squash, and marks the item done) and "Send back" (Claude continues on the same
  branch and PR with your note). Failures stay on the item with the reason and a Retry; one run at a time, sent-back
  PRs first. `jarvis builds` lists them. Upgrade notes: redeploy (new item columns); `gh` on the Mac must be allowed to
  merge in those repos.
- **Refresh this project checklist**: the plan button on a project that already has a checklist reads the folder, the
  git history and changed files since the checklist last moved and the earlier weekly reviews, then ticks items the
  folder shows are done (evidence on the item, one click to undo), flags obsolete ones (nothing removed) and adds what's
  missing. "Plan this project" stays for empty projects.
- **Daily stats** on the Overview and per project (Statistics): items added and finished per day for the last 14 days,
  finished-late in red, cancelled, and today's overdue count; days before tracking began are greyed. `GET /api/agent/stats`.
- **Inbox in three groups**: New (replies you haven't opened, work still with Claude), Pending (opened, not treated),
  Treated ("Mark treated"). The nav badge counts unopened replies. `jarvis inbox` also lists what is pending on your side.
- **Finance**: a Finance page (monthly and yearly totals per currency, breakdown per project with an Independent
  bucket, renewals in the next 30 days, add / edit / delete) and a Finances view on each project. Manual entry only.
  `jarvis costs`, `jarvis cost add|set|rm`. Upgrade notes: redeploy (new `recurring_costs` table).
- **Admin page** (top bar): Projects with "Refresh project folders" (queues a scan the Mac worker runs; new folders are
  registered, nothing is deleted; status and last scan shown) and the registered projects; Account; Subscriptions (the
  independent recurring costs); Personal info & preferences (instance values read-only with where to change them;
  "Show completed items by default"; the Finance currency).
- **Today and Week**: Today opens with a "Decide now" strip (overdue or due today and not on the list: finish, add to
  today, push to tomorrow), keeps undone above done, flags todos whose item is overdue, and shows the day's load against
  a day of focus; Week shows the overdue strip above the grid and a load bar per day, orders due items critical-first,
  and lets you move a todo to any date from its row. Design notes in `docs/today-week.md`. Upgrade notes: re-run
  `node app/scripts/setup.mjs secrets` to set `JARVIS_FOCUS_MINUTES` (default 6 h until then).
- Overview: the burn-up charts no longer overlap their labels (deadline label in its own band, value labels move away
  from the deadline line and the axis, far-off dates drop the crowded tick, long names truncate instead of wrapping).
- **Security tab**: every project page has a Security tab next to Strategy showing the project's security audit
  reports, newest first, with verdict and a one-line summary (findings by severity, first item of the fix order).
  Reports are markdown files in the project folder (`audits.dir`, default `docs/audits`, e.g.
  `2026-10-01-sued-hacked.md`, typically written by a scheduled audit that opens a PR); `agent/audits.mjs` mirrors
  them to the site as `security` reviews, one per file, and the worker runs it once an hour (`audits.sync_minutes`),
  so a merged audit PR shows up within the hour. `jarvis audits <project>` lists them from the terminal; the
  Reviews page gets a "Security audits" section. Upgrade notes: redeploy (review type `security`, a unique index on
  `meta.file`); no `agent/install.sh` re-run needed. Run `node agent/audits.mjs sync` once to pick up existing reports
  right away, or wait for the worker's first hourly pass.
- **Comment on an item**: open any checklist item ("Show more", or "Comment" on short ones) and a bar at the bottom
  sends Claude a comment or a change ("split it", "move it to Friday", "it's blocked by…"). Within a minute Claude
  reads it like a new item and adjusts only what you asked (title, steps, section, owner, priority, estimate, status,
  or a date on a day with room), or answers a question; its reply shows under the bar and in the inbox. Comments are
  answered even when `worker.refine_new_items` is off. Upgrade notes: redeploy (new `items.refine_request` column).
- **Plan this project** plans from the project's own structure: it reads CLAUDE.md, the root PRD.md, `docs/audits/`
  and the checklist; places new items only in the project's existing sections and never reuses an item id (proposals
  already on the checklist are listed, not added); dates each item before the PRD milestone it serves, defaulting to
  the milestone date when no day has room; and keeps the dashboard's deadlines in step with the PRD. A project with
  no PRD.md, no "How we work" section in CLAUDE.md or no `docs/audits/PROMPTS.md` gets decide/build items to create
  them instead of an invented roadmap. `node agent/planproject.mjs <id> --dry-run` shows what a plan would read.
- Templates: a "How we work" section in `templates/CLAUDE.md` and `templates/audits-PROMPTS.md` (the 3-day audit).
- Adding an item whose id is taken no longer risks colliding with another existing id.

## 0.4.0 — 2026-09-29
- **Plan this project**: a button on every project page. Claude reviews the folder (code, docs, git history, PRD,
  current checklist), writes a situation report (Strategy tab) and adds the missing checklist items, placed in order
  on days with room before the next deadline. Summary in the inbox.
- **Inbox replies**: every conversation has a Reply box (discuss or build); the worker reads the whole thread first.
  Upgrade notes: redeploy (new `messages.thread_id` column).

## 0.3.0 — 2026-09-29
- **Refine new items**: an item you add on a checklist is read by Claude within a minute: steps, section, owner,
  priority, estimate, and a due date before the milestone on a day that still has room (checked against every
  project's items and your calendar). Possible duplicates are flagged instead. Summary in the inbox.
  `worker.refine_new_items: false` turns it off. Upgrade notes: redeploy (new columns), then `agent/install.sh`.
- Overview: the "Swap into top 3" menu is gone from the compact cards; drag the handle, or use "Put in top 3" on
  the project's page.

## 0.2.0 — 2026-09-29
- **Top 3**: choose which three projects get full cards and nav tabs; drag a project onto a top-3 card (or use
  "Swap into top 3") to swap. Every other project gets a compact card, and every project has a full page.
- **Per-project settings** on each project page: plan into my calendar (on/off), hours per week (the planner's
  weekly cap for that project, overriding `planner.project_caps`), weekly review, strategy & audit (on/off).
- Charts colour the top 3 and group the rest as "Other projects".
- Overview: running projects show their open checklist items with a link to the project page.
- `projects.mjs sync`: the "no PRD" note no longer claims a project has no deadlines.
- Privacy guard: `agent/guard.mjs` + `agent/install-hooks.mjs` block commits/pushes containing instance details or secrets.
- `projects.overrides` can set a project's `id` and a subfolder `dir`, keyed by folder name or id.
- `projects.mjs sync` no longer wipes deadlines when a PRD has no milestones table, and keeps existing taglines/status lines.
- Pull requests from accounts other than the maintainer are closed automatically; ideas go to issues.

## 0.1.0 — 2026-09-29
First public version, extracted from a personal setup.
- Website: Overview (deadlines, burn-up per project, pace vs needed, who it's waiting on, weekly throughput,
  rhythm heatmap, work ahead, time per project), Today (calendar + daily list + backlog, drag and drop), Week,
  a tab per project (checklist, weekly reviews, strategy documents), Reviews, Inbox; discussion threads on
  every review. Login with password + TOTP.
- Mac agent: inbox worker (discuss / build-a-PR), Sunday planner (estimates + deterministic packing around your
  calendar), Monday reviews (CEO/CMO/PO advisors per project, recap, how you work with Claude, Jarvis usage),
  project scaffolding (`CLAUDE.md` + `PRD.md`), first checklists from PRDs, doctor, security check.
- Calendars: read Google (secret iCal) and Apple (iCloud public links); write the week plan to Google (Apps
  Script) and Apple (subscription feed).
