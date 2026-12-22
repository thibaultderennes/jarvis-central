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
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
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
const humanKey = (k: string) => { const s = k.replace(/[_.-]+/g, " ").trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
const fmtValue = (n: number) => (Number.isInteger(n) ? fmtInt(n) : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));

/* ---------- headline numbers (only what the report's meta carries) ---------- */

export type Stat = { label: string; value: string; tone?: Tone };
export type StatGroup = { title?: string; stats: Stat[] };

export function reportStats(r: Pick<MailReview, "type" | "title" | "meta">): StatGroup[] {
  const m = r.meta || {}, kind = mailKind(r), out: StatGroup[] = [];
  const add = (stats: (Stat | null)[], title?: string) => { const s = stats.filter((x): x is Stat => !!x); if (s.length) out.push({ title, stats: s }); };
  const n = (key: string, label: string, tone?: (v: number) => Tone | undefined): Stat | null => { const v = num(m[key]); return v == null ? null : { label, value: fmtInt(v), tone: tone?.(v) }; };
  const cost = num(m.cost_usd);
  const costStat = cost == null ? null : { label: "Run cost", value: fmtMoney(cost), tone: "muted" as Tone };
  const len = (key: string, label: string, tone?: Tone): Stat | null => (Array.isArray(m[key]) ? { label, value: fmtInt((m[key] as unknown[]).length), tone } : null);

  if (kind === "project" || kind === "routine-trial") {
    const active = num(m.active_minutes);
    add([
      n("done", "Items done", (v) => (v > 0 ? "good" : undefined)),
      n("slipped", "Slipped", (v) => (v > 0 ? "warn" : undefined)),
      n("overdue", "Overdue", (v) => (v > 0 ? "bad" : undefined)),
      n("commits", "Commits"),
      num(m.prs_merged) != null ? { label: "PRs merged", value: `${fmtInt(num(m.prs_merged)!)}${num(m.prs) != null ? ` / ${fmtInt(num(m.prs)!)}` : ""}` } : n("prs", "PRs"),
      n("sessions", "Claude sessions"),
      active == null ? null : { label: "Active time", value: fmtMinutes(active) },
    ]);
    const metrics = m.metrics && typeof m.metrics === "object" ? Object.entries(m.metrics as Record<string, unknown>).filter(([, v]) => num(v) != null).slice(0, 6) : [];
    add(metrics.map(([k, v]) => ({ label: humanKey(k), value: fmtValue(v as number) })), "Product numbers");
    const ft = m.follow_through && typeof m.follow_through === "object" ? (m.follow_through as Record<string, unknown>) : null;
    if (ft) add(([["done", "Done", "good"], ["started", "Started", "info"], ["ignored", "Ignored", "warn"], ["rejected", "Rejected", "muted"], ["open", "Open", undefined]] as [string, string, Tone | undefined][])
      .map(([k, label, tone]) => (num(ft[k]) ? { label, value: fmtInt(num(ft[k])!), tone } : null)), "Last week's Top 3");
  } else if (kind === "recap") {
    add([len("failed", "Reviews that failed", Array.isArray(m.failed) && m.failed.length ? "bad" : undefined)]);
  } else if (kind === "coaching") {
    add([n("messages", "Messages"), n("sessions", "Sessions")]);
  } else if (kind === "jarvis") {
    add([n("page_views", "Page views"), n("clicks", "Clicks"), n("messages", "Inbox messages"), n("events", "Site actions")]);
  } else if (kind === "security") {
    const c = m.counts && typeof m.counts === "object" ? (m.counts as Record<string, unknown>) : null;
    if (c) add(([["critical", "Critical", "bad"], ["high", "High", "bad"], ["medium", "Medium", "warn"], ["low", "Low", "muted"]] as [string, string, Tone][])
      .map(([k, label, tone]) => (num(c[k]) == null ? null : { label, value: fmtInt(num(c[k])!), tone: num(c[k])! > 0 ? tone : undefined })), "Findings");
  } else if (kind === "screening") {
    const c = m.counts && typeof m.counts === "object" ? (m.counts as Record<string, unknown>) : null;
    if (c) add(([["fail", "Fail", "bad"], ["warn", "Warn", "warn"], ["pass", "Pass", "good"], ["na", "N/a", "muted"], ["live", "Check live", "info"]] as [string, string, Tone][])
      .map(([k, label, tone]) => (num(c[k]) ? { label, value: fmtInt(num(c[k])!), tone } : null)), "Checks");
    add([len("added", "Added to the checklist")]);
  } else if (kind === "analysis") {
    const nums = m.numbers && typeof m.numbers === "object" ? Object.entries(m.numbers as Record<string, unknown>).filter(([, v]) => num(v) != null).slice(0, 9) : [];
    add(nums.map(([k, v]) => ({ label: humanKey(k), value: fmtValue(v as number) })));
  } else if (kind === "plan" || kind === "setup") {
    add([len("added", "Added to the checklist"), len("ticked", "Ticked done", "good"), len("flagged", "Flagged", "warn"), len("written", "Files written")]);
  }
  // The run's cost goes last, in the first group, so it never leads.
  if (costStat) { if (out.length) out[0].stats.push(costStat); else out.push({ stats: [costStat] }); }
  return out;
}

