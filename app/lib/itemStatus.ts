// Pure item-status helpers. Client components import from here, never from lib/data.ts (which reaches the database).
/** Open = still to be worked on. Done and cancelled items are closed: out of every count, deadline and load. */
export const isOpen = (i: { status: string }) => i.status === "todo" || i.status === "doing";
export const isClosed = (i: { status: string }) => !isOpen(i);

/** Every status an item can have. */
export const ITEM_STATUSES = ["todo", "doing", "done", "cancelled"] as const;
/** Who an item is for: "founder" is the owner (UI copy says "you"). Null or "" = unassigned. */
export const ITEM_OWNERS = ["founder", "claude", "both"] as const;
/** Upper bounds on the text of an item written through the agent API (the site's own forms cut at the same or less). */
export const ITEM_LIMITS = { id: 120, title: 300, section: 80, detail: 20_000, note: 5_000 } as const;

const isDay = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + "T00:00:00Z"));
const tooLong = (v: unknown, max: number) => v !== undefined && v !== null && (typeof v !== "string" || v.length > max);

/**
 * Why an item from the agent API (POST items, POST import) can't be stored, or null. Pure. `full` (import) also checks
 * the fields a new item gets by default elsewhere: its id and status.
 */
export function itemInputError(i: Record<string, unknown> | null | undefined, { full = false } = {}): string | null {
  if (!i || typeof i !== "object" || Array.isArray(i)) return "an item must be an object";
  for (const k of ["project_id", "section", "title", ...(full ? ["id"] : [])])
    if (typeof i[k] !== "string" || !(i[k] as string).trim()) return `${k} is required`;
  if (tooLong(i.project_id, ITEM_LIMITS.id) || tooLong(i.id, ITEM_LIMITS.id)) return `project_id and id are at most ${ITEM_LIMITS.id} characters`;
  if (tooLong(i.title, ITEM_LIMITS.title)) return `title is at most ${ITEM_LIMITS.title} characters`;
  if (tooLong(i.section, ITEM_LIMITS.section)) return `section is at most ${ITEM_LIMITS.section} characters`;
  if (tooLong(i.detail, ITEM_LIMITS.detail)) return `detail is at most ${ITEM_LIMITS.detail} characters`;
  if (tooLong(i.note, ITEM_LIMITS.note)) return `note is at most ${ITEM_LIMITS.note} characters`;
  if (i.owner !== undefined && i.owner !== null && i.owner !== "" && !(ITEM_OWNERS as readonly unknown[]).includes(i.owner)) return `owner must be one of ${ITEM_OWNERS.join(", ")} (or empty)`;
  if (i.status !== undefined && !(ITEM_STATUSES as readonly unknown[]).includes(i.status)) return `status must be one of ${ITEM_STATUSES.join(", ")}`;
  if (i.due !== undefined && i.due !== null && i.due !== "" && !isDay(i.due)) return "due must be YYYY-MM-DD";
  for (const k of ["created_at", "updated_at", "done_at"]) if (i[k] !== undefined && i[k] !== null && (typeof i[k] !== "string" || isNaN(Date.parse(i[k] as string)))) return `${k} must be an ISO date`;
  if (i.sort !== undefined && i.sort !== null && !Number.isFinite(i.sort)) return "sort must be a number";
  return null;
}
