import { cookies } from "next/headers";
import { requireSession } from "@/lib/auth";
import { getMessages, isOpen, kvGet, splitFeatured } from "@/lib/data";
import { projectsOnce } from "@/lib/once";
import { addDays } from "@/lib/time";
import { daysWork } from "@/lib/board";
import { today } from "@/lib/time";
import { workerEvery, type WorkerBeat } from "@/lib/workerBeat";
import { Suspense } from "react";
import Sidebar, { type NavProject } from "@/components/Sidebar";
import UsageTracker from "@/components/UsageTracker";
import { trackingEnabled } from "@/lib/usage";
import { needsYou } from "@/lib/needs";
import { unreadCount } from "@/lib/fromClaude";
import CommandPalette from "@/components/CommandPalette";
import Shortcuts from "@/components/Shortcuts";

// Remembers the collapsed (icon rail) sidebar so the server renders it right, without a flash.
const RAIL_COOKIE = "jarvis_rail";

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  const t = today();
  // The Today badge counts what Today lists: open checklist items on the day plus undone personal todos, each once.
  // Its items read also gives the per-project open, late and soon counts, and is shared with the page (lib/once.ts).
  const [projects, msgs, hb, work, jar, needs] = await Promise.all([
    projectsOnce(), getMessages({ limit: 100 }), kvGet<NonNullable<WorkerBeat>>("worker.heartbeat"), daysWork(t, t), cookies(), needsYou(),
  ]);
  const counts: Record<string, { open: number; late: number; soon: number }> = {}, soonBy = addDays(t, 7);
  for (const i of work.items) {
    if (!isOpen(i)) continue;
    const c = (counts[i.project_id] ||= { open: 0, late: 0, soon: 0 });
    c.open++; if (i.due && i.due < t) c.late++; else if (i.due && i.due <= soonBy) c.soon++;
  }
  const { featured, others } = splitFeatured(projects);
  // Top-3 keep their colour slot; every other project shares "other", as in the charts.
  const nav = (p: (typeof projects)[number], top: boolean): NavProject => ({ id: p.id, name: p.name, color: top ? p.color : "other", open: counts[p.id]?.open || 0, late: counts[p.id]?.late || 0, soon: counts[p.id]?.soon || 0, paused: !!p.paused_at });
  const waiting = msgs.filter((m) => ["new", "seen", "working"].includes(m.status)).length;
  // "new" in the badge = conversations with a reply you haven't opened yet, FYI left out (it waits in the From Claude digest).
  const fresh = unreadCount(msgs);
  return (
    <Sidebar pinned={featured.map((p) => nav(p, true))} projects={others.map((p) => nav(p, false))} waiting={waiting} fresh={fresh}
      todayLeft={work.days[t]?.left || 0} needs={needs.count} workerAt={hb?.value?.at || null} workerEvery={workerEvery(hb?.value)} rail={jar.get(RAIL_COOKIE)?.value === "1"} railCookie={RAIL_COOKIE}
      version={process.env.NEXT_PUBLIC_JARVIS_VERSION || "dev"}>
      {children}
      <CommandPalette />
      <Shortcuts />
      {/* Page views and clicks for the Monday Jarvis review (first-party, labels only); usage.track_clicks: false turns it off. */}
      {trackingEnabled() && <Suspense fallback={null}><UsageTracker /></Suspense>}
    </Sidebar>
  );
}
