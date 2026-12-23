import { NextResponse, type NextRequest } from "next/server";
import { getProjects, kvGet, logActivity, markMailed, newestReports, previousReport, reportsToMail, type Review } from "@/lib/data";
import { bearerHashOk, bearerOk } from "@/lib/bearer";
import { cleanIds } from "@/lib/inbox";
import { COMPARED_KINDS, effectiveMailKinds, MAIL_TOKEN_HASH_KEY, MAIL_TYPES_KEY, mailKind, renderReportMail, renderTestMail, shouldMail } from "@/lib/reportMail";
import { BODY_LIMIT, clientIp, readCapped } from "@/lib/request";

// Report emails, for the owner's own Google Apps Script (google/Mail.template.gs). Its token can read the reports
// not emailed yet (and a test copy of the newest one) and mark them emailed, nothing else. It is separate from the
// calendar token (that one travels in the Apple subscription URL, so it must never open report text) and from the
// agent token. The site keeps only the token's SHA-256 (kv mail.token_hash, registered by `setup.mjs mail` through
// the agent API); JARVIS_MAIL_TOKEN on the host is still accepted. Neither set = every request is refused.
const J = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { "cache-control": "no-store" } });
async function ok(req: NextRequest): Promise<boolean> {
  const h = req.headers.get("authorization");
  if (bearerOk(h, process.env.JARVIS_MAIL_TOKEN)) return true;
  // Only a well-formed bearer costs a database read.
  if (!h || !/^Bearer [a-f0-9]{64}$/.test(h)) return false;
  const stored = (await kvGet<{ hash?: string }>(MAIL_TOKEN_HASH_KEY))?.value;
  return bearerHashOk(h, stored?.hash);
}
/** A wrong or missing mail token: recorded in the host's logs with the caller's address, never the token. */
const rejected = (req: NextRequest, what: string) => console.warn(`mail api: rejected token, ip ${clientIp(req.headers)}, ${what}`);
const MAX_PER_CALL = 10;
/** The report before this one, for "since last week" (only for the kinds whose numbers are compared). */
const before = (r: Review | null) => (r && COMPARED_KINDS.has(mailKind(r)) ? previousReport(r) : Promise.resolve(null));
const kinds = async () => effectiveMailKinds((await kvGet(MAIL_TYPES_KEY))?.value, process.env.JARVIS_MAIL_TYPES);

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  if (!(await ok(req))) { rejected(req, "GET"); return J({ error: "Unauthorized" }, 401); }
  const path = (await ctx.params).path.join("/");
  const origin = req.nextUrl.origin;
  const projectOf = async () => {
    const byId = new Map((await getProjects(true)).map((p) => [p.id, p]));
    return (r: Review) => (r.project_id ? byId.get(r.project_id) || null : null);
  };
  if (path === "test") {
    // The newest report of a kind that is mailed (else the newest of any kind), never marked as emailed.
    const [rows, k] = await Promise.all([newestReports(), kinds()]);
    const r = rows.find((x) => k.has(mailKind(x))) || rows[0] || null;
    const [proj, previous] = await Promise.all([projectOf(), before(r)]);
    return J({ report: renderTestMail(r, { origin, project: r ? proj(r) : null, previous }) });
  }
  if (path !== "reports") return J({ error: "Not found" }, 404);
  const raw = req.nextUrl.searchParams.get("since") || "";
  const t = Date.parse(raw);
  if (!raw || Number.isNaN(t)) return J({ error: "since must be an ISO date-time (the time report emails were switched on)" }, 400);
  const k = await kinds();
  if (!k.size) return J({ reports: [], more: false });
  const now = new Date();
  const rows = await reportsToMail(new Date(t).toISOString());
  const due = rows.filter((r) => shouldMail(r, k, now));
  const proj = await projectOf();
  const batch = due.slice(0, MAX_PER_CALL);
  const prev = await Promise.all(batch.map(before));
  const reports = batch.map((r, i) => renderReportMail(r, { origin, project: proj(r), previous: prev[i] }));
  return J({ reports, more: due.length > MAX_PER_CALL });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  if (!(await ok(req))) { rejected(req, "POST"); return J({ error: "Unauthorized" }, 401); }
  if ((await ctx.params).path.join("/") !== "sent") return J({ error: "Not found" }, 404);
  const bytes = await readCapped(req, BODY_LIMIT.mail);
  if (!bytes) return J({ error: "Body too large" }, 413);
  let b: Record<string, unknown> = {};
  try { const v = JSON.parse(new TextDecoder().decode(bytes)); if (v && typeof v === "object") b = v; } catch {}
  const ids = cleanIds(b.ids);
  if (!ids.length) return J({ error: "ids must be a list of report ids" }, 400);
  const marked = await markMailed(ids);
  if (marked.length) await logActivity("mail_sent", null, { count: marked.length });
  return J({ marked });
}
