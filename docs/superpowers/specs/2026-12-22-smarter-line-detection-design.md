# Cleaner GPS and smarter, faster line detection

**Why:** one GPS point 1 km off made the matcher reject the right bus, and each ride waited about
14 s on a public server. Matching itself takes 1-6 ms, so the wait is server queues.

## Approaches
- **Chosen: clean first, ask in batches, score better.** No new servers, works on existing trips.
- Only score better: leaves spikes on the map and the wait unchanged.
- Our own line database on Cloudflare: fastest, but a much bigger job. Reconsider if batches stay slow.

## Rules
1. **Cleanup** (`timelineCleaner.ts` for points, `tripCleanup.ts` for trips), automatic on new trips,
   a button on old ones, one undo for the trip.
   - Stray points: worse than 200 m accuracy, or up to 3 points that jump away and straight back
     faster than the ride could go. A real detour at normal speed stays.
   - Public transport rides lose points outside the ride's times and at walking pace at either end.
   - Neighbouring walks, drives or bike rides of the same kind are joined (5 min, 200 m).
   - Public transport is never joined on sight, because it may be a change of line. It is joined only
     when the two parts together fit one real line.
   - Nothing is lost: removed points and the parts of joined rides stay in the trip for undo.
2. **Scoring:** the worst quarter of trail points is ignored. Stop distance, ride length, speed and
   kind of line break ties. Other close lines stay on offer when one is picked automatically.
   A line you picked is reused for the same trip, either direction. Stops up to 600 m away count for
   buses and trams too.
3. **Lookup:** up to 5 rides per question, long rides alone. A second server is asked if the first
   is silent for 15 s, and servers that are broken are skipped. Points are rounded to about 100 m,
   so repeat and return rides share an answer. Rides in a failed batch are retried in smaller ones.

## Not included
Splitting one recorded ride at a change of line; our own server.

## Plan (test first for each)
1. Point and trip cleanup, with undo. 2. Scoring and remembered picks. 3. Batched lookup.
4. App wiring and screen. 5. `npm test`, `npm run build`, live servers, browser.
