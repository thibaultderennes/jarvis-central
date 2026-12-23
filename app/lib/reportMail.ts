// Report emails: each new report on the site (advisor reviews, the recap, coaching, the Jarvis review, security
// audits, screenings, analyses, routine trials…) rendered as one email the owner's own Google Apps Script sends to
// them (google/Mail.template.gs, through GET /api/mail/reports). Pure, so `npm test` renders the fixtures: the HTML
// is built here, on the server, and the script only hands it to MailApp.
//
// Email clients ignore stylesheets and CSS variables, so the HTML uses tables and inline styles, and the colours are
// copies of the light tokens in app/globals.css (DESIGN.md). No remote images, no scripts, no web fonts: everything
// the email shows is in the email. Text from the report is escaped; the markdown converter below emits only the
// handful of tags it knows, and links only to http(s), mailto or the site itself.

import { topEntries } from "./docsHub.ts"; // with the extension, so node --test can load it

/* ---------- which reports are mailed ---------- */

export type MailKind = "project" | "recap" | "coaching" | "jarvis" | "security" | "screening" | "analysis" | "routine-trial" | "plan" | "setup" | "strategy";
export const MAIL_KINDS: { id: MailKind; label: string; on: boolean }[] = [
  { id: "project", label: "Project review", on: true },
  { id: "recap", label: "Week recap", on: true },
  { id: "coaching", label: "Working with Claude", on: true },
  { id: "jarvis", label: "Jarvis review", on: true },
  { id: "security", label: "Security audit", on: true },
  { id: "screening", label: "Screening", on: true },
  { id: "analysis", label: "Analysis", on: true },
  { id: "routine-trial", label: "Routine trial", on: true },
  { id: "plan", label: "Project plan", on: false },
  { id: "setup", label: "Project setup", on: false },
  { id: "strategy", label: "Strategy doc", on: false },
];
export const DEFAULT_MAIL_KINDS: MailKind[] = MAIL_KINDS.filter((k) => k.on).map((k) => k.id);
const isMailKind = (v: string): v is MailKind => MAIL_KINDS.some((k) => k.id === v);

/**
 * The kinds to mail, from a setting string (kv `mail.types` sent by `setup.mjs mail` from `mail.reports` and
 * `mail.types`, or the JARVIS_MAIL_TYPES env var): unset or empty = the defaults, "off" = none, else a comma list
 * (unknown names are ignored).
 */
export function mailKinds(env: string | undefined | null): Set<MailKind> {
  const v = String(env ?? "").trim().toLowerCase();
  if (!v) return new Set(DEFAULT_MAIL_KINDS);
  if (v === "off" || v === "none" || v === "false") return new Set();
  return new Set(v.split(",").map((s) => s.trim()).filter(isMailKind));
}

/**
 * Report-email settings kept in the database (kv), so turning emails on needs no host env var and no redeploy:
 * `setup.mjs mail` sends them with the agent token through `PUT /api/agent/mail`.
 * - `mail.token_hash`: {hash, at}, the SHA-256 of the Apps Script's token. Never readable with the agent token
 *   (lib/agentGuards.ts `agentMayReadKv`); registering a new one replaces it, so the old token stops working.
 * - `mail.types`: {value}, the same format as JARVIS_MAIL_TYPES ("off" or a comma list), from `mail.reports` / `mail.types`.
 */
export const MAIL_TOKEN_HASH_KEY = "mail.token_hash";
export const MAIL_TYPES_KEY = "mail.types";

/** Which setting decides the kinds: the one `setup.mjs` stored on the site, else JARVIS_MAIL_TYPES, else the defaults. */
export function effectiveMailKinds(stored: unknown, env: string | undefined | null): Set<MailKind> {
  const v = stored && typeof stored === "object" && typeof (stored as { value?: unknown }).value === "string" ? (stored as { value: string }).value : null;
  return mailKinds(v ?? env);
}

/**
 * The body of `PUT /api/agent/mail`, checked. `token_hash`: 64 lower-case hex (the SHA-256 of a new token).
 * `types`: "off", a list of kinds (unknown names refused), or null to clear it (back to JARVIS_MAIL_TYPES / the defaults).
 * Either may be left out. Returns the error to answer with, or what to store.
 */
export function cleanMailSettings(b: Record<string, unknown>): { error: string } | { token_hash?: string; types?: string | null } {
  const out: { token_hash?: string; types?: string | null } = {};
  if (b.token_hash !== undefined) {
    if (typeof b.token_hash !== "string" || !/^[a-f0-9]{64}$/.test(b.token_hash)) return { error: "token_hash must be the SHA-256 of the token, 64 lower-case hex characters" };
    out.token_hash = b.token_hash;
  }
  if (b.types !== undefined) {
    if (b.types === null) out.types = null;
    else if (b.types === "off") out.types = "off";
    else if (Array.isArray(b.types) && b.types.every((t) => typeof t === "string")) {
      const unknown = (b.types as string[]).filter((t) => !isMailKind(t));
      if (unknown.length) return { error: `Unknown report kinds: ${unknown.join(", ")}. Known: ${MAIL_KINDS.map((k) => k.id).join(", ")}` };
      out.types = b.types.length ? [...new Set(b.types as string[])].join(",") : "off";
    } else return { error: "types must be \"off\", a list of report kinds, or null" };
  }
  if (out.token_hash === undefined && out.types === undefined) return { error: "Send token_hash, types or both" };
  return out;
}

/** The minimum a report row needs (lib/data.ts `Review` fits). */
export type MailReview = {
  id: string; type: string; project_id: string | null; week_start: string | null; title: string; verdict: string | null;
  headline: string; body_md: string; meta: Record<string, unknown> | null; created_at: string;
};
export type MailProject = { id: string; name: string; color?: string | null };

/** Which mail kind a report is. Every report row has one. */
export function mailKind(r: Pick<MailReview, "type" | "title" | "meta">): MailKind {
  if (r.type === "project" || r.type === "recap" || r.type === "coaching" || r.type === "jarvis" || r.type === "security" || r.type === "screening") return r.type;
  const k = String(r.meta?.kind || ""), file = String(r.meta?.file || "");
  if (k === "analysis") return "analysis";
  if (file.startsWith("routine-trial/") || /^Routine trial\b/.test(r.title)) return "routine-trial";
  if (k === "project-setup") return "setup";
  if (k === "project-plan" || k === "checklist-refresh" || /^(Project plan|Checklist refresh)\b/.test(r.title)) return "plan";
  return "strategy";
}

/** How far back a file's own date may be: a first sync of an old audits folder is backlog, not news. */
export const FILE_DATE_GRACE_DAYS = 7;

/** Should this report be mailed? Its kind is switched on, and a mirrored file isn't an old one seen for the first time. */
export function shouldMail(r: Pick<MailReview, "type" | "title" | "meta">, kinds: Set<MailKind>, now: Date): boolean {
  if (!kinds.has(mailKind(r))) return false;
  const d = typeof r.meta?.date === "string" ? r.meta.date.slice(0, 10) : "";
  if (r.meta?.file && /^\d{4}-\d{2}-\d{2}$/.test(d) && Date.parse(d + "T00:00:00Z") < now.getTime() - FILE_DATE_GRACE_DAYS * 86_400_000) return false;
  return true;
}