/* ---------- a small, safe markdown → HTML converter (headings, lists, tables, quotes, code, links) ---------- */

type Ctx = { origin: string };
const P = `margin:0 0 12px;font-size:15px;line-height:1.6;color:${C.ink}`;
const H: Record<number, string> = {
  1: `margin:24px 0 8px;font-size:20px;line-height:1.3;font-weight:800;color:${C.ink}`,
  2: `margin:24px 0 8px;padding-top:16px;border-top:1px solid ${C.line2};font-size:17px;line-height:1.35;font-weight:700;color:${C.ink}`,
  3: `margin:20px 0 8px;font-size:15px;line-height:1.4;font-weight:700;color:${C.ink}`,
  4: `margin:16px 0 4px;font-size:14px;line-height:1.4;font-weight:700;color:${C.ink2}`,
};
const LINK = `color:${C.doing};text-decoration:underline`;
const CODE = `font-family:${MONO};font-size:13px;background:${C.surface2};border:1px solid ${C.line2};border-radius:4px;padding:0 4px`;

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
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code style="${CODE}">${esc(c)}</code>`));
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
    return `<${tag} style="margin:${depth ? "4px" : "0 0 12px"};padding-left:24px;color:${C.ink}">${nodes.map((n) =>
      `<li style="margin:0 0 4px;font-size:15px;line-height:1.55">${box(inline(n.text, ctx))}${n.kids.length ? list(n.kids, depth + 1) : ""}</li>`).join("")}</${tag}>`;
  };
  return list(roots, 0);
}

function renderTable(rows: string[][], ctx: Ctx): string {
  const [head, ...body] = rows;
  const th = `padding:8px;border-bottom:2px solid ${C.line};text-align:left;font-family:${MONO};font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:${C.ink3};font-weight:600`;
  const td = `padding:8px;border-bottom:1px solid ${C.line2};font-size:14px;line-height:1.45;color:${C.ink};vertical-align:top`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;margin:0 0 16px">` +
    `<tr>${head.map((h) => `<th style="${th}">${inline(h, ctx)}</th>`).join("")}</tr>` +
    body.map((r) => `<tr>${head.map((_, i) => `<td style="${td}">${inline(r[i] || "", ctx)}</td>`).join("")}</tr>`).join("") + `</table>`;
}

/** Markdown → email-safe HTML. Unknown HTML in the source is shown as text, never as tags. */
export function mdToHtml(md: string, ctx: Ctx, shift = 0): string {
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
      out.push(`<pre style="margin:0 0 12px;padding:12px;background:${C.surface2};border:1px solid ${C.line2};border-radius:6px;font-family:${MONO};font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;color:${C.ink}">${esc(buf.join("\n"))}</pre>`);
      continue;
    }
    // <details><summary>X</summary> (screenings fold their passed checks): the summary becomes a small heading
    const sum = /<summary>([\s\S]*?)<\/summary>/i.exec(l);
    if (/^\s*<\/?(details|summary)\b/i.test(l)) { if (sum) out.push(`<h4 style="${H[4]}">${inline(sum[1], ctx)}</h4>`); i++; continue; }
    const h = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) { const lv = Math.min(h[1].length + shift, 4); out.push(`<h${lv} style="${H[lv]}">${inline(h[2], ctx)}</h${lv}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push(`<hr style="border:0;border-top:1px solid ${C.line2};margin:16px 0">`); i++; continue; }
    if (l.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const rows = [cells(l)]; i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(renderTable(rows, ctx)); continue;
    }
    if (/^\s*>/.test(l)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<div style="margin:0 0 12px;padding:8px 12px;border-left:4px solid ${C.line};background:${C.surface2};color:${C.ink2}">${mdToHtml(buf.join("\n"), ctx).replace(/margin:0 0 12px;/g, "margin:0 0 4px;")}</div>`);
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
    while (i < lines.length && lines[i].trim() && !(buf.length && isBlockStart(lines[i], lines[i + 1]))) buf.push(lines[i++].trim());
    out.push(`<p style="${P}">${buf.map((b) => inline(b, ctx)).join("<br>")}</p>`);
  }
  return out.join("\n");
}

