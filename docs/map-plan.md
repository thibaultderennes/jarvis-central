# The Map: plan

The Map draws every project as a settlement on one isometric colony map (`app/components/Colony.tsx`,
`ColonyStage.tsx`, `MapView.tsx`; rules in `app/lib/villages.ts` and `app/lib/map.ts`). This file is the living plan:
what the map is for, what is built, what comes next, and the evidence behind the choices. Update it with every round.

## Status
Beta. The map ships as its own tab under Home with a "Beta" pill, and is not a Home box, so Home stays fast while
the map is tried out on real data. It leaves beta when the review loop below finds nothing slow or unclear for two
rounds in a row, the screen-reader pass is done and the VibeCoded Screening has no fails.

## What it is for
One look answers three questions: which project needs me, why, and what do I do about it. The map is a second way
into the same data as the checklists. It is never the only way: the card list under it says the same things in text.

## Rules the map keeps
1. **Every mark is data.** A building, a crate, a wagon or a cloud stands for something in the database. Decoration
   that could be mistaken for a signal is not added.
2. **Words carry the facts.** The picture draws the eye; banners, the panel, hover labels and the list say it.
3. **Nothing earned is taken away.** Overdue work never shrinks a settlement. The town hall, the landmark and the
   shipments only grow. The loud marks (fire, storms) can be turned off with "Calm map".
4. **Missing data is an empty lot,** never a ruin or a failure.
5. **You can act where you look.** If the map shows a problem, the fix is one click from there.
6. **Motion is optional.** "Pause" and the system's reduced-motion setting stop it all.