/* ---------- colours (light tokens from app/globals.css; email can't read CSS variables) ---------- */

const C = {
  ground: "#ECEEF1", surface: "#FFFFFF", surface2: "#F5F6F8", ink: "#12151B", ink2: "#464D5A", ink3: "#5F6674",
  line: "#D5D9E0", line2: "#E7EAEE", signalInk: "#8F5F00", signalSoft: "#FCF1D6",
  doing: "#2F6F9F", doingSoft: "#E1EDF6", done: "#2E7D52", doneSoft: "#E0F1E6", bad: "#BF3328", badSoft: "#FBE9E7",
};
const PROJECT_COLOR: Record<string, string> = { p1: "#2B5FC7", p2: "#C2551B", p3: "#00968A", p4: "#8E44AD", p5: "#7A8A00", p6: "#C23F78", p7: "#2E9BD6", life: "#E87BA4", other: "#7A8292" };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
// Short on purpose: the report's inline code repeats it hundreds of times, and Gmail clips a message over ~102 KB.
const MONO = "Menlo,Consolas,monospace";
type Tone = "good" | "warn" | "bad" | "info" | "muted" | "plain";
const TONE: Record<Tone, { fg: string; bg: string }> = {
  good: { fg: C.done, bg: C.doneSoft }, warn: { fg: C.signalInk, bg: C.signalSoft }, bad: { fg: C.bad, bg: C.badSoft },
  info: { fg: C.doing, bg: C.doingSoft }, muted: { fg: C.ink3, bg: C.line2 }, plain: { fg: C.ink, bg: C.surface2 },
};
const VERDICT: Record<string, { label: string; tone: Tone }> = {
  "on-track": { label: "On track", tone: "good" }, "at-risk": { label: "At risk", tone: "warn" },
  "off-track": { label: "Off track", tone: "bad" }, idle: { label: "Idle", tone: "muted" }, failed: { label: "Failed", tone: "bad" },
};

/* ---------- small helpers ---------- */

