import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time string compare (different lengths are unequal without leaking where they differ). */
export function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
/** The agent API's check: `Authorization: Bearer <token>`, and a configured token of at least 32 characters. */
export function bearerOk(header: string | null, token: string | undefined): boolean {
  const h = header || "";
  if (!token || token.length < 32 || !h.startsWith("Bearer ")) return false;
  return safeEq(h.slice(7), token);
}

/** SHA-256 of a token, lower-case hex: what the site stores for a token it never sees (the report-mail token). */
export const sha256Hex = (s: string): string => createHash("sha256").update(s).digest("hex");
export const isSha256Hex = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
/**
 * `Authorization: Bearer <token>` whose SHA-256 equals `storedHash` (constant-time). The token itself must be at
 * least 32 characters, and a missing or malformed stored hash refuses everything.
 */
export function bearerHashOk(header: string | null, storedHash: unknown): boolean {
  const h = header || "";
  if (!isSha256Hex(storedHash) || !h.startsWith("Bearer ") || h.length - 7 < 32) return false;
  return safeEq(sha256Hex(h.slice(7)), storedHash);
}