/** Markdown → readable plain text for the email's text part: links spelled out, markers removed. */
export function mdToText(md: string, ctx: Ctx): string {
  return String(md || "").replace(/\r\n?/g, "\n")
    .replace(/^\s*<\/?details>\s*$/gim, "").replace(/<summary>([\s\S]*?)<\/summary>/gi, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => { const h = safeHref(u, ctx); return h ? `${t} (${h})` : t; })
    .replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1").replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n").trim();
}

/* ---------- the email ---------- */

export type RenderedMail = { id: string; subject: string; html: string; text: string; url: string };
export type MailContext = { origin: string; project?: MailProject | null };
/** Gmail clips a message over ~102 KB behind "View entire message": stay under it. */
export const HTML_BUDGET = 95_000;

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
const verdictOf = (r: MailReview) => { const v = r.verdict || (typeof r.meta?.review_verdict === "string" ? r.meta.review_verdict : ""); return v && VERDICT[v] ? VERDICT[v] : null; };
const whenLabel = (r: MailReview): string => {
  const days = num(r.meta?.period_days);
  if (r.week_start) return days && days !== 7 ? `${days} days to ${fmtDay(r.week_start, true)}` : `Week of ${fmtDay(r.week_start, true)}`;
  const d = typeof r.meta?.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(r.meta.date) ? r.meta.date : r.created_at;
  return fmtDay(d, true);
};
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export function mailSubject(r: MailReview, p?: MailProject | null): string {
  const v = verdictOf(r), lead = (r.headline || r.title || "").replace(/\s+/g, " ").trim();
  return clip(`${v ? `[${v.label}] ` : ""}${whoLabel(r, p)} · ${kindLabel(r)}${lead ? ` · ${lead}` : ""}`, 160);
}

const pill = (label: string, tone: Tone) =>
  `<span style="display:inline-block;font-family:${MONO};font-size:11px;letter-spacing:.06em;text-transform:uppercase;font-weight:600;padding:2px 8px;border-radius:4px;color:${TONE[tone].fg};background:${TONE[tone].bg}">&#9679; ${esc(label)}</span>`;
const button = (href: string, label: string, primary: boolean) =>
  `<a href="${esc(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:12px 16px;border-radius:6px;font-size:14px;font-weight:600;text-decoration:none;${primary ? `background:${C.ink};color:#FFFFFF;border:1px solid ${C.ink}` : `background:${C.surface};color:${C.ink};border:1px solid ${C.line}`}">${esc(label)}</a>`;
const card = (inner: string, accent?: string) =>
  `<tr><td style="padding:0 0 16px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${C.surface};border:1px solid ${C.line};border-radius:8px;${accent ? `border-top:4px solid ${accent};` : ""}"><tr><td style="padding:24px 24px 12px">${inner}</td></tr></table></td></tr>`;
const sectionLabel = (t: string) => `<div style="margin:0 0 12px;font-family:${MONO};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${C.ink3};font-weight:600">${esc(t)}</div>`;

function statsHtml(groups: StatGroup[]): string {
  return groups.map((g) => {
    const rows: Stat[][] = [];
    for (let i = 0; i < g.stats.length; i += 3) rows.push(g.stats.slice(i, i + 3));
    return `${g.title ? `<div style="margin:12px 0 8px;font-size:12px;font-weight:600;color:${C.ink3}">${esc(g.title)}</div>` : ""}` +
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:separate;border-spacing:0 8px;margin:0 0 4px">` +
      rows.map((row) => `<tr>${row.map((s, j) => {
        const t = TONE[s.tone || "plain"];
        return `<td width="33%" style="width:33%;padding:12px;background:${t.bg};border-radius:6px;vertical-align:top${j ? ";border-left:8px solid #FFFFFF" : ""}">` +
          `<div style="font-family:${MONO};font-size:22px;line-height:1.2;font-weight:700;color:${t.fg}">${esc(s.value)}</div>` +
          `<div style="margin-top:4px;font-size:12px;line-height:1.3;color:${C.ink2}">${esc(s.label)}</div></td>`;
      }).join("")}${row.length < 3 ? `<td width="${33 * (3 - row.length)}%" colspan="${3 - row.length}"></td>` : ""}</tr>`).join("") + `</table>`;
  }).join("");
}

function topHtml(entries: string[], accent: string, ctx: Ctx): string {
  return sectionLabel("Top 3 for this week") + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">` +
    entries.map((e, i) => `<tr><td width="32" style="width:32px;vertical-align:top;padding:0 0 12px">` +
      `<div style="width:24px;height:24px;line-height:24px;border-radius:12px;background:${accent};color:#FFFFFF;text-align:center;font-family:${MONO};font-size:12px;font-weight:700">${i + 1}</div></td>` +
      `<td style="vertical-align:top;padding:0 0 12px;font-size:15px;line-height:1.55;color:${C.ink}">${inline(e, ctx)}</td></tr>`).join("") + `</table>`;
}