export const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "December 14" (or with the year): from YYYY-MM-DD, no timezone involved. */
export function fmtDay(d: string, year = false): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (!m) return d;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}${year ? `, ${m[1]}` : ""}`;
}
const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");
const fmtMoney = (n: number) => `$${n.toFixed(2)}`;
const fmtMinutes = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}h ${String(Math.round(n % 60)).padStart(2, "0")}m` : `${Math.round(n)}m`);
const fmtSeconds = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}m ${String(Math.round(n % 60)).padStart(2, "0")}s` : `${Math.round(n)}s`);
const humanKey = (k: string) => { const s = k.replace(/[_.-]+/g, " ").trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
const fmtValue = (n: number) => (Number.isInteger(n) ? fmtInt(n) : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const plainMd = (s: string) => s.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();

/* ---------- key numbers (what the report's meta carries, and the ledger its body prints) ---------- */

/** `better`: which way is good news ("up", "down"), for the change since the last report. Unset = neutral. */
export type Stat = { label: string; value: string; tone?: Tone; n?: number; better?: "up" | "down"; was?: number; minutes?: boolean; delta?: { text: string; tone: Tone } };
export type StatGroup = { title?: string; stats: Stat[] };

/** The "Last week's Top 3" ledger in a report body: entries start with **Done**, **Ignored**… (the recap has one per project). */
export function ledgerCounts(md: string): Record<string, number> {
  const out: Record<string, number> = {};
  let inLedger = false, level = 0;
  for (const line of String(md || "").split("\n")) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      if (/^last week'?s top\s*(3|three)\b/i.test(plainMd(h[2]))) { inLedger = true; level = h[1].length; }
      else if (h[1].length <= level) inLedger = false;
      continue;
    }
    const m = inLedger && /^\s{0,3}(?:[-*+]|\d+[.)])\s+\*\*(Done|Started|Ignored|Rejected|Open)\*\*/i.exec(line);
    if (m) { const k = m[1].toLowerCase(); out[k] = (out[k] || 0) + 1; }
  }
  return out;
}

/** How many "###" entries sit under a "## <heading>" section (the Jarvis review's tool changes). */
const subsections = (md: string, heading: RegExp): number => {
  let inside = false, n = 0;
  for (const line of String(md || "").split("\n")) {
    const h = /^(#{2,3})\s+(.*)$/.exec(line);
    if (!h) continue;
    if (h[1] === "##") inside = heading.test(plainMd(h[2]));
    else if (inside) n++;
  }
  return n;
};

export function reportStats(r: Pick<MailReview, "type" | "title" | "meta"> & { body_md?: string }, prev?: (Pick<MailReview, "type" | "title" | "meta"> & { body_md?: string }) | null): StatGroup[] {
  const m = r.meta || {}, kind = mailKind(r), out: StatGroup[] = [];
  const add = (stats: (Stat | null)[], title?: string) => { const s = stats.filter((x): x is Stat => !!x); if (s.length) out.push({ title, stats: s }); };
  const n = (key: string, label: string, better?: "up" | "down", tone?: (v: number) => Tone | undefined): Stat | null => { const v = num(m[key]); return v == null ? null : { label, value: fmtInt(v), n: v, better, tone: tone?.(v) }; };
  const len = (key: string, label: string, better?: "up" | "down", tone?: Tone): Stat | null => (Array.isArray(m[key]) ? { label, value: fmtInt((m[key] as unknown[]).length), n: (m[key] as unknown[]).length, better, tone } : null);
  const ledger = (counts: Record<string, unknown>, title: string) => add(([["done", "Done", "good", "up"], ["started", "Started", "info", undefined], ["ignored", "Ignored", "warn", "down"], ["rejected", "Rejected", "muted", undefined], ["open", "Open", undefined, undefined]] as [string, string, Tone | undefined, "up" | "down" | undefined][])
    .map(([k, label, tone, better]) => (num(counts[k]) ? { label, value: fmtInt(num(counts[k])!), n: num(counts[k])!, tone, better } : null)), title);

  if (kind === "project" || kind === "routine-trial") {
    const active = num(m.active_minutes), merged = num(m.prs_merged), prs = num(m.prs);
    add([
      n("done", "Items done", "up", (v) => (v > 0 ? "good" : undefined)),
      n("slipped", "Slipped", "down", (v) => (v > 0 ? "warn" : undefined)),
      n("overdue", "Overdue", "down", (v) => (v > 0 ? "bad" : undefined)),
      n("commits", "Commits"),
      merged != null ? { label: "PRs merged", value: fmtInt(merged), n: merged } : null,
      prs != null ? { label: merged != null ? "PRs in the week" : "PRs", value: fmtInt(prs), n: prs } : null,
      n("sessions", "Claude sessions"),
      active == null ? null : { label: "Active time", value: fmtMinutes(active), n: active, minutes: true },
    ]);
    const metrics = Object.entries(obj(m.metrics) || {}).filter(([, v]) => num(v) != null);
    add(metrics.map(([k, v]) => ({ label: humanKey(k), value: fmtValue(v as number), n: v as number })), "Product numbers");
    const ft = obj(m.follow_through);
    ledger(ft || ledgerCounts(r.body_md || ""), "Last week's Top 3");
  } else if (kind === "recap") {
    add([len("failed", "Reviews that failed", "down", Array.isArray(m.failed) && m.failed.length ? "bad" : undefined)]);
    ledger(ledgerCounts(r.body_md || ""), "Last week's Top 3, all projects");
  } else if (kind === "coaching") {
    add([n("messages", "Messages"), n("sessions", "Sessions")]);
  } else if (kind === "jarvis") {
    const tools = subsections(r.body_md || "", /^tool changes\b/i);
    add([n("page_views", "Page views"), n("clicks", "Clicks"), n("messages", "Inbox messages"), n("events", "Site actions"),
      len("settings", "Settings suggested"), tools ? { label: "Tool changes filed", value: fmtInt(tools), n: tools } : null]);
  } else if (kind === "security") {
    const c = obj(m.counts);
    if (c) add(([["critical", "Critical", "bad"], ["high", "High", "bad"], ["medium", "Medium", "warn"], ["low", "Low", "muted"]] as [string, string, Tone][])
      .map(([k, label, tone]) => (num(c[k]) == null ? null : { label, value: fmtInt(num(c[k])!), n: num(c[k])!, better: "down" as const, tone: num(c[k])! > 0 ? tone : undefined })), "Findings");
  } else if (kind === "screening") {
    const c = obj(m.counts);
    if (c) add(([["fail", "Fail", "bad", "down"], ["warn", "Warn", "warn", "down"], ["pass", "Pass", "good", "up"], ["na", "N/a", "muted", undefined], ["live", "Check live", "info", undefined]] as [string, string, Tone, "up" | "down" | undefined][])
      .map(([k, label, tone, better]) => (num(c[k]) ? { label, value: fmtInt(num(c[k])!), n: num(c[k])!, tone, better } : null)), "Checks");
    add([len("added", "Added to the checklist")]);
  } else if (kind === "analysis") {
    const nums = Object.entries(obj(m.numbers) || {}).filter(([, v]) => num(v) != null).slice(0, 24);
    add(nums.map(([k, v]) => ({ label: humanKey(k), value: fmtValue(v as number), n: v as number })));
  } else if (kind === "plan" || kind === "setup") {
    add([len("added", "Added to the checklist"), len("ticked", "Ticked done", undefined, "good"), len("flagged", "Flagged", undefined, "warn"), len("written", "Files written")]);
  }
  // The change since the previous report of the same kind, where both carry the number.
  if (prev) {
    const before = new Map<string, number>();
    for (const g of reportStats(prev)) for (const s of g.stats) if (s.n != null) before.set(`${g.title || ""}|${s.label}`, s.n);
    for (const g of out) for (const s of g.stats) {
      const b = before.get(`${g.title || ""}|${s.label}`);
      if (b == null || s.n == null) continue;
      const d = s.n - b;
      s.was = b;
      s.delta = d === 0 ? { text: "same as last", tone: "muted" }
        : { text: `${d > 0 ? "+" : "−"}${(s.minutes ? fmtMinutes : fmtValue)(Math.abs(d))} (was ${(s.minutes ? fmtMinutes : fmtValue)(b)})`, tone: !s.better ? "muted" : (d > 0) === (s.better === "up") ? "good" : "bad" };
    }
  }
  return out;
}

/* ---------- a small, safe markdown → HTML converter (headings, lists, tables, quotes, code, links) ---------- */
// Dense and short: the report card sets the font size, line height and colour once and the tags inherit them, so a
// 40 KB audit still fits under Gmail's clipping size.

/** `lean`: inline code loses its background, for a report that would not fit Gmail otherwise. */
type Ctx = { origin: string; lean?: boolean };
const P = `margin:0 0 8px`;
const H: Record<number, string> = {
  1: `margin:16px 0 6px;font-size:18px;line-height:1.3`,
  2: `margin:18px 0 6px;padding-top:12px;border-top:1px solid ${C.line2};font-size:16px;line-height:1.3`,
  3: `margin:12px 0 4px;font-size:14px;line-height:1.35`,
  4: `margin:10px 0 2px;font-size:13px;line-height:1.35;color:${C.ink2}`,
};
const H2_FIRST = `margin:0 0 6px;font-size:16px;line-height:1.3`;
const LINK = `color:${C.doing}`;
// <code> is monospace in every client by itself; the background is what tells it apart.
const CODE = `font-size:12px;background:${C.surface2}`;

/** A link target the email may carry: http(s), mailto, or a path on the site. Anything else is dropped. */
export function safeHref(raw: string, ctx: Ctx): string | null {
  const u = raw.trim().replace(/&amp;/g, "&");
  if (/^(https?:\/\/|mailto:)/i.test(u)) return u;
  if (u.startsWith("/") && !u.startsWith("//") && ctx.origin) return ctx.origin + u;
  return null;
}

/** Inline markdown → HTML. The text is escaped first; only the markers below become tags. */
export function inline(src: string, ctx: Ctx): string {
  const keep: string[] = [];
  const hold = (html: string) => `\u0000${keep.push(html) - 1}\u0000`;
  let s = src.replace(/\u0000/g, "");
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(ctx.lean ? `<code>${esc(c)}</code>` : `<code style="${CODE}">${esc(c)}</code>`));
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt) => hold(alt ? `<em>(${alt})</em>` : ""));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, text, url) => {
    const href = safeHref(url, ctx);
    return href ? hold(`<a href="${esc(href)}" style="${LINK}">${text}</a>`) : text;
  });
  s = s.replace(/\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g, (url) => hold(`<a href="${esc(url.replace(/&amp;/g, "&"))}" style="${LINK}">${url}</a>`));
  s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>").replace(/__(?=\S)([\s\S]*?\S)__/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?![*\w])/g, "$1<em>$2</em>").replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?![_\w])/g, "$1<em>$2</em>");
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<s>$1</s>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]);
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const isBlockStart = (l: string, next?: string) =>
  /^\s*(#{1,6})\s/.test(l) || /^\s*```/.test(l) || /^\s*>/.test(l) || LIST_RE.test(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l) || (l.includes("|") && next != null && TABLE_SEP.test(next)) || /^\s*<\/?(details|summary)\b/i.test(l);
const cells = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").replace(/\\\|/g, "\u0001").split("|").map((c) => c.trim().replace(/\u0001/g, "|"));
/** Lines of one paragraph: a soft wrap is a space (as on the site), a hard break ("  " or "\" at the end) a <br>. */
const joinLines = (lines: string[], ctx: Ctx) => lines.map((l, i) => {
  const hard = i < lines.length - 1 && /( {2,}|\\)$/.test(l);
  return inline(l.replace(/\\$/, "").trim(), ctx) + (i < lines.length - 1 ? (hard ? "<br>" : " ") : "");
}).join("");

