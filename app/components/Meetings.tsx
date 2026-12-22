import { fmtDate } from "@/lib/time";
import type { CalEvent } from "@/lib/calendar";

/**
 * Upcoming meetings, read-only: day, time, title and a Join link when the event carries one. `events` come from
 * `upcomingMeetings` (lib/meetings.ts); a join link is only ever an https link to a known meeting host.
 */
export default function Meetings({ events, today, tomorrow, on, error }: { events: CalEvent[]; today: string; tomorrow: string; on: boolean; error?: string }) {
  if (!on) return <div className="empty">Connect a calendar (SETUP.md, Calendars) to see your meetings here.</div>;
  if (error) return <div className="empty">Couldn&apos;t read your calendar just now: {error}. It tries again every 5 minutes.</div>;
  if (!events.length) return <div className="empty">No meetings in the next 7 days.</div>;
  const day = (d: string) => (d === today ? "Today" : d === tomorrow ? "Tomorrow" : fmtDate(d, { weekday: "short", day: "numeric" }));
  return (
    <ul className="meets">
      {events.map((e) => (
        <li key={e.id} className={e.date === today ? "cur" : undefined}>
          <span className="md">{day(e.date)}</span>
          <span className="mt">{e.startTime ? `${e.startTime}${e.endTime ? `–${e.endTime}` : ""}` : e.endTime ? `until ${e.endTime}` : ""}</span>
          <span className="mn" title={e.title}>{e.title}</span>
          {e.join
            ? <a className="btn sm ghost" href={e.join.url} target="_blank" rel="noopener noreferrer" aria-label={`Join ${e.title} on ${e.join.service} (opens in a new tab)`}>Join {e.join.service}</a>
            : <span className="due">No link</span>}
        </li>
      ))}
    </ul>
  );
}
