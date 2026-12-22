# Finding rides that used more than one line

**Why:** the Timeline often records a trip with a change as one ride. The matcher only knows lines
that stop near both ends, so those rides found nothing and kept the GPS line.

## Approaches
- **Chosen: split the ride where two lines meet, then match each part as an ordinary ride.** The
  parts use everything rides already have: picking a line, stations, colours, map, print.
- One ride with a list of lines inside: every screen would need to learn about it.
- A journey planner service: needs timetables for the travel date and sends exact journeys away.

## Rules
1. Rides no single line explains are tried, from 1 to 100 km, not ferries. That is: no line fits, or
   the best one stops over 300 m from where the ride ended. The phone often notices the end too early,
   so a GPS point further on counts too, and the next place visited when the walk there was too short
   (over 400 m missing). These places are only compared in the browser, never sent. When a single line
   fits as well, it is kept and the app asks. "I changed lines" on a ride looks whatever fits it.
2. Lines near each end that have stops within 300 m of each other can be changed between. Up to
   three lines. Three are only tried when two do not fit and the ride has GPS points on the way.
3. The GPS trail decides, with the same limits as single lines. If the second best way is too close,
   or there are fewer than two GPS points on the way, the app asks "Which way did you go?" (up to 4).
   A way picked is reused for the same trip on other days, either direction.
4. Where only the services differ (same track), the way is applied and that part asks "Which line
   was it?", as rides already do.
5. Times of the parts are worked out from their length, so they are shown as "about".
6. Nothing is lost: the first part keeps the whole ride, so "Use my GPS line" puts it back. GPS
   cleanup and its undo work on the kept ride.
7. Changing between services on the same track, or going past a stop and back, is never offered.
8. A ride whose line is already named keeps to ways that use that line.

## What is sent
As before, each ride's ends rounded to about 100 m and a rough box. For a third line, also one or
two points from the middle of the ride, rounded the same. Approved by the owner on 2026-12-22.

## Not included
Bus and train mixed in one recorded ride; four or more lines; rides over 100 km.

## Plan (test first for each)
1. Matcher works on prepared lines. 2. `changeOfLine.ts`: find, apply, put back. 3. Lookups.
4. Cleanup and undo. 5. App and screens. 6. Real map data, browser, `npm test`, `npm run build`.