function renderList(lines: string[], ctx: Ctx): string {
  type Node = { indent: number; ordered: boolean; text: string; kids: Node[] };
  const roots: Node[] = [], stack: Node[] = [];
  for (const l of lines) {
    const m = LIST_RE.exec(l);
    if (!m) { const last = stack[stack.length - 1]; if (last) last.text += " " + l.trim(); continue; }
    const node: Node = { indent: m[1].replace(/\t/g, "  ").length, ordered: /\d/.test(m[2]), text: m[3], kids: [] };
    while (stack.length && stack[stack.length - 1].indent >= node.indent) stack.pop();
    (stack.length ? stack[stack.length - 1].kids : roots).push(node);
    stack.push(node);
  }
  const box = (t: string) => t.replace(/^\[( |x|X)\]\s+/, (_, x) => (x === " " ? "&#9744; " : "&#9745; "));
  const list = (nodes: Node[], depth: number): string => {
    const tag = nodes[0]?.ordered ? "ol" : "ul";
    return `<${tag} style="margin:${depth ? "2px 0 0" : "0 0 8px"};padding-left:${depth ? 18 : 20}px">${nodes.map((n) =>
      `<li style="margin:0 0 3px">${box(inline(n.text, ctx))}${n.kids.length ? list(n.kids, depth + 1) : ""}</li>`).join("")}</${tag}>`;
  };
  return list(roots, 0);
}

function renderTable(rows: string[][], ctx: Ctx): string {
  const [head, ...body] = rows;
  // Padding and alignment as attributes (cellpadding, valign) and stripes on every other row: far shorter than a style
  // on every cell, and every client reads them.
  const th = `border-bottom:2px solid ${C.line};text-align:left;font-size:11px;color:${C.ink3}`;
  return `<table role="presentation" cellpadding="4" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;margin:0 0 10px;font-size:13px;line-height:1.4;word-break:break-word">` +
    `<tr>${head.map((h) => `<th valign="bottom" style="${th}">${inline(h, ctx)}</th>`).join("")}</tr>` +
    body.map((r, j) => `<tr${j % 2 ? ` style="background:${C.surface2}"` : ""}>${head.map((_, i) => `<td valign="top">${inline(r[i] || "", ctx)}</td>`).join("")}</tr>`).join("") + `</table>`;
}

/**
 * Markdown → email-safe HTML. Unknown HTML in the source is shown as text, never as tags. `shift` moves headings down
 * (an advisor's "##" sits under the advisor's name); `lead` drops the rule above a first "##" heading.
 */
