import { NextResponse, type NextRequest } from "next/server";
import { getProjects, logActivity, markMailed, reportsToMail } from "@/lib/data";
import { bearerOk } from "@/lib/bearer";
import { cleanIds } from "@/lib/inbox";
import { mailKinds, renderReportMail, shouldMail } from "@/lib/reportMail";
import { BODY_LIMIT, clientIp, readCapped } from "@/lib/request";

// Report emails, for the owner's own Google Apps Script (google/Mail.template.gs). Its token (JARVIS_MAIL_TOKEN) can
// read the reports not emailed yet and mark them emailed, nothing else. It is separate from the calendar token (that
// one travels in the Apple subscription URL, so it must never open report text) and from the agent token.
// No JARVIS_MAIL_TOKEN on the host = every request is refused, like the calendar API.
const J = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { "cache-control": "no-store" } });
const ok = (req: NextRequest) => bearerOk(req.headers.get("authorization"), process.env.JARVIS_MAIL_TOKEN);
/** A wrong or missing mail token: recorded in the host's logs with the caller's address, never the token. */
const rejected = (req: NextRequest, what: string) => console.warn(`mail api: rejected token, ip ${clientIp(req.headers)}, ${what}`);
const MAX_PER_CALL = 10;

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  if (!ok(req)) { rejected(req, "GET"); return J({ error: "Unauthorized" }, 401); }
  if ((await ctx.params).path.join("/") !== "reports") return J({ error: "Not found" }, 404);
  const raw = req.nextUrl.searchParams.get("since") || "";
  const t = Date.parse(raw);
  if (!raw || Number.isNaN(t)) return J({ error: "since must be an ISO date-time (the time report emails were switched on)" }, 400);
  const kinds = mailKinds(process.env.JARVIS_MAIL_TYPES);
  if (!kinds.size) return J({ reports: [], more: false });
  const now = new Date();
  const [rows, projects] = await Promise.all([reportsToMail(new Date(t).toISOString()), getProjects(true)]);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const due = rows.filter((r) => shouldMail(r, kinds, now));
  const origin = req.nextUrl.origin;
  const reports = due.slice(0, MAX_PER_CALL).map((r) => renderReportMail(r, { origin, project: r.project_id ? byId.get(r.project_id) || null : null }));
  return J({ reports, more: due.length > MAX_PER_CALL });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  if (!ok(req)) { rejected(req, "POST"); return J({ error: "Unauthorized" }, 401); }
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
