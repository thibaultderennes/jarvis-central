import { NextResponse, type NextRequest } from "next/server";
import { agentOk } from "@/lib/auth";
import * as D from "@/lib/data";
import { getEvents as getCalendar } from "@/lib/calendar";
import { isDate } from "@/lib/time";
import { getPlan, savePlan } from "@/lib/plan";
import { VERSION } from "@/lib/instance";
import { pruneClickEvents, usageSummary } from "@/lib/usage";
import { cleanMetrics, getMetrics, putMetrics } from "@/lib/metrics";
import { cleanAnalysis } from "@/lib/analysis";
import { today } from "@/lib/time";
import { reviewProposals, settingSuggestions } from "@/lib/docsHub";
import { cleanIds, isMessageStatus, MESSAGE_STATUSES } from "@/lib/inbox";
import { itemInputError, ITEM_STATUSES } from "@/lib/itemStatus";
import { isAdviceStatus } from "@/lib/ledger";
import { BODY_LIMIT, clientIp, readCapped } from "@/lib/request";
import { agentMayReadKv, agentMayWriteKv, agentProjectDirOk, AGENT_KV_WRITABLE, parsePrUrl } from "@/lib/agentGuards";
import { cleanMailSettings, effectiveMailKinds, MAIL_TOKEN_HASH_KEY, MAIL_TYPES_KEY } from "@/lib/reportMail";

type Ctx = { params: Promise<{ path: string[] }> };
/** Rows one `POST import` may carry (the body is also capped at BODY_LIMIT.agent). */
const IMPORT_MAX = { projects: 500, items: 10_000, reviews: 2_000 } as const;
const J = (v: unknown, status = 200) => NextResponse.json(v, { status });
const bad = (msg: string, status = 400) => J({ error: msg }, status);
/** A failure the caller can't fix: the detail goes to the host's logs, the answer is a fixed sentence. */
const unavailable = (what: string, e: unknown) => { console.error(`agent api: ${what}`, e); return J({ error: what }, 503); };