export function mdToHtml(md: string, ctx: Ctx, shift = 0, lead = false): string {
  const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n"), out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    // ```code```
    if (/^\s*```/.test(l)) {
      const buf: string[] = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre style="margin:0 0 8px;padding:8px 10px;background:${C.surface2};border:1px solid ${C.line2};border-radius:6px;font-family:${MONO};font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-word">${esc(buf.join("\n"))}</pre>`);
      continue;
    }
    // <details><summary>X</summary> (screenings fold their passed checks): the summary becomes a small heading
    const sum = /<summary>([\s\S]*?)<\/summary>/i.exec(l);
    if (/^\s*<\/?(details|summary)\b/i.test(l)) { if (sum) out.push(`<h4 style="${H[4]}">${inline(sum[1], ctx)}</h4>`); i++; continue; }
    const h = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) {
      const lv = Math.min(h[1].length + shift, 4);
      out.push(`<h${lv} style="${lv === 2 && lead && !out.length ? H2_FIRST : H[lv]}">${inline(h[2], ctx)}</h${lv}>`); i++; continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push(`<hr style="border:0;border-top:1px solid ${C.line2};margin:12px 0">`); i++; continue; }
    if (l.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const rows = [cells(l)]; i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(renderTable(rows, ctx)); continue;
    }
    if (/^\s*>/.test(l)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<div style="margin:0 0 8px;padding:6px 10px;border-left:3px solid ${C.line};background:${C.surface2};color:${C.ink2}">${mdToHtml(buf.join("\n"), ctx).replace(/margin:0 0 8px"/g, "margin:0 0 2px\"")}</div>`);
      continue;
    }
    if (LIST_RE.test(l)) {
      const buf: string[] = [], ordered = (s: string) => /\d/.test(LIST_RE.exec(s)?.[2] || ""), first = ordered(l), rootIndent = LIST_RE.exec(l)![1].length;
      while (i < lines.length && lines[i].trim() && (LIST_RE.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        const m = LIST_RE.exec(lines[i]);
        if (buf.length && m && m[1].length <= rootIndent && ordered(lines[i]) !== first) break; // "- a" then "1. b": two lists
        buf.push(lines[i++]);
      }
      out.push(renderList(buf, ctx)); continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !(buf.length && isBlockStart(lines[i], lines[i + 1]))) buf.push(lines[i++]);
    out.push(`<p style="${P}">${joinLines(buf, ctx)}</p>`);
  }
  return out.join("\n");
}

/** Markdown → readable plain text for the email's text part: links spelled out, markers and table rules removed. */
export function mdToText(md: string, ctx: Ctx): string {
  return String(md || "").replace(/\r\n?/g, "\n")
    .replace(/^\s*<\/?details>\s*$/gim, "").replace(/<summary>([\s\S]*?)<\/summary>/gi, "$1")
    .replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => { const h = safeHref(u, ctx); return h ? `${t} (${h})` : t; })
    .replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1").replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n").trim();
}

/* ---------- the email ---------- */

export type RenderedMail = { id: string; subject: string; html: string; text: string; url: string };
/** `previous`: the report of the same kind before this one (lib/data.ts previousReport), for "since last time". */
export type MailContext = { origin: string; project?: MailProject | null; previous?: MailReview | null };
/** Gmail clips a message over ~102 KB behind "View entire message": stay under it. */
export const HTML_BUDGET = 95_000;
/** The kinds whose numbers are compared with the report before. */
export const COMPARED_KINDS = new Set<MailKind>(["project", "routine-trial", "recap", "coaching", "jarvis", "security", "screening", "analysis"]);

const kindLabel = (r: MailReview): string => {
  const k = mailKind(r), m = r.meta || {};
  if (k === "screening" && typeof m.kind === "string" && m.kind) return `Screening · ${m.kind}`;
  if (k === "analysis" && typeof m.source === "string" && m.source) return `Analysis · ${m.source}`;
  if (k === "plan" && m.kind === "checklist-refresh") return "Checklist refresh";
  return MAIL_KINDS.find((x) => x.id === k)!.label;
};
const whoLabel = (r: MailReview, p?: MailProject | null): string => {
  if (p?.name) return p.name;
  const k = mailKind(r);
  return k === "recap" ? "All projects" : k === "coaching" ? "You and Claude" : k === "jarvis" ? "Jarvis Central" : r.project_id || "Jarvis Central";
};
const verdictOf = (r: Pick<MailReview, "verdict" | "meta">) => { const v = r.verdict || (typeof r.meta?.review_verdict === "string" ? r.meta.review_verdict : ""); return v && VERDICT[v] ? VERDICT[v] : null; };
const dayOf = (r: Pick<MailReview, "meta" | "created_at">) => (typeof r.meta?.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(r.meta.date) ? r.meta.date : r.created_at);
const whenLabel = (r: MailReview): string => {
  const days = num(r.meta?.period_days);
  if (r.week_start) return days && days !== 7 ? `${days} days to ${fmtDay(r.week_start, true)}` : `Week of ${fmtDay(r.week_start, true)}`;
  return fmtDay(dayOf(r), true);
};
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export function mailSubject(r: MailReview, p?: MailProject | null): string {
  const v = verdictOf(r), lead = (r.headline || r.title || "").replace(/\s+/g, " ").trim();
  return clip(`${v ? `[${v.label}] ` : ""}${whoLabel(r, p)} · ${kindLabel(r)}${lead ? ` · ${lead}` : ""}`, 160);
}

const pill = (label: string, tone: Tone) =>
  `<span style="display:inline-block;font-family:${MONO};font-size:10px;letter-spacing:.06em;text-transform:uppercase;font-weight:700;padding:2px 6px;border-radius:4px;color:${TONE[tone].fg};background:${TONE[tone].bg};white-space:nowrap">&#9679; ${esc(label)}</span>`;
const button = (href: string, label: string, primary: boolean) =>
  `<a href="${esc(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 14px;border-radius:6px;font-size:14px;font-weight:600;text-decoration:none;${primary ? `background:${C.ink};color:#FFFFFF;border:1px solid ${C.ink}` : `background:${C.surface};color:${C.ink};border:1px solid ${C.line}`}">${esc(label)}</a>`;
const card = (inner: string, accent?: string) =>
  `<tr><td style="padding:0 0 12px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${C.surface};border:1px solid ${C.line};border-radius:8px;${accent ? `border-top:4px solid ${accent};` : ""}"><tr><td style="padding:20px 20px 12px;font-size:14px;line-height:1.5;color:${C.ink}">${inner}</td></tr></table></td></tr>`;
const sectionLabel = (t: string, extra = "") => `<div style="margin:0 0 8px;font-family:${MONO};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${C.ink3};font-weight:700">${esc(t)}${extra}</div>`;
const small = (html: string, style = "") => `<div style="font-size:12px;line-height:1.45;color:${C.ink3}${style}">${html}</div>`;

/** The numbers, four to a row: value, label, and the change since the last report under it. */
function statsHtml(groups: StatGroup[]): string {
  return groups.map((g) => {
    const rows: Stat[][] = [];
    for (let i = 0; i < g.stats.length; i += 4) rows.push(g.stats.slice(i, i + 4));
    return `${g.title ? `<div style="margin:8px 0 2px;font-size:12px;font-weight:600;color:${C.ink3}">${esc(g.title)}</div>` : ""}` +
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:separate;border-spacing:0 6px">` +
      rows.map((row) => `<tr>${row.map((s, j) => {
        const t = TONE[s.tone || "plain"];
        return `<td width="25%" style="width:25%;padding:8px 10px;background:${t.bg};border-radius:6px;vertical-align:top${j ? ";border-left:6px solid #FFFFFF" : ""}">` +
          `<div style="font-family:${MONO};font-size:18px;line-height:1.2;font-weight:700;color:${t.fg}">${esc(s.value)}</div>` +
          `<div style="margin-top:2px;font-size:11px;line-height:1.3;color:${C.ink2}">${esc(s.label)}</div>` +
          (s.delta ? `<div style="margin-top:2px;font-size:11px;line-height:1.3;font-weight:600;color:${TONE[s.delta.tone].fg}">${esc(s.delta.text)}</div>` : "") + `</td>`;
      }).join("")}${row.length < 4 ? `<td width="${25 * (4 - row.length)}%" colspan="${4 - row.length}"></td>` : ""}</tr>`).join("") + `</table>`;
  }).join("");
}

/** "Since last week": the verdict then and now, and what that report said (the numbers show their change on the tiles). */
type Since = { label: string; verdict: string | null; then: string };
function sinceOf(r: MailReview, prev: MailReview | null | undefined): Since | null {
  if (!prev || !COMPARED_KINDS.has(mailKind(r))) return null;
  const weekly = !!r.week_start && !!prev.week_start;
  const label = weekly ? `Since last week (${fmtDay(prev.week_start!)})` : `Since the report of ${fmtDay(dayOf(prev), true)}`;
  const a = verdictOf(prev), b = verdictOf(r);
  const verdict = a && b ? (a.label === b.label ? `Verdict unchanged: ${b.label}.` : `Verdict ${a.label} → ${b.label}.`) : null;
  const then = (prev.headline || "").trim();
  if (!verdict && !then) return null;
  return { label, verdict, then };
}
function sinceHtml(s: Since, ctx: Ctx): string {
  return `<div style="margin:8px 0 4px;padding:8px 10px;background:${C.surface2};border-radius:6px;font-size:13px;line-height:1.45">` +
    `<div style="font-weight:700;margin:0 0 2px">${esc(s.label)}</div>` +
    (s.verdict ? `<div>${esc(s.verdict)}</div>` : "") +
    (s.then ? `<div style="color:${C.ink2}">Then: <em>${inline(s.then, ctx)}</em></div>` : "") + `</div>`;
}

type Proposal = { title: string; detail: string; owner: string; section: string; estimate: number | null };
const OWNER: Record<string, string> = { founder: "You", claude: "Claude", both: "You and Claude" };
const proposalsOf = (r: Pick<MailReview, "meta">): Proposal[] => (Array.isArray(r.meta?.proposals) ? (r.meta!.proposals as unknown[]) : []).map(obj).filter((o): o is Record<string, unknown> => !!o && typeof o.title === "string" && o.title.trim().length > 3)
  .map((o) => ({ title: String(o.title).trim(), detail: typeof o.detail === "string" ? o.detail.trim() : "", owner: OWNER[String(o.owner)] || "", section: typeof o.section === "string" ? o.section : "", estimate: num(o.estimate_minutes) }));
const proposalFacts = (p: Proposal) => [p.owner && `Who: ${p.owner}`, p.estimate != null && `About ${fmtMinutes(p.estimate)}`, p.section && `Section: ${p.section}`].filter(Boolean).join(" · ");
/**
 * The report's next steps, lifted out of the body into their own block at the top: the "Top 3" of a project review or
 * recap (each with the proposal it names: meta.proposals carries what "done" means, who, how long), else the
 * coaching's habits, the recap's one change, the Jarvis review's settings to decide.
 */
type Actions = { label: string; entries: { text: string; p: Proposal | null; note?: string }[]; rest: Proposal[]; body: string };
const LIFTED: Partial<Record<MailKind, RegExp>> = {
  recap: /^one change\b/i, coaching: /^(\d+|one|two|three|four|five)\s+habits?\b/i, jarvis: /^your settings\b/i,
};
export function actionsOf(r: Pick<MailReview, "type" | "title" | "meta" | "body_md">): Actions {
  const kind = mailKind(r), props = kind === "project" || kind === "routine-trial" ? proposalsOf(r) : [], used = new Set<Proposal>();
  const withWhy = (text: string) => {
    const t = plainMd(text).toLowerCase();
    const p = props.find((x) => !used.has(x) && t.includes(plainMd(x.title).toLowerCase())) || null;
    if (p) used.add(p);
    return { text, p };
  };
  const top = kind === "project" || kind === "routine-trial" || kind === "recap" ? topEntries(r.body_md).slice(0, 3) : [];
  if (top.length) { const entries = top.map(withWhy); return { label: "Top 3 for this week", entries, rest: props.filter((p) => !used.has(p)), body: withoutTop(r.body_md) }; }
  const re = LIFTED[kind], lifted = re ? liftSection(r.body_md, re) : null;
  if (lifted && lifted.entries.length) {
    // A Jarvis review's setting that Apply can make by itself says which key it sets.
    const changes = kind === "jarvis" && Array.isArray(r.meta?.settings) ? (r.meta!.settings as unknown[]).map((x) => (Array.isArray(obj(x)?.changes) ? (obj(x)!.changes as unknown[]).map(obj).filter((c): c is Record<string, unknown> => !!c && typeof c.key === "string") : [])) : [];
    return { label: lifted.label, rest: props, body: lifted.rest, entries: lifted.entries.map((text, i) => ({ text, p: null,
      note: changes[i]?.length ? `Apply on the site sets ${changes[i].map((c) => `\`${c.key}\` to \`${JSON.stringify(c.value)}\``).join(", ")}.` : undefined })) };
  }
  return { label: "", entries: [], rest: props, body: r.body_md };
}

/**
 * The first section whose heading matches: its list entries (or, with no list, its first paragraph) come out, and the
 * rest of the section (the reasons, "Decided:" lines) stays in the body. A section left empty loses its heading too.
 */
export function liftSection(md: string, heading: RegExp): { label: string; entries: string[]; rest: string } | null {
  const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
  const at = lines.findIndex((l) => { const h = /^(#{1,6})\s+(.*)$/.exec(l); return !!h && heading.test(plainMd(h[2])); });
  if (at < 0) return null;
  const level = /^(#+)/.exec(lines[at])![1].length;
  let end = at + 1;
  while (end < lines.length && !(/^(#{1,6})\s/.test(lines[end]) && /^(#+)/.exec(lines[end])![1].length <= level)) end++;
  const sec = lines.slice(at + 1, end), entries: string[] = [], keep: string[] = [];
  let cur: string | null = null;
  for (const l of sec) {
    const li = /^\s{0,3}(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (li) { if (cur !== null) entries.push(cur); cur = li[1]; continue; }
    if (cur !== null && /^\s+\S/.test(l)) { cur += "\n" + l.trim(); continue; } // its own line, as written
    if (cur !== null) { entries.push(cur); cur = null; }
    keep.push(l);
  }
  if (cur !== null) entries.push(cur);
  if (!entries.length) { // no list: the first paragraph is the step
    const first = keep.findIndex((l) => l.trim());
    if (first < 0) return null;
    let stop = first;
    while (stop < keep.length && keep[stop].trim()) stop++;
    entries.push(keep.slice(first, stop).map((l) => l.trim()).join(" "));
    keep.splice(first, stop - first);
  }
  const restSec = keep.some((l) => l.trim()) ? [lines[at], ...keep] : [];
  return { label: plainMd(/^#+\s+(.*)$/.exec(lines[at])![1]), entries, rest: [...lines.slice(0, at), ...restSec, ...lines.slice(end)].join("\n") };
}

function topHtml(t: Actions, accent: string, ctx: Ctx): string {
  const row = (n: string, main: string, sub: string) => `<tr><td width="28" style="width:28px;vertical-align:top;padding:0 0 10px">` +
    `<div style="width:22px;height:22px;line-height:22px;border-radius:11px;background:${accent};color:#FFFFFF;text-align:center;font-family:${MONO};font-size:11px;font-weight:700">${n}</div></td>` +
    `<td style="vertical-align:top;padding:0 0 10px">${main}${sub}</td></tr>`;
  const why = (p: Proposal | null, note?: string) => (p ? small(`${p.detail ? inline(p.detail, ctx) : ""}${p.detail && proposalFacts(p) ? "<br>" : ""}${esc(proposalFacts(p))}`, `;margin-top:2px;color:${C.ink2}`)
    : note ? small(inline(note, ctx), `;margin-top:2px;color:${C.ink2}`) : "");
  return (t.entries.length ? sectionLabel(t.label) + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">` +
    t.entries.map((e, i) => row(String(i + 1), e.text.split("\n").map((l) => inline(l, ctx)).join("<br>"), why(e.p, e.note))).join("") + `</table>` : "") +
    (t.rest.length ? (t.entries.length ? `<div style="margin:4px 0 8px;font-size:12px;font-weight:600;color:${C.ink3}">Also proposed</div>` : sectionLabel("Proposed tasks")) +
      `<ul style="margin:0 0 8px;padding-left:20px;font-size:13px">${t.rest.map((p) => `<li style="margin:0 0 4px"><strong>${esc(p.title)}</strong>${p.detail ? `: ${inline(p.detail, ctx)}` : ""}${proposalFacts(p) ? small(esc(proposalFacts(p))) : ""}</li>`).join("")}</ul>` : "");
}