## Built
| Area | What |
|---|---|
| Scene | Terrain (mountains, river, lake, forest), walled settlements, six buildings per project, crates for open items, fields, villagers, landmarks, seasons, weather, day and night |
| Read | Banners, hover labels, the command panel, a minimap, lenses (deadlines, activity, money, security, growth), villager thoughts, a chronicle of the last 7 days |
| Act | Click a crate: mark done, move the date, give to Claude. Record numbers for the market and homes. Free land opens Admin. The courier opens the inbox |
| Navigate | Drag, zoom, double-click, "Whole map", "Next that needs you" (N), number keys, arrow keys, pan buttons on the map (a third of the view per tap, WCAG 2.5.7) |
| Time | A slider and replay over the last 8 weeks, rebuilt from item dates; a trend chart per settlement with one point per week, back to back, where a week with nothing finished draws nothing (no empty bar, no marker) |
| Claude | At the anvil while a build runs, at the gate with a note when a pull request waits, puzzled when a build stopped |
| Yours | Shipments: weeks with on-time work earn a landmark, a square and banners per settlement. Weeks are counted, never strung together: a quiet week changes nothing, the heading never says "0 weeks", and a choice once made stays even if the count later drops. Pin up to three settlements side by side. Settings: calm map, chime, hemisphere, light |
| Access | Keyboard order (settlements first, then the selected one's buildings), spoken selection, visible focus, the list twin, detail culling when zoomed out, every map control at least 24 × 24 px (WCAG 2.5.8; on-map buttons 32 px; `map-frames.mjs --targets` checks it) |

## Next
| # | What | Why |
|---|---|---|
| 1 | **You on the map**: your figure stands in the settlement today's plan has you working on now, and walks when the block changes | Ties the map to Today and the calendar: "where am I supposed to be" at a glance |
| 2 | **First-run tour**: three steps the first time (select, lens, act), skippable | The map has many controls and no introduction |
| 3 | **The weekly gazette**: the Monday recap as a one-page newspaper opened from the map, with the week's wagons, storms and shipments | Reviews are the strongest "why"; today only a scroll icon points at them |
| 4 | **Sprints as scaffolding**: a sprint in progress shows as a building site with its end date | Sprints exist in the data and are invisible here |
| 5 | **Costs as caravans**: recurring costs leave by the road each month; revenue arrives | Makes the Money lens readable without numbers |
| 6 | **A bottom sheet on phones**: the panel slides over the map instead of sitting under it | On a narrow screen the panel is a long scroll away |
| 7 | **A snapshot to share**: export the colony as an image, with a demo mode that swaps private names | Feeds the weekly recap and the public demo |
| 8 | **Screen-reader pass with a real reader**, and a contrast check of the scene palette in all four seasons, day and night | Keyboard and announcements are built but untested with assistive tech |
| 9 | **Cheaper scene motion**: animate fewer things when zoomed out or after a minute without input, or move the moving parts to their own layer | The scene's own motion repaints all of it every frame: 55–84% of a phone's main thread in "Frames on a phone" |
| 10 | **A cheaper detail threshold**: switch zoomed-out detail with fewer elements, or with `content-visibility` per settlement | Crossing it costs about 230 ms on a phone profile, a visible stall on the zoom buttons |

## Later
- More than nine projects: a second ring of land, or continents per group, and a canvas renderer if the scene grows
  past about fifteen settlements (it is about 3,200 drawing elements and 120 animations at seven).
- Connected metric sources per project, so the market and homes fill without typing.
- Per-install settings for hemisphere and working hours in `jarvis.config.json` (today they are per browser).
- Visual regression: a stored screenshot per season and light, compared in CI.
- Ambient sound, off by default.

## Review rounds
| Round | Found | Changed |
|---|---|---|
| 1 | The panel sat under the map, so a selection landed below the fold. A third of the stage was empty land. Banner text was about 7px at the whole-map view. The chronicle covered the map's left side. Two toolbar rows held 13 controls. | Inspector beside the map; home view framed on the settlements; banners at a constant size on screen; zoom and minimap on the map; chronicle moved into the panel as "Lately"; Night, Pause and Chronicle buttons folded into Settings or removed |
| 2 | On a phone profile each drag or pinch step cost 44–46 ms of rendering, about three frames; the scene's own motion repaints all of it every frame; on a phone a pinch does nothing and a vertical swipe scrolls the page; the minimap diamonds were 16 px and several panel controls under 24 px; a stored shipment choice disappeared if the week count later dropped, and the heading could read "0 weeks" | Gestures move the drawn picture and redraw once at the end, with the scene's motion held; pan buttons; every map control 24 px or more; choices stay once made; no zero and no missed week in shipments or the replay chart |

Open after round 1: banners can still sit on top of a neighbour's buildings; the day background is bright against a dark
theme; the narrow layout and touch were not looked at this round; on phones the panel is still under the map (item 6).

Open after round 2: a two-finger pinch on a phone still does nothing (the map has no two-pointer zoom yet; + and −
and the pan buttons cover it); the scene's always-on motion and the zoomed-out detail threshold are the remaining
costs (Next 9 and 10); the measurements are headless Chrome on a laptop, not a phone in the hand.

## Frames on a phone
Measured 22 Dec 2026 (round 2), before changing anything, to decide whether the camera needs work.

**How.** `app/scripts/map-frames.mjs` (no dependencies; run it again with the steps at its top) opens `/dev/map`, a page
that draws the colony from made-up data (`app/lib/mapFixture.ts`: seven projects with overdue work, builds, audits,
money, growth, a paused one; 3,330 SVG elements, the size noted under "Later"). The page is served by `next dev`, or by
a local production build started with `JARVIS_DEV_FIXTURES=1`; anywhere else it is a 404, and it never reads the
database. The script drives headless Chrome over the DevTools protocol as a phone: 375 × 812 px, touch, device pixel
ratio 3, CPU slowed 4× (the mid-range phone profile Lighthouse uses). It plays three gestures, ten times each:
- **Drag pan**: one finger across the map and back, 41 moves 16 ms apart. Horizontal only: on a touch screen a vertical
  swipe scrolls the page (`touch-action: pan-y`).
- **Pinch zoom**: 30 ctrl + wheel steps in and out, the events a trackpad pinch sends. A two-finger pinch on a phone
  does nothing on the map today (see below).
- **Zoom buttons**: four taps on + and −.

For each it records the time between animation frames, read with `performance.now()` in a `requestAnimationFrame`
loop (median, 95th percentile, share over 16.7 ms, over 20 ms and over 33 ms), long tasks (50 ms+), and, from a
performance trace of one more run, the main-thread rendering work per camera update (style, layout, pre-paint, paint,
layerize; overlapping events counted once) and how busy the main thread was. The same run on a 1280 × 900 desktop
without slowdown is the comparison. Numbers are from a local production build of `main` before this round.

| 375 px phone, CPU ×4 | Frames | Median | p95 | Over 16.7 ms | Over 20 ms | Over 33 ms | Long tasks (longest) | Render work per update | Main thread busy |
|---|---|---|---|---|---|---|---|---|---|
| Drag pan | 1,062 | 16.7 ms | 21.0 ms | 51% | 5.9% | 2.0% | 10 (567 ms) | 46 ms | 94% |
| Pinch zoom | 1,078 | 17.1 ms | 29.6 ms | 60% | 21% | 2.3% | 3 (407 ms) | 44 ms | 87% |
| Zoom buttons | 1,106 | 16.7 ms | 34.9 ms | 52% | 15% | 5.4% | 5 (186 ms) | 248 ms | 83% |

| 1280 px desktop, CPU ×1 | Frames | Median | p95 | Over 16.7 ms | Over 20 ms | Over 33 ms | Long tasks (longest) | Render work per update | Main thread busy |
|---|---|---|---|---|---|---|---|---|---|
| Drag pan | 1,003 | 16.7 ms | 17.4 ms | 47% | 0.1% | 0% | 0 | 7.5 ms | 23% |
| Pinch zoom | 1,341 | 16.7 ms | 32.4 ms | 49% | 25% | 4.7% | 3 (78 ms) | 17 ms | 29% |
| Zoom buttons | 1,158 | 16.7 ms | 25.5 ms | 48% | 8.5% | 3.8% | 0 | 66 ms | 29% |

**What it says.**
- By the bar set for this round (95th percentile over 33 ms, or more than 10% of frames over 16.7 ms) the map is slow
  on a phone: half the frames are over 16.7 ms in every gesture, and the zoom buttons' 95th percentile is 35 ms. Many
  of those frames are only just over (17–18 ms, timer jitter), so the columns over 20 and 33 ms matter more: one pinch
  frame in five misses a frame, and a drag has half-second stalls.
- The trace says why. Every camera move sets the SVG's `viewBox`, and the browser then restyles, lays out and repaints
  all 3,330 elements: 44–46 ms of main-thread work per drag or pinch step on the phone profile, nearly three times the
  16.7 ms a frame has, with the main thread busy 87–94% of the gesture. Pinch also changes the detail level (`--bz`)
  at each step, which restyles every element; a zoom button step that crosses the zoomed-out threshold (`data-far`)
  hides or shows thousands of elements and costs about 250 ms. Raster is small (1–2 ms per update).
- The frame numbers move a lot between runs on the same machine (pinch 95th percentile from 17 to 83 ms across five
  sets); the work per update is steadier (23–46 ms for a drag step). Headless Chrome on a laptop is a stand-in: a real
  phone also rasters at 3× on a weaker GPU, which this does not slow down.
- Found on the way: on a phone a two-finger pinch zooms neither the map nor the page (the map has no two-pointer
  handling and `touch-action: pan-y` blocks the browser's zoom), and a vertical swipe scrolls the page instead of
  panning. Zooming on a phone is the + and − buttons or a double tap on a settlement, and nothing pans up or down.
  That is what the pan buttons below are for.

Decision: move the scene as one picture during gestures (next item), then measure again with the same script.

### After: the scene moves as one picture
`ColonyStage.tsx` now draws a gesture in two ways. While you drag, pinch (ctrl + wheel) or the camera glides, it moves
and scales the picture it last drew with a CSS transform and holds the scene's own motion; it sets the `viewBox` once
when the gesture ends (pointer up or cancel, 150 ms after the last wheel step, the end of a glide). The SVG draws past
its edges (`overflow: visible`, clipped by the view) so a drag shows no blank border. Keyboard steps and the zoom
buttons still redraw at once: one step is one redraw.

Measuring it turned up a second cost the first table hides: the scene's own motion (smoke, walkers, water, the
windmill) repaints and re-layerizes the whole SVG every frame, gesture or not. With motion on, most of the 28–46 ms per
camera update was that, not the camera. So the table below is a fresh pair, before and after on the same machine
minutes apart, with motion on and with reduced motion (motion off, so only the camera's own cost is left).

| 375 px phone, CPU ×4 | p95 before → after | Over 20 ms | Over 33 ms | Render work per update | Main thread busy |
|---|---|---|---|---|---|
| Drag pan | 20.1 → 20.8 ms | 5.1% → 5.2% | 2.3% → 2.4% | 27.6 → 14.2 ms | 55% → 45% |
| Pinch zoom | 33.7 → 18.5 ms | 21% → 3.0% | 5.3% → 1.5% | 44 → 11.3 ms | 84% → 25% |
| Zoom buttons | 36.4 → 25.3 ms | 11% → 8.3% | 5.7% → 2.9% | 233 → 232 ms | 76% → 78% |
| Drag pan, reduced motion | 18.6 → 18.2 ms | 3.6% → 2.2% | 2.1% → 0.1% | 9.0 → 3.6 ms | 29% → 13% |
| Pinch zoom, reduced motion | 19.2 → 18.0 ms | 4.5% → 2.1% | 1.6% → 0.2% | 9.6 → 5.2 ms | 23% → 13% |

| 1280 px desktop, CPU ×1 | p95 before → after | Over 20 ms | Over 33 ms | Render work per update | Main thread busy |
|---|---|---|---|---|---|
| Drag pan | 18.0 → 18.3 ms | 3.1% → 0.2% | 2.3% → 0.1% | 7.6 → 3.4 ms | 22% → 12% |
| Pinch zoom | 27.1 → 18.3 ms | 23% → 0.6% | 4.1% → 0.2% | 13.3 → 3.0 ms | 31% → 8% |
| Zoom buttons | 22.9 → 25.6 ms | 6.5% → 7.9% | 3.0% → 3.4% | 70 → 91 ms | 25% → 30% |

Pinch is now within the bar on the phone profile (95th percentile 18.5 ms, 3% of frames over 20 ms) and the camera's own
cost per step is roughly halved. A drag with motion on is not faster by the frame clock: holding the motion at the start
of a drag restyles every animated element once, and the drag in this test is short (under a second), so that one hitch
weighs as much as the savings. The zoom buttons are unchanged by design: each tap redraws once, and a tap that crosses
the zoomed-out detail threshold (`data-far`) still costs about 230 ms on the phone profile.

Left for a later round (added to "Next"): the always-on scene motion costs most of a phone's main thread even when
nothing moves, and the detail threshold restyles thousands of elements at once.

## The review loop
Every round of map work ends with the same pass, and its findings go into "Next":
1. Look at the whole map, then one settlement close up, in day and night, on a wide and a narrow screen.
2. Use it for a real task: find what needs you, act on one item, check one lens, go back two weeks.
3. Write down the three things that were slowest or least clear. Fix those first next round.
4. Check the rules above still hold for everything added.
5. Count drawing elements and animations; note them here if they moved by more than a fifth.

## Evidence
- A city view can beat tables for understanding a system: in a controlled experiment with 41 participants, a
  city-metaphor view of software made people faster and more accurate (Wettel, Lanza, Robbes, ICSE 2011).
- Gamified engagement dips after about four weeks and can recover; a 275-day gym study found it kept working, more so
  when personalised. That is why shipments are earned choices, not points.
- Penalties backfire: a two-study paper on a gamified task manager found its reward and penalty design often had the
  reverse effect (Diefenbach and Müssig, 2019). That is rule 3.
- City builders fail when the player cannot see why something happens; overlays and short history charts are the
  usual fix. That is the lenses, the villager thoughts and the trend chart.
- Accessible maps need every action on the keyboard, changes announced after the movement ends, and a non-map
  alternative. That is the keyboard order, the spoken selection and the list twin.
- Feedback should land within about 100 ms and motion should ease. That is the crate lifting off before the server
  answers.
- Rough guidance puts the comfortable limit for animated SVG between 200 and 1,000 elements. That is why detail is
  culled when zoomed out and why a canvas renderer is in "Later".