type Tab = { key: string; label: string; body_md: string };
const tabsOf = (r: MailReview): Tab[] =>
  Array.isArray(r.meta?.tabs) ? (r.meta!.tabs as unknown[]).filter((t): t is Tab => !!t && typeof t === "object" && typeof (t as Tab).body_md === "string" && !!(t as Tab).body_md.trim()).map((t) => ({ key: String(t.key || ""), label: String(t.label || t.key || "Notes"), body_md: t.body_md })) : [];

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

/** Cut markdown at a paragraph boundary near `max` characters. */
function cutMd(md: string, max: number): { md: string; cut: boolean } {
  if (md.length <= max) return { md, cut: false };
  const at = md.lastIndexOf("\n\n", max);
  return { md: md.slice(0, at > max / 2 ? at : max), cut: true };
}

function buildHtml(r: MailReview, ctx: MailContext, mode: { tabs: boolean; bodyMax: number }): string {
  const c: Ctx = { origin: ctx.origin }, p = ctx.project, kind = mailKind(r);
  const accent = PROJECT_COLOR[p?.color || ""] || (kind === "coaching" ? PROJECT_COLOR.life : PROJECT_COLOR.other);
  const v = verdictOf(r), url = reportUrl(r, ctx.origin), discuss = discussUrl(r, ctx.origin);
  const top = kind === "project" || kind === "routine-trial" || kind === "recap" ? topEntries(r.body_md).slice(0, 3) : [];
  const stats = reportStats(r), tabs = mode.tabs ? tabsOf(r) : [], allTabs = tabsOf(r);
  const body = cutMd(top.length ? withoutTop(r.body_md) : r.body_md, mode.bodyMax);
  const who = whoLabel(r, p), sameTitle = r.title.trim() === who || r.title.startsWith(`${who} ·`);

  const header = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>` +
    `<td style="font-size:12px;line-height:1.4;color:${C.ink3};padding:0 0 8px">` +
    `<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${accent};margin-right:8px"></span>${esc(kindLabel(r))} · ${esc(whenLabel(r))}</td>` +
    `<td align="right" style="padding:0 0 8px;white-space:nowrap">${v ? pill(v.label, v.tone) : ""}</td></tr></table>` +
    `<h1 style="margin:0 0 4px;font-size:26px;line-height:1.2;font-weight:800;color:${C.ink}">${esc(who)}</h1>` +
    (!sameTitle ? `<div style="margin:0 0 12px;font-size:14px;color:${C.ink2}">${esc(r.title)}</div>` : "") +
    (r.headline ? `<p style="margin:12px 0 16px;font-size:17px;line-height:1.45;font-weight:600;color:${C.ink}">${inline(r.headline, c)}</p>` : "") +
    statsHtml(stats) +
    `<div style="padding:12px 0 4px">${button(url, "Open on the site", true)}${button(discuss, "Discuss or adjust with Claude", false)}</div>`;

  // Advisor notes: the tab's name is the section, its own headings sit one level under it.
  const tabsHtml = tabs.map((t) => `<h2 style="${H[2]}">${esc(t.label)}</h2>${mdToHtml(t.body_md, c, 1)}`).join("");
  const moreOnSite = !mode.tabs && allTabs.length
    ? `<p style="${P}">Also on the site: the full notes from ${esc(allTabs.map((t) => t.label).join(", "))}. <a href="${esc(url)}" style="${LINK}">Read them there</a>.</p>` : "";
  const cutNote = body.cut ? `<p style="${P}"><em>The rest of this report is on the site.</em> <a href="${esc(url)}" style="${LINK}">Read it all</a>.</p>` : "";

  const footer = `<tr><td style="padding:8px 8px 32px;font-size:12px;line-height:1.6;color:${C.ink3}">` +
    `<div style="padding:0 0 12px">${button(url, "Open on the site", true)}${button(discuss, "Discuss or adjust with Claude", false)}</div>` +
    `On the site you can mark it read, push its proposed tasks to the checklist, or write under it: Claude reads the report and your note and answers there.<br>` +
    `You get this email because report emails are on in your Jarvis Central. To stop them, run <strong>stopReports</strong> in your Apps Script project; to choose which reports are sent, set <strong>mail.types</strong> in jarvis.config.json and run <strong>node scripts/setup.mjs mail-types</strong>.` +
    `</td></tr>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(mailSubject(r, p))}</title></head>` +
    `<body style="margin:0;padding:0;background:${C.ground};font-family:${FONT};color:${C.ink};-webkit-text-size-adjust:100%">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(clip(r.headline || r.title, 140))}</div>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${C.ground}"><tr><td align="center" style="padding:24px 8px">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;font-family:${FONT}">` +
    `<tr><td style="padding:0 8px 12px;font-family:${MONO};font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${C.ink3}">Jarvis Central · new report</td></tr>` +
    card(header, accent) +
    (top.length ? card(topHtml(top, accent, c)) : "") +
    card(sectionLabel("The report") + noLeadingRule(mdToHtml(body.md, c)) + cutNote + tabsHtml + moreOnSite) +
    footer + `</table></td></tr></table></body></html>`;
}

