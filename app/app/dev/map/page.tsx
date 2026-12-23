import { notFound } from "next/navigation";
import Colony from "@/components/Colony";
import { fixtureVillages } from "@/lib/mapFixture";
import { seasonOf } from "@/lib/villages";
import "@/app/(main)/map/map.css";

/**
 * The colony map drawn from made-up data (lib/mapFixture.ts), for measuring frames and taking screenshots
 * (scripts/map-frames.mjs). Development only: `next dev` serves it; a production server answers 404 unless it was
 * started with JARVIS_DEV_FIXTURES=1 (to measure a production build locally). No database.
 */
export default async function DevMap({ searchParams }: { searchParams: Promise<{ today?: string }> }) {
  const q = (await searchParams).today; // read first: it makes the page render per request, so the check below runs then
  if (process.env.NODE_ENV !== "development" && process.env.JARVIS_DEV_FIXTURES !== "1") notFound();
  const t = q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : "2026-12-16";
  return (
    <main className="shell">
      <div className="mapv">
        <Colony villages={fixtureVillages(t)} today={t} now={t} season={seasonOf(t)} seasonSouth={seasonOf(t, true)} past={false} full weeks={8} />
      </div>
    </main>
  );
}