type Tab = { key: string; label: string; body_md: string; verdict: string | null; headline: string };
const tabsOf = (r: MailReview): Tab[] =>
  Array.isArray(r.meta?.tabs) ? (r.meta!.tabs as unknown[]).map(obj).filter((t): t is Record<string, unknown> => !!t && typeof t.body_md === "string" && !!t.body_md.trim())
    .map((t) => ({ key: String(t.key || ""), label: String(t.label || t.key || "Notes"), body_md: String(t.body_md), verdict: typeof t.verdict === "string" ? t.verdict : null, headline: typeof t.headline === "string" ? t.headline : "" })) : [];

/** One line per advisor: who, their verdict and their headline, before the full notes. */
function advisorsHtml(tabs: Tab[], ctx: Ctx): string {
  const rows = tabs.filter((t) => t.verdict || t.headline);
  if (!rows.length) return "";
  return sectionLabel("Each advisor in one line") + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;font-size:13px;line-height:1.45">` +
    rows.map((t) => { const v = t.verdict && VERDICT[t.verdict]; return `<tr><td style="padding:6px 8px 6px 0;border-top:1px solid ${C.line2};vertical-align:top;width:34%"><strong>${esc(t.label)}</strong>${v ? `<br>${pill(v.label, v.tone)}` : ""}</td>` +
      `<td style="padding:6px 0;border-top:1px solid ${C.line2};vertical-align:top">${inline(t.headline, ctx)}</td></tr>`; }).join("") + `</table>`;
}