/** A report that opens on a "##" heading doesn't need the rule above it, right under the section label. */
const noLeadingRule = (html: string) => (html.startsWith(`<h2 style="${H[2]}"`) ? `<h2 style="${H[2].replace(/margin:24px 0 8px;padding-top:16px;border-top:1px solid #[0-9A-F]+;/, "margin:0 0 8px;")}"` + html.slice(`<h2 style="${H[2]}"`.length) : html);
export const reportUrl = (r: Pick<MailReview, "id">, origin: string) => `${origin}/reviews?id=${encodeURIComponent(r.id)}`;
/** The review page's discussion box (components/Thread.tsx gives its textarea this id). */
export const discussUrl = (r: Pick<MailReview, "id">, origin: string) => `${reportUrl(r, origin)}#thread-${encodeURIComponent(r.id)}`;

function buildText(r: MailReview, ctx: MailContext): string {
  const c: Ctx = { origin: ctx.origin }, v = verdictOf(r), kind = mailKind(r);
  const L = [`${whoLabel(r, ctx.project)} · ${kindLabel(r)} · ${whenLabel(r)}${v ? ` · ${v.label}` : ""}`, r.title];
  if (r.headline) L.push("", r.headline);
  for (const g of reportStats(r)) L.push("", `${g.title ? g.title + ": " : ""}${g.stats.map((s) => `${s.label} ${s.value}`).join(" · ")}`);
  const top = kind === "project" || kind === "routine-trial" || kind === "recap" ? topEntries(r.body_md).slice(0, 3) : [];
  if (top.length) L.push("", "TOP 3 FOR THIS WEEK", ...top.map((e, i) => `${i + 1}. ${mdToText(e, c)}`));
  L.push("", "THE REPORT", "", mdToText(top.length ? withoutTop(r.body_md) : r.body_md, c));
  for (const t of tabsOf(r)) L.push("", t.label.toUpperCase(), "", mdToText(t.body_md, c));
  L.push("", `Open on the site: ${reportUrl(r, ctx.origin)}`, `Discuss or adjust with Claude: ${discussUrl(r, ctx.origin)}`, "",
    "To stop these emails, run stopReports in your Apps Script project.");
  return L.join("\n");
}

/** One report → one email: subject, HTML (within Gmail's size before clipping) and plain text. */
export function renderReportMail(r: MailReview, ctx: MailContext): RenderedMail {
  let html = buildHtml(r, ctx, { tabs: true, bodyMax: Infinity });
  if (html.length > HTML_BUDGET) html = buildHtml(r, ctx, { tabs: false, bodyMax: Infinity });
  if (html.length > HTML_BUDGET) html = buildHtml(r, ctx, { tabs: false, bodyMax: 30_000 });
  return { id: r.id, subject: mailSubject(r, ctx.project), html, text: buildText(r, ctx), url: reportUrl(r, ctx.origin) };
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
