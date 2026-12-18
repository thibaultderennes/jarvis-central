import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, newSessionValue, verifyPassword, verifyTotp } from "@/lib/auth";
import { sql } from "@/lib/db";
import { logActivity } from "@/lib/data";
import { sessionEpoch } from "@/lib/sessionEpoch";
import { BODY_LIMIT, clientIp, formFrom, readCapped } from "@/lib/request";
import { reserveAttempt, WINDOW_MIN, type AttemptStore } from "@/lib/loginGate";

// login_attempts rows, one per attempt (lib/loginGate.ts has the rule).
const attempts: AttemptStore = {
  open: async (ip) => String((await sql()`insert into login_attempts (ip, ok) values (${ip}, false) returning id`)[0].id),
  otherFails: async (ip, id, windowMin) =>
    (await sql()`select count(*)::int as n from login_attempts where ip = ${ip} and not ok and id <> ${id} and at > now() - (${windowMin} || ' minutes')::interval`)[0].n,
  drop: async (id) => { await sql()`delete from login_attempts where id = ${id}`; },
  markOk: async (id) => { await sql()`update login_attempts set ok = true where id = ${id}`; },
};

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  let sameSite = !origin;
  try { sameSite = sameSite || new URL(origin!).host === req.nextUrl.host; } catch {} // a malformed Origin is a bad origin, not a 500
  if (!sameSite) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const ip = clientIp(req.headers);

  const bytes = await readCapped(req, BODY_LIMIT.login);
  if (!bytes) return NextResponse.json({ error: "Request too large." }, { status: 413 });
  const form = await formFrom(bytes, req.headers.get("content-type"));
  if (!form) return NextResponse.json({ error: "Bad request." }, { status: 400 });

  const attempt = await reserveAttempt(attempts, ip);
  if (attempt.locked) {
    console.warn(`login: locked out, ip ${ip}`); // host logs only: a locked-out caller must not be able to add rows
    return NextResponse.json({ error: `Too many attempts. Try again in ${WINDOW_MIN} minutes.` }, { status: 429 });
  }

  const pw = String(form.get("password") || ""), code = String(form.get("code") || "").replace(/\s/g, "");
  // Check both every time so a wrong code doesn't reveal whether the password was right.
  const okPw = verifyPassword(pw, process.env.JARVIS_PASSWORD_HASH);
  const okCode = verifyTotp(code, process.env.JARVIS_TOTP_SECRET);
  if (!okPw || !okCode) return NextResponse.json({ error: "That password and code don't match." }, { status: 401 });
  await attempts.markOk(attempt.id);

  const s = newSessionValue(await sessionEpoch());
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, s.value, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: s.maxAge });
  await logActivity("login", "/login");
  return res;
}