/** The run behind the report: who wrote it, how long it took, what it cost, the skills it used, its file. */
function aboutOf(r: MailReview, tabs: Tab[]): string[] {
  const m = r.meta || {}, out: string[] = [];
  if (tabs.length) out.push(`Advisors: ${tabs.map((t) => t.label).join(", ")}, then one synthesis.`);
  const run = [typeof m.runner === "string" && m.runner ? `${m.runner} run` : "", num(m.duration_s) != null ? fmtSeconds(num(m.duration_s)!) : "", num(m.cost_usd) != null ? fmtMoney(num(m.cost_usd)!) : ""].filter(Boolean);
  if (run.length) out.push(`Run: ${run.join(", ")}.`);
  const sk = obj(m.skills), used = new Set<string>(), missing = new Set<string>();
  const take = (o: Record<string, unknown> | null) => { if (!o) return; for (const s of Array.isArray(o.used) ? o.used : []) if (typeof s === "string") used.add(s); for (const s of Array.isArray(o.missing) ? o.missing : []) if (typeof s === "string") missing.add(s); };
  if (sk && (Array.isArray(sk.used) || Array.isArray(sk.missing))) take(sk); else if (sk) for (const v of Object.values(sk)) take(obj(v));
  if (used.size) out.push(`Skills used: ${[...used].join(", ")}.`);
  if (missing.size) out.push(`Skills missing: ${[...missing].join(", ")}.`);
  if (typeof m.file === "string" && m.file) out.push(`File: ${m.file}${typeof m.sha === "string" && m.sha ? ` (${m.sha.slice(0, 12)})` : ""}.`);
  if (Array.isArray(m.failed) && m.failed.length) out.push(`Failed: ${m.failed.map(String).join(", ")}.`);
  return out;
}

