// Small request helpers shared by the API routes. Pure (web standard objects only), so they are unit-tested.

/** Largest request body each route reads. The agent limit leaves room for an economics model (ECONOMICS_MAX_BYTES). */
export const BODY_LIMIT = { login: 16 * 1024, calendar: 16 * 1024, mail: 16 * 1024, agent: 4 * 1024 * 1024 } as const;

/**
 * The request body, or null when it is larger than `max` bytes (answer 413). A declared Content-Length over the
 * limit is refused without reading; a body with no (or a wrong) length is read only up to the limit.
 */
export async function readCapped(req: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** Parse bytes read with readCapped as the form they were sent as (urlencoded or multipart). null = not a form. */
export async function formFrom(bytes: Uint8Array<ArrayBuffer>, contentType: string | null): Promise<FormData | null> {
  if (!contentType) return null;
  try { return await new Response(bytes, { headers: { "content-type": contentType } }).formData(); } catch { return null; }
}

/** The caller's address as the host reports it (first hop of x-forwarded-for), or "unknown". */
export const clientIp = (h: Headers): string => (h.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 64) || "unknown";
