// Meetings read from the calendar feeds (lib/calendar.ts). Pure: no imports, so `npm test` loads it.

export type JoinLink = { url: string; service: string };

/**
 * The only hosts a join link may point at. Calendar text is written by whoever sent the invite, so anything else
 * (another site, http, a look-alike domain, a link with a username in it) never becomes a link on the page.
 */
const HOSTS: [RegExp, string][] = [
  [/^meet\.google\.com$/, "Meet"],
  [/^(?:[a-z0-9-]+\.)*zoom\.us$/, "Zoom"],
  [/^teams\.(?:microsoft|live)\.com$/, "Teams"],
  [/^(?:[a-z0-9-]+\.)*webex\.com$/, "Webex"],
  [/^whereby\.com$/, "Whereby"],
];
const MAX_TEXT = 20_000, MAX_URL = 2048;

/** The meeting link in one https URL, or null when it isn't a plain https link to a known meeting host. */
export function meetingLink(raw: string): JoinLink | null {
  if (raw.length > MAX_URL) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const hit = HOSTS.find(([re]) => re.test(host));
  if (!hit || u.pathname === "/") return null;
  return { url: u.href, service: hit[1] };
}

/**
 * The first join link found in an event's texts, read in the order given (URL, then LOCATION, then DESCRIPTION).
 * Descriptions are often HTML, so links end at quotes and angle brackets and `&amp;` is read as `&`.
 */
export function joinLink(...texts: (string | null | undefined)[]): JoinLink | null {
  for (const t of texts) {
    if (!t || typeof t !== "string") continue;
    for (const m of t.slice(0, MAX_TEXT).replace(/&amp;/gi, "&").matchAll(/https:\/\/[^\s<>"'`\\]+/gi)) {
      const link = meetingLink(m[0].replace(/[.,;:!?)\]}]+$/, ""));
      if (link) return link;
    }
  }
  return null;
}

/** The line the Sunday plan puts in the description of every focus block it writes to a calendar (lib/plan.ts). */
export const PLAN_NOTE = "Planned by Jarvis on Sunday.";

/** What the list needs from a calendar event (a `CalEvent` fits). */
export type MeetingEvent = { date: string; start: string; end: string; startTime: string | null; endTime: string | null; allDay: boolean; title: string; calendar: number; join: JoinLink | null };

/**
 * Meetings still ahead: events with a time (not all-day) that haven't ended at `now`, soonest first. An event that
 * runs past midnight comes from the calendar once per day it touches: it is listed once, on its first day in range.
 */
export function upcomingMeetings<E extends MeetingEvent>(events: E[], now: Date): E[] {
  const seen = new Set<string>(), out: E[] = [];
  for (const e of [...events].sort((a, b) => a.date.localeCompare(b.date))) {
    if (e.allDay || !(Date.parse(e.end) > now.getTime())) continue;
    const k = `${e.calendar}|${e.start}|${e.end}|${e.title}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

/**
 * Minutes of meetings inside one day, `[dayStart, dayEnd)` as instants (ms): events with a time that are marked busy,
 * each clipped to the day, and time where meetings overlap counted once.
 */
export function meetingMinutes(events: { start: string; end: string; allDay: boolean; busy?: boolean }[], dayStart: number, dayEnd: number): number {
  const spans: [number, number][] = [];
  for (const e of events) {
    if (e.allDay || e.busy === false) continue;
    const a = Math.max(Date.parse(e.start), dayStart), b = Math.min(Date.parse(e.end), dayEnd);
    if (b > a) spans.push([a, b]); // NaN dates fail this test too
  }
  spans.sort((x, y) => x[0] - y[0]);
  let total = 0, end = -Infinity;
  for (const [a, b] of spans) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return Math.round(total / 60_000);
}

/**
 * Does the day's work fit? `free` is the focus left once meetings are taken out of the day's capacity (never below
 * zero), `over` the minutes of work that don't fit in it (0 when everything fits), `fill` the load bar, 0 to 100.
 */
export function focusFit(capMinutes: number, meetings: number, work: number): { free: number; over: number; fill: number } {
  const free = Math.max(0, capMinutes - Math.max(0, meetings || 0));
  return { free, over: Math.max(0, work - free), fill: free > 0 ? Math.min(100, (work / free) * 100) : work > 0 ? 100 : 0 };
}

/**
 * What the dashboard and the agent API say when the calendar can't be read: one of four fixed phrases, never the raw
 * error (audit H 9.8), which goes to the host's logs instead. The phrase only says where it broke, for the retry hint.
 * `feedStatus` is the HTTP status lib/calendar.ts puts on a feed that answered with an error.
 */
export function calendarErrorText(e: unknown): string {
  const status = (e as { feedStatus?: unknown } | null)?.feedStatus;
  if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) return `the calendar feed answered ${status}`;
  const name = (e as { name?: unknown } | null)?.name;
  if (name === "TimeoutError" || name === "AbortError") return "the calendar feed didn't answer in time";
  if (e instanceof TypeError && /fetch/i.test(e.message)) return "the calendar feed couldn't be reached";
  return "the calendar feed couldn't be read";
}