/** The markdown without its "Top 3 …" section (shown as its own block above the report instead). */
export function withoutTop(md: string): string {
  const out: string[] = [];
  let skip = 0;
  for (const line of String(md || "").split("\n")) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h && skip && h[1].length <= skip) skip = 0;
    if (h && /^top\s*(3|three)\b/i.test(h[2].replace(/[*_`]/g, "").trim())) { skip = h[1].length; continue; }
    if (!skip) out.push(line);
  }
  return out.join("\n");
}

/** The body split before each "##" heading (the first part is whatever comes before the first one). */
const sectionsOf = (md: string): string[] => String(md || "").split(/\n(?=##\s)/);
const sectionName = (part: string) => plainMd(/^##\s+(.*)$/m.exec(part)?.[1] || "");

type Mode = { lean: boolean; tabs: boolean; keep: number; chars: number };
const FULL: Mode = { lean: false, tabs: true, keep: Infinity, chars: Infinity };

function buildHtml(r: MailReview, ctx: MailContext, mode: Mode): string {
  const c: Ctx = { origin: ctx.origin, lean: mode.lean }, p = ctx.project, kind = mailKind(r);
  const accent = PROJECT_COLOR[p?.color || ""] || (kind === "coaching" ? PROJECT_COLOR.life : PROJECT_COLOR.other);
  const v = verdictOf(r), url = reportUrl(r, ctx.origin), discuss = discussUrl(r, ctx.origin);
  const top = actionsOf(r);
  const stats = reportStats(r, ctx.previous), since = sinceOf(r, ctx.previous), allTabs = tabsOf(r), tabs = mode.tabs ? allTabs : [];
  const parts = sectionsOf(top.body);
  let bodyMd = parts.slice(0, mode.keep).join("\n");
  const left = parts.slice(mode.keep).map(sectionName).filter(Boolean);
  if (bodyMd.length > mode.chars) { const at = bodyMd.lastIndexOf("\n\n", mode.chars); bodyMd = bodyMd.slice(0, at > mode.chars / 2 ? at : mode.chars); }
  const cut = mode.keep < parts.length || mode.chars !== Infinity;
  const who = whoLabel(r, p), sameTitle = r.title.trim() === who || r.title.startsWith(`${who} ·`);

  const header = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>` +
    `<td style="font-size:12px;line-height:1.4;color:${C.ink3};padding:0 0 6px">` +
    `<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${accent};margin-right:6px"></span>${esc(kindLabel(r))} · ${esc(whenLabel(r))}</td>` +
    `<td align="right" style="padding:0 0 6px;white-space:nowrap">${v ? pill(v.label, v.tone) : ""}</td></tr></table>` +
    `<h1 style="margin:0 0 2px;font-size:24px;line-height:1.2;font-weight:800">${esc(who)}</h1>` +
    (!sameTitle ? `<div style="margin:0 0 8px;font-size:13px;color:${C.ink2}">${esc(r.title)}</div>` : "") +
    (r.headline ? `<p style="margin:8px 0 10px;font-size:16px;line-height:1.4;font-weight:600">${inline(r.headline, c)}</p>` : "") +
    statsHtml(stats) + (since ? sinceHtml(since, c) : "") +
    `<div style="padding:10px 0 0">${button(url, "Open on the site", true)}${button(discuss, "Discuss or adjust with Claude", false)}</div>`;

  // Advisor notes: the tab's name is the section, its verdict and headline under it, its own headings one level down.
  const tabsHtml = tabs.map((t) => { const tv = t.verdict && VERDICT[t.verdict]; return `<h2 style="${H[2]}">${esc(t.label)}${tv ? ` ${pill(tv.label, tv.tone)}` : ""}</h2>` +
    (t.headline ? `<p style="${P};font-weight:600">${inline(t.headline, c)}</p>` : "") + mdToHtml(t.body_md, c, 1); }).join("");
  const moreOnSite = !mode.tabs && allTabs.length
    ? `<p style="${P}">The full notes from ${esc(allTabs.map((t) => t.label).join(", "))} are on the site. <a href="${esc(url)}" style="${LINK}">Read them there</a>.</p>` : "";
  const cutNote = cut ? `<p style="${P}"><em>The rest of this report is on the site${left.length ? `: ${esc(left.join(", "))}` : ""}.</em> <a href="${esc(url)}" style="${LINK}">Read it all</a>.</p>` : "";
  const about = aboutOf(r, allTabs);

  const footer = `<tr><td style="padding:4px 8px 32px;font-size:12px;line-height:1.55;color:${C.ink3}">` +
    `<div style="padding:0 0 10px">${button(url, "Open on the site", true)}${button(discuss, "Discuss or adjust with Claude", false)}</div>` +
    `On the site you can mark it read, push its proposed tasks to the checklist, or write under it: Claude reads the report and your note and answers there.<br>` +
    `You get this email because report emails are on in your Jarvis Central. To stop them, run <strong>stopReports</strong> in your Apps Script project; to choose which reports are sent, set <strong>mail.types</strong> in jarvis.config.json and run <strong>node scripts/setup.mjs mail-types</strong>.` +
    `</td></tr>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(mailSubject(r, p))}</title></head>` +
    `<body style="margin:0;padding:0;background:${C.ground};font-family:${FONT};color:${C.ink};-webkit-text-size-adjust:100%">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(clip(r.headline || r.title, 140))}</div>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${C.ground}"><tr><td align="center" style="padding:20px 6px">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;font-family:${FONT}">` +
    `<tr><td style="padding:0 8px 10px;font-family:${MONO};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${C.ink3}">Jarvis Central · new report</td></tr>` +
    card(header, accent) +
    (top.entries.length || top.rest.length ? card(topHtml(top, accent, c)) : "") +
    (advisorsHtml(allTabs, c) ? card(advisorsHtml(allTabs, c)) : "") +
    card(sectionLabel("The report") + mdToHtml(bodyMd, c, 0, true) + cutNote + tabsHtml + moreOnSite +
      (about.length ? `<div style="margin:12px 0 4px;padding-top:8px;border-top:1px solid ${C.line2}">${small(about.map(esc).join("<br>"))}</div>` : "")) +
    footer + `</table></td></tr></table></body></html>`;
}

export const reportUrl = (r: Pick<MailReview, "id">, origin: string) => `${origin}/reviews?id=${encodeURIComponent(r.id)}`;
/** The review page's discussion box (components/Thread.tsx gives its textarea this id). */
export const discussUrl = (r: Pick<MailReview, "id">, origin: string) => `${reportUrl(r, origin)}#thread-${encodeURIComponent(r.id)}`;

function buildText(r: MailReview, ctx: MailContext): string {
  const c: Ctx = { origin: ctx.origin }, v = verdictOf(r);
  const L = [`${whoLabel(r, ctx.project)} · ${kindLabel(r)} · ${whenLabel(r)}${v ? ` · ${v.label}` : ""}`, r.title];
  if (r.headline) L.push("", r.headline);
  const stats = reportStats(r, ctx.previous);
  for (const g of stats) L.push("", `${g.title ? g.title + ": " : ""}${g.stats.map((s) => `${s.label} ${s.value}${s.delta && !/^same/.test(s.delta.text) ? ` (${s.delta.text.replace(/ \(was /, ", was ").replace(/\)$/, "")})` : ""}`).join(" · ")}`);
  const since = sinceOf(r, ctx.previous);
  if (since) L.push("", since.label.toUpperCase(), ...[since.verdict, since.then ? `Then: ${mdToText(since.then, c)}` : ""].filter((x): x is string => !!x));
  const top = actionsOf(r);
  if (top.entries.length) L.push("", top.label.toUpperCase(), ...top.entries.flatMap((e, i) => [`${i + 1}. ${mdToText(e.text, c).replace(/\n/g, "\n   ")}`, ...(e.note ? [`   ${mdToText(e.note, c)}`] : []), ...(e.p ? [e.p.detail && `   ${mdToText(e.p.detail, c)}`, proposalFacts(e.p) && `   ${proposalFacts(e.p)}`].filter((x): x is string => !!x) : [])]));
  if (top.rest.length) L.push("", top.entries.length ? "ALSO PROPOSED" : "PROPOSED TASKS", ...top.rest.map((p) => `- ${p.title}${p.detail ? `: ${mdToText(p.detail, c)}` : ""}${proposalFacts(p) ? ` (${proposalFacts(p)})` : ""}`));
  const tabs = tabsOf(r);
  if (tabs.some((t) => t.verdict || t.headline)) L.push("", "EACH ADVISOR IN ONE LINE", ...tabs.filter((t) => t.verdict || t.headline).map((t) => `- ${t.label}${t.verdict && VERDICT[t.verdict] ? ` (${VERDICT[t.verdict].label})` : ""}: ${mdToText(t.headline, c)}`));
  L.push("", "THE REPORT", "", mdToText(top.body, c));
  for (const t of tabs) L.push("", `${t.label.toUpperCase()}${t.verdict && VERDICT[t.verdict] ? ` · ${VERDICT[t.verdict].label}` : ""}`, ...(t.headline ? [mdToText(t.headline, c)] : []), "", mdToText(t.body_md, c));
  const about = aboutOf(r, tabs);
  if (about.length) L.push("", ...about);
  L.push("", `Open on the site: ${reportUrl(r, ctx.origin)}`, `Discuss or adjust with Claude: ${discussUrl(r, ctx.origin)}`, "",
    "To stop these emails, run stopReports in your Apps Script project.");
  return L.join("\n");
}

/**
 * One report → one email: subject, HTML (within Gmail's size before clipping) and plain text (always the whole report).
 * Too long for Gmail: first inline code drops its background, then the advisor notes stay on the site (their one-line verdicts stay), then the body keeps as
 * many whole "##" sections as fit and names the ones left out, and only a single huge section is cut mid-way.
 */
export function renderReportMail(r: MailReview, ctx: MailContext): RenderedMail {
  const fits = (m: Mode) => buildHtml(r, ctx, m).length <= HTML_BUDGET;
  let mode: Mode = FULL;
  if (!fits(mode)) mode = { ...FULL, lean: true };
  if (!fits(mode)) mode = { ...mode, tabs: false };
  if (!fits(mode)) {
    const n = sectionsOf(r.body_md).length;
    let lo = 1, hi = n; // the most sections that fit, at least one
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits({ ...mode, keep: mid })) lo = mid; else hi = mid - 1; }
    mode = { ...mode, keep: lo };
    if (!fits(mode)) for (const chars of [30_000, 20_000, 12_000, 6_000]) { mode = { ...mode, chars }; if (fits(mode)) break; }
  }
  return { id: r.id, subject: mailSubject(r, ctx.project), html: buildHtml(r, ctx, mode), text: buildText(r, ctx), url: reportUrl(r, ctx.origin) };
}

/**
 * The test email `installReports` and `testReports` send (GET /api/mail/test): the newest report, subject marked
 * "[Test]", never marked as emailed. With no report on the site yet, a short note that proves Gmail works.
 */
export function renderTestMail(r: MailReview | null, ctx: MailContext): RenderedMail {
  if (r) { const m = renderReportMail(r, ctx); return { ...m, subject: clip(`[Test] ${m.subject}`, 160) }; }
  const site = ctx.origin;
  const lines = ["Report emails are on.", "There is no report on your Jarvis Central yet. The first one arrives here within 15 minutes of reaching the site."];
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:${C.ground};font-family:${FONT};color:${C.ink}">`
    + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:640px;background:${C.surface};border:1px solid ${C.line};border-radius:8px"><tr><td style="padding:24px">`
    + `<p style="margin:0 0 12px;font-size:16px;font-weight:600">${esc(lines[0])}</p><p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:${C.ink2}">${esc(lines[1])}</p>`
    + `${button(site, "Open Jarvis Central", true)}</td></tr></table></body></html>`;
  return { id: "test", subject: "[Test] Jarvis Central · Report emails are on", html, text: [...lines, "", `Open Jarvis Central: ${site}`].join("\n"), url: site };
}