async function handle(req: NextRequest, ctx: Ctx) {
  const [res] = (await ctx.params).path;
  const m = req.method, sp = req.nextUrl.searchParams;
  if (!agentOk(req)) {
    console.warn(`agent api: rejected token, ip ${clientIp(req.headers)}, ${m} ${String(res).slice(0, 40)}`); // never the token itself
    return bad("Unauthorized", 401);
  }
  let body: unknown = {};
  if (m !== "GET" && m !== "DELETE") {
    const bytes = await readCapped(req, BODY_LIMIT.agent);
    if (!bytes) return bad("Body too large", 413);
    try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { body = null; }
  }
  if (body === null) return bad("Body must be JSON");
  const b = body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

  switch (`${m} ${res}`) {
    case "GET projects": return J(await D.getProjects(sp.get("all") === "1"));
    case "PUT projects": {
      if (!b.id) return bad("id required");
      // The worker runs in this folder: an absolute path without `..` here, inside projects_root on the Mac (H 8.8).
      if (!agentProjectDirOk(b.dir)) return bad("dir must be an absolute path with no .. segment (or null)");
      const before = b.dir !== undefined ? await D.getProject(String(b.id)) : null;
      const project = await D.upsertProject(b as D.Project);
      if (b.dir !== undefined && (before?.dir || null) !== (project.dir || null))
        await D.logActivity("project_dir", "/api/agent/projects", { project_id: project.id, from: before?.dir || null, to: project.dir || null, by: "agent" });
      return J({ project });
    }

    case "GET items": return J(await D.getItems({ project: sp.get("project") || undefined, open: sp.get("open") === "1", refine: sp.get("refine") || undefined, build: sp.get("build") || undefined }));
    case "POST items": {
      if (!b.project_id || !b.section || !b.title) return bad("project_id, section and title are required");
      if (b.due && !isDate(b.due)) return bad("due must be YYYY-MM-DD");
      const why = itemInputError(b);
      if (why) return bad(why);
      try { return J({ item: await D.addItem(b as never, "agent") }, 201); }
      catch (e) { if (e instanceof D.DuplicateError) return J({ error: e.message, duplicate: e.item }, 409); throw e; }
    }
    case "GET duplicates": {
      // Exact duplicates (same normalised title) within each project, oldest first; cancelled items excluded.
      const items = (await D.getItems({ project: sp.get("project") || undefined })).filter((i) => i.status !== "cancelled");
      const groups = new Map<string, D.Item[]>();
      for (const i of items) { const k = `${i.project_id}\u0000${D.normTitle(i.title)}`; if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(i); }
      return J([...groups.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => a.created_at.localeCompare(b.created_at))));
    }
    case "PATCH items": {
      if (!b.project_id || !b.id) return bad("project_id and id are required");
      if (b.status && !(ITEM_STATUSES as readonly string[]).includes(b.status)) return bad("status must be todo, doing, done or cancelled");
      if (b.build_status !== undefined && b.build_status !== null && !["working", "pr_open", "merged", "failed", "sent_back"].includes(b.build_status))
        return bad(b.build_status === "merge_requested" ? "merge_requested only from the owner's Approve & merge on the site" : "bad build_status", b.build_status === "merge_requested" ? 403 : 400);
      if (b.due && !isDate(b.due)) return bad("due must be YYYY-MM-DD");
      if (b.keep_open !== undefined && typeof b.keep_open !== "boolean") return bad("keep_open must be true or false");
      // The worker merges this URL on the owner's Approve & merge: only a GitHub PR URL (null or "" clears it); the worker
      // also checks the repo against the project's git remote before merging.
      if (b.pr_url !== undefined && b.pr_url !== null && b.pr_url !== "" && !parsePrUrl(b.pr_url)) return bad("pr_url must be https://github.com/<owner>/<repo>/pull/<n>");
      if (b.pr_url === "") b.pr_url = null;
      const { project_id, id, ...patch } = b;
      const it = await D.updateItem(project_id, id, patch, "agent");
      if (!it) return bad("No such item", 404);
      // Linked todos follow, as when the owner ticks or reopens it on the site ("doing" leaves them alone).
      if (b.status === "done" || b.status === "cancelled") await D.syncLinkedTodos(project_id, id, true);
      else if (b.status === "todo") await D.syncLinkedTodos(project_id, id, false);
      return J({ item: it });
    }
    case "DELETE items": {
      const p = sp.get("project"), id = sp.get("id");
      if (!p || !id) return bad("project and id are required");
      await D.deleteItem(p, id); return J({ ok: true });
    }
    case "GET sprints": return J(await D.getSprints({ project: sp.get("project") || undefined, from: sp.get("from") || undefined, to: sp.get("to") || undefined }));
    case "POST sprints": {
      if (!b.project_id || !b.name || !isDate(b.start) || !isDate(b.end) || b.end < b.start) return bad("project_id, name, start and end (YYYY-MM-DD, end ≥ start) are required");
      if (!(await D.getProject(b.project_id))) return bad("No such project", 404);
      const s = await D.addSprint({ project_id: b.project_id, name: String(b.name).slice(0, 80), start: b.start, end: b.end });
      const n = Array.isArray(b.items) ? await D.setSprintItems(b.project_id, s.id, b.items.map(String)) : 0;
      return J({ sprint: s, items: n }, 201);
    }
    case "PATCH sprints": {
      if (!b.id) return bad("id required");
      if ((b.start && !isDate(b.start)) || (b.end && !isDate(b.end))) return bad("start and end must be YYYY-MM-DD");
      const cur = await D.getSprint(b.id);
      if (!cur) return bad("No such sprint", 404);
      if ((b.end ?? cur.end) < (b.start ?? cur.start)) return bad("end must be on or after start");
      const s = await D.updateSprint(b.id, { name: b.name, start: b.start, end: b.end });
      if (Array.isArray(b.add)) await D.setSprintItems(cur.project_id, cur.id, b.add.map(String));
      if (Array.isArray(b.remove)) await D.setSprintItems(cur.project_id, null, (await D.getItems({ project: cur.project_id })).filter((i) => i.sprint_id === cur.id && b.remove.includes(i.id)).map((i) => i.id));
      return J({ sprint: s });
    }
    case "DELETE sprints": { const id = sp.get("id"); if (!id) return bad("id required"); await D.deleteSprint(id); return J({ ok: true }); }
    case "GET events": return J(await D.getEvents(sp.get("since") || new Date(Date.now() - 7 * 864e5).toISOString()));

    case "GET todos": {
      const from = sp.get("from"), to = sp.get("to");
      if (!isDate(from) || !isDate(to)) return bad("from and to (YYYY-MM-DD) are required");
      return J(await D.getTodos(from, to, sp.get("someday") === "1"));
    }
    case "POST todos": {
      if (!b.title) return bad("title required");
      if (b.date && !isDate(b.date)) return bad("date must be YYYY-MM-DD");
      if ((b.rolled_from && !isDate(b.rolled_from)) || (b.rolled_at && !isDate(b.rolled_at))) return bad("rolled_from and rolled_at must be YYYY-MM-DD");
      if (b.source !== undefined && b.source !== null && !["plan", "rollover"].includes(b.source)) return bad("source must be plan or rollover");
      if (b.sort !== undefined && !Number.isFinite(b.sort)) return bad("sort must be a number");
      return J({ todo: await D.addTodo({ ...b, date: b.date || null } as never) }, 201);
    }
    case "PATCH todos": {
      // The daily roll-forward (agent/rollover.mjs): move a todo to a day (null = Someday), reorder, untime, count carries.
      // `done` ticks or unticks it (the MCP server); a linked item follows, as on the Today page.
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(b.id || ""))) return bad("id (a todo uuid) required");
      if (b.date !== undefined && b.date !== null && !isDate(b.date)) return bad("date must be YYYY-MM-DD or null");
      if ((b.rolled_from && !isDate(b.rolled_from)) || (b.rolled_at && !isDate(b.rolled_at))) return bad("rolled_from and rolled_at must be YYYY-MM-DD");
      if (b.time !== undefined && b.time !== null && !/^\d{2}:\d{2}$/.test(b.time)) return bad("time must be HH:MM or null");
      if (b.sort !== undefined && !Number.isFinite(b.sort)) return bad("sort must be a number");
      if (b.rollovers !== undefined && !(Number.isInteger(b.rollovers) && b.rollovers >= 0)) return bad("rollovers must be a whole number, 0 or more");
      if (b.done !== undefined && typeof b.done !== "boolean") return bad("done must be true or false");
      const t = await D.patchTodo(String(b.id), { date: b.date, sort: b.sort, time: b.time, rollovers: b.rollovers, rolled_from: b.rolled_from, rolled_at: b.rolled_at, done: b.done });
      if (!t) return bad("No such todo", 404);
      // Unticking goes back to todo, never doing: doing is the go signal that queues a build on Claude's items.
      if (b.done !== undefined && t.project_id && t.item_id) await D.updateItem(t.project_id, t.item_id, { status: b.done ? "done" : "todo" }, "agent");
      return J({ todo: t });
    }

    case "GET messages": return J(await D.getMessages({ thread: sp.get("thread") || undefined, review: sp.get("review") || undefined, status: sp.get("status") || undefined, limit: +(sp.get("limit") || (sp.get("since") ? 200 : 20)), since: sp.get("since") || undefined, includeArchived: true }));
    case "POST messages": {
      // The agent can leave a note in the inbox (e.g. "I refined your new item"), already answered — or queue work for
      // the worker (status 'new', mode 'build', item_id): the build run of an in-progress item.
      if (!b.text) return bad("text required");
      if (b.status && !["new", "answered", "done", "needs_you"].includes(b.status)) return bad("bad status");
      return J({ message: await D.insertMessage({ text: String(b.text), project_id: b.project_id, status: b.status, reply: b.reply, meta: b.meta, mode: b.mode, item_id: b.item_id, thread_id: b.thread_id }) }, 201);
    }
    case "PATCH messages": {
      // Bulk: { ids: [...], treated: true|false } treats several at once (agent CLI `jarvis treat`).
      if (b.ids !== undefined) {
        const ids = cleanIds(b.ids);
        if (!ids.length) return bad("ids must be a list of message uuids");
        if (typeof b.treated !== "boolean") return bad("treated (true or false) required with ids");
        return J({ treated: b.treated, ids: await D.setTreated(ids, b.treated) });
      }
      if (!b.id) return bad("id required");
      if (b.status !== undefined && b.status !== null && !isMessageStatus(b.status)) return bad(`status must be one of ${MESSAGE_STATUSES.join(", ")}`);
      if (b.reply !== undefined && b.reply !== null && typeof b.reply !== "string") return bad("reply must be text");
      if (b.meta !== undefined && b.meta !== null && (typeof b.meta !== "object" || Array.isArray(b.meta))) return bad("meta must be an object");
      const msg = await D.patchMessage(b.id, { status: b.status, reply: b.reply, meta: b.meta, archived: typeof b.archived === "boolean" ? b.archived : undefined,
        opened: b.opened === true, treated: b.treated === null || typeof b.treated === "boolean" ? b.treated : undefined });
      return msg ? J({ message: msg }) : bad("No such message", 404);
    }
    case "GET stats": {
      const bucket = sp.get("bucket") || "day";
      if (!(bucket in D.STAT_BUCKETS)) return bad("bucket must be day, week or month");
      return J(await D.dailyStats(+(sp.get("n") || sp.get("days") || 0) || undefined, sp.get("project") || undefined, { bucket: bucket as D.StatBucket, items: sp.get("items") === "1" }));
    }

    case "GET costs": return J(await D.getCosts({ project: sp.has("project") ? sp.get("project") || null : undefined, all: sp.get("all") === "1" }));
    case "POST costs": {
      if (!b.name || b.amount === undefined) return bad("name and amount are required");
      if (b.next_renewal && !isDate(b.next_renewal)) return bad("next_renewal must be YYYY-MM-DD");
      return J({ cost: await D.addCost(b as never) }, 201);
    }
    case "PATCH costs": {
      if (!b.id) return bad("id required");
      if (b.next_renewal && !isDate(b.next_renewal)) return bad("next_renewal must be YYYY-MM-DD");
      const c = await D.updateCost(b.id, b);
      return c ? J({ cost: c }) : bad("No such cost", 404);
    }
    case "DELETE costs": { const id = sp.get("id"); if (!id) return bad("id required"); await D.deleteCost(id); return J({ ok: true }); }

    case "GET economics": {
      const p = sp.get("project"); if (!p) return bad("project required");
      const e = await D.getEconomics(p);
      if (!e) return bad("No model synced for that project", 404);
      return J(sp.get("full") === "1" ? e : { ...e, data: undefined });
    }
    case "PUT economics": {
      // Written by agent/economics.mjs: the evaluated unit-economics model of one project (or why it failed).
      if (!b.project_id || typeof b.file !== "string") return bad("project_id and file are required");
      if (!(await D.getProject(b.project_id))) return bad("No such project", 404);
      if (b.error) return J({ economics: { ...(await D.putEconomics(b.project_id, { file: b.file, error: String(b.error) })), data: undefined } });
      const d = b.data;
      if (!d || d.v !== 1 || !Array.isArray(d.options) || !Array.isArray(d.users) || !Array.isArray(d.usage) || !Array.isArray(d.lines) || typeof d.grid !== "object" || !d.grid) return bad("data must be a version 1 model result");
      if (JSON.stringify(d).length > D.ECONOMICS_MAX_BYTES) return bad("data is too large; use a smaller grid", 413);
      return J({ economics: { ...(await D.putEconomics(b.project_id, { file: b.file, sha: typeof b.sha === "string" ? b.sha : undefined, data: d })), data: undefined } });
    }

    case "GET metrics": {
      const since = sp.get("since");
      if (since && !isDate(since)) return bad("since must be YYYY-MM-DD");
      return J(await getMetrics({ project: sp.get("project") || undefined, since: since || undefined, limit: +(sp.get("limit") || 0) || undefined }));
    }
    case "POST metrics": {
      // One snapshot of a project's product numbers; keys are merged into that day's row (null removes a key).
      if (!b.project_id) return bad("project_id required");
      const date = b.date || today();
      if (!isDate(date) || date > today()) return bad("date must be YYYY-MM-DD, today or earlier");
      const m = cleanMetrics(b.metrics);
      if (!m) return bad("metrics must be an object of numbers, keys like active_users (a-z, 0-9, _)");
      if (!(await D.getProject(b.project_id))) return bad("No such project", 404);
      try { return J({ snapshot: await putMetrics(b.project_id, date, m, typeof b.source === "string" && b.source ? b.source : "manual") }, 201); }
      catch (e) { return unavailable("metrics unavailable (has the deploy migrated?)", e); }
    }

    case "GET reviews": if (sp.get("id")) { const r = await D.getReview(sp.get("id")!); return r ? J([r]) : J([]); }
      return J(await D.getReviews({ type: sp.get("type") || undefined, project: sp.get("project") || undefined, limit: +(sp.get("limit") || 20), week: sp.get("week") || undefined, unacked: sp.get("unacked") === "1" }));
    case "PATCH reviews": {
      // Mark a report as read (Docs and reviews on the project page), or as unread again.
      if (!b.id || typeof b.acked !== "boolean") return bad("id and acked (true or false) are required");
      const r = await D.setReviewAck(String(b.id), b.acked);
      return r ? J({ review: r }) : bad("No such review", 404);
    }
    case "GET proposals": {
      // The tasks one review proposes, with their state against the checklist (lib/docsHub.ts).
      const r = await D.getReview(sp.get("review") || "");
      if (!r) return bad("review (an id) required", 404);
      const items = r.project_id ? await D.getItems({ project: r.project_id }) : [];
      return J(reviewProposals(r, items));
    }
    case "POST proposals": {
      // {review_id, all: true}: every proposal not on the checklist yet, each with its own defaults.
      if (b.review_id && b.all === true) {
        try { const r = await D.pushAllProposals(String(b.review_id), "agent"); return J({ items: r.added, already: r.already, failed: r.failed }, 201); }
        catch (e) { if (e instanceof D.PushError) return bad(e.message, e.status); throw e; }
      }
      if (!b.review_id || typeof b.key !== "string") return bad("review_id and key are required");
      try { return J({ item: await D.pushProposal(String(b.review_id), b.key, { section: b.section, owner: b.owner, estimate_minutes: b.estimate_minutes }, "agent") }, 201); }
      catch (e) {
        if (e instanceof D.AlreadyPushedError) return J({ error: e.message, existing: e.existing }, 409);
        if (e instanceof D.PushError) return bad(e.message, e.status);
        throw e;
      }
    }
    case "GET advice": {
      // The follow-through ledger: Top 3 entries with what happened to each (lib/ledger.ts). latest=1 → each project's
      // newest advisor review only (before=YYYY-MM-DD: older than that week); status=rejected → advice never to repeat.
      const st = sp.get("status") || undefined, before = sp.get("before") || undefined;
      if (st && !isAdviceStatus(st)) return bad("status must be open, done or rejected");
      const status = st && isAdviceStatus(st) ? st : undefined;
      if (before && !isDate(before)) return bad("before must be YYYY-MM-DD");
      try { return J(await D.getAdvice({ project: sp.get("project") || undefined, review: sp.get("review") || undefined, status, before, latest: sp.get("latest") === "1", limit: +(sp.get("limit") || 100) })); }
      catch (e) { return unavailable("advice unavailable (has the deploy migrated?)", e); }
    }
    case "PATCH advice": {
      // {review_id, key, status: done|rejected|open, reason?}: a decision on one Top 3 entry.
      if (!b.review_id || typeof b.key !== "string" || !isAdviceStatus(b.status)) return bad("review_id, key and status (open, done or rejected) are required");
      const a = await D.decideAdvice(String(b.review_id), b.key, b.status, typeof b.reason === "string" ? b.reason : "", "agent");
      return a ? J({ advice: a }) : bad("No such entry in that review's Top 3", 404);
    }
    case "GET settings": {
      // The Jarvis review's "Your settings" suggestions: ?review=UUID → that review's, with what was decided;
      // ?queued=1 → every one the owner pressed Apply on that the Mac hasn't written yet (agent/settingsapply.mjs).
      if (sp.get("queued") === "1") return J(await D.queuedSettings());
      const r = await D.getReview(sp.get("review") || "");
      if (!r || r.type !== "jarvis") return bad("review (the id of a Jarvis review) required", 404);
      return J(settingSuggestions(r));
    }
    case "PATCH settings": {
      // The Mac's answer to a queued Apply: {review_id, key, state: 'applied'|'failed', error?, note?}.
      if (!b.review_id || typeof b.key !== "string" || !["applied", "failed"].includes(b.state)) return bad("review_id, key and state (applied or failed) are required");
      const ok = await D.settleSetting(String(b.review_id), b.key, { state: b.state, error: typeof b.error === "string" ? b.error : undefined, note: typeof b.note === "string" ? b.note : undefined });
      return ok ? J({ ok: true }) : bad("No queued suggestion with that key", 404);
    }
    case "POST settings": {
      // The CLI: {review_id, key, action: 'done'|'dismiss'|'undo'}. Apply (which changes jarvis.config.json) only from
      // the owner's session on the review page: a headless run holding the agent token must not change the config.
      if (b.action === "apply") return bad("Apply only from the review page", 403);
      if (!b.review_id || typeof b.key !== "string" || !["done", "dismiss", "undo"].includes(b.action)) return bad("review_id, key and action (done, dismiss or undo) are required");
      try { return J({ suggestion: await D.decideSetting(String(b.review_id), b.key, b.action) }); }
      catch (e) { if (e instanceof D.PushError) return bad(e.message, e.status); throw e; }
    }
    case "POST reviews": {
      if (!b.type || !b.title || typeof b.body_md !== "string") return bad("type, title and body_md are required");
      if (!["project", "recap", "coaching", "jarvis", "doc", "security", "screening"].includes(b.type)) return bad("unknown review type");
      if (b.week_start && !isDate(b.week_start)) return bad("week_start must be YYYY-MM-DD");
      if (b.meta?.kind === "analysis") {
        // An analysis report (lib/analysis.ts, docs/analysis.md): keep only the valid parts of meta. meta.file makes a
        // re-post of the same source and date update the report instead of adding another.
        if (b.type !== "doc" || !b.project_id) return bad("an analysis report is type doc with a project_id");
        if (!(await D.getProject(b.project_id))) return bad("No such project", 404);
        const meta = cleanAnalysis(b.meta, today());
        if (!meta) return bad("an analysis report needs meta.source (the name of the job that wrote it)");
        b.meta = meta; b.week_start = null;
      }
      return J({ review: await D.upsertReview(b as never) }, 201);
    }

    case "POST heartbeat": {
      const w = b.worker === "weekly" ? "weekly" : "worker";
      await D.kvSet(`${w}.heartbeat`, { at: new Date().toISOString(), info: b.info || {} });
      // The worker compares major.minor with its own VERSION and pauses its build/merge passes on a mismatch.
      return J({ ok: true, version: VERSION });
    }
    case "GET activity": return J(await D.getActivity(sp.get("since") || new Date(Date.now() - 7 * 864e5).toISOString()));
    case "GET usage": {
      // Weekly aggregate of page views and clicks (top clicks, dead ends, sequences, rarely used). No raw events.
      const since = sp.get("since") || new Date(Date.now() - 7 * 864e5).toISOString(), until = sp.get("until") || new Date().toISOString();
      if (isNaN(Date.parse(since)) || isNaN(Date.parse(until))) return bad("since and until must be ISO dates");
      try { return J(await usageSummary(since, until)); } catch (e) { return unavailable("usage unavailable", e); }
    }
    case "DELETE usage": {
      const days = Number(sp.get("days"));
      if (!Number.isFinite(days) || days < 1) return bad("days (>= 1) required");
      try { return J({ deleted: await pruneClickEvents(days) }); } catch (e) { return unavailable("prune failed", e); }
    }
    case "GET calendar": {
      const from = sp.get("from"), to = sp.get("to");
      if (!isDate(from) || !isDate(to)) return bad("from and to (YYYY-MM-DD) are required");
      const r = await getCalendar(from, to);
      return r.error ? J({ error: r.error, events: [] }, 502) : J(r.events);
    }

    case "GET kv": {
      const k = sp.get("key"); if (!k) return bad("key required");
      if (!agentMayReadKv(k)) return bad("That key is not readable with the agent token", 403);
      const v = await D.kvGet(k); return v ? J({ key: k, ...v }) : bad("No such key", 404);
    }
    case "PUT kv": {
      if (!b.key) return bad("key required");
      // Allow-list: session and sign-in state (session.epoch) change only through the signed-in site.
      if (!agentMayWriteKv(b.key)) return bad(`The agent token may write only these kv keys: ${AGENT_KV_WRITABLE.join(", ")}`, 403);
      await D.kvSet(b.key, b.value ?? null); return J({ ok: true });
    }
    case "PUT mail": {
      // Report emails (app/scripts/setup.mjs mail): store the SHA-256 of the Apps Script's new token (replacing the
      // old one, which stops working) and which report kinds are mailed. Write-only: the hash is never sent back, and
      // GET kv refuses mail.token_hash.
      const c = cleanMailSettings(b);
      if ("error" in c) return bad(c.error);
      if (c.token_hash !== undefined) await D.kvSet(MAIL_TOKEN_HASH_KEY, { hash: c.token_hash, at: new Date().toISOString() });
      if (c.types === null) await D.kvDelete(MAIL_TYPES_KEY);
      else if (c.types !== undefined) await D.kvSet(MAIL_TYPES_KEY, { value: c.types });
      const kinds = effectiveMailKinds(c.types === undefined ? (await D.kvGet(MAIL_TYPES_KEY))?.value : c.types === null ? null : { value: c.types }, process.env.JARVIS_MAIL_TYPES);
      return J({ ok: true, token: c.token_hash !== undefined, types: [...kinds] });
    }
    case "GET plan": {
      const w = sp.get("week"); if (!isDate(w)) return bad("week (YYYY-MM-DD, a Monday) required");
      const pl = await getPlan(w); return pl ? J(pl) : bad("No plan for that week", 404);
    }
    case "POST plan": {
      if (!isDate(b.week_start) || !Array.isArray(b.blocks)) return bad("week_start and blocks are required");
      return J({ plan: await savePlan(b as never) }, 201);
    }
    case "POST import": {
      // A migration from another install: bounded, and every row checked before anything is written.
      const list = (k: string, max: number): unknown[] | string => {
        const v = b[k];
        if (v === undefined || v === null) return [];
        if (!Array.isArray(v)) return `${k} must be a list`;
        return v.length > max ? `at most ${max} ${k} per import` : v;
      };
      const projects = list("projects", IMPORT_MAX.projects), items = list("items", IMPORT_MAX.items), reviews = list("reviews", IMPORT_MAX.reviews);
      for (const l of [projects, items, reviews]) if (typeof l === "string") return bad(l);
      for (const [n, p] of (projects as Record<string, unknown>[]).entries()) {
        if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.id || p.id.length > 120) return bad(`projects[${n}]: id (at most 120 characters) required`);
        if (!agentProjectDirOk(p.dir)) return bad(`projects[${n}]: dir must be an absolute path with no .. segment (or null)`);
      }
      for (const [n, it] of (items as Record<string, unknown>[]).entries()) { const why = itemInputError(it, { full: true }); if (why) return bad(`items[${n}]: ${why}`); }
      for (const [n, r] of (reviews as Record<string, unknown>[]).entries())
        if (!r || typeof r !== "object" || typeof r.type !== "string" || typeof r.title !== "string" || typeof r.body_md !== "string") return bad(`reviews[${n}]: type, title and body_md are required`);
      const counts = { projects: 0, items: 0, reviews: 0 };
      for (const p of projects as D.Project[]) { await D.upsertProject(p); counts.projects++; }
      for (const it of items as Record<string, any>[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
        const { sql } = await import("@/lib/db");
        await sql()`insert into items (project_id, id, section, title, detail, status, due, owner, critical, sort, note, created_at, updated_at, done_at)
          values (${it.project_id}, ${it.id}, ${it.section}, ${it.title}, ${it.detail || ""}, ${it.status || "todo"}, ${it.due || null},
                  ${it.owner || null}, ${!!it.critical}, ${it.sort ?? 100}, ${it.note || ""}, ${it.created_at || new Date().toISOString()},
                  ${it.updated_at || new Date().toISOString()}, ${it.done_at || null})
          on conflict (project_id, id) do update set section = excluded.section, title = excluded.title, detail = excluded.detail,
            status = excluded.status, due = excluded.due, owner = excluded.owner, critical = excluded.critical, sort = excluded.sort,
            note = excluded.note, updated_at = excluded.updated_at, done_at = excluded.done_at`;
        counts.items++;
      }
      for (const r of reviews as Parameters<typeof D.upsertReview>[0][]) { await D.upsertReview(r); counts.reviews++; }
      return J({ counts });
    }
  }
  return bad(`No route ${m} /api/agent/${res}`, 404);
}

export const GET = handle, POST = handle, PUT = handle, PATCH = handle, DELETE = handle;
export const maxDuration = 60;
