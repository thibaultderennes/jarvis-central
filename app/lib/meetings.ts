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
