# CLAUDE.md

This file provides guidance to Claude Code when working on **WanderSketch** (`holiday-sketchbook`).

## Project Overview
**WanderSketch** is a 100% client-side, local-first illustrated holiday travel sketchbook web app where users upload their Google Maps Timeline exports and Google Photos albums (via local folder/ZIP upload or optional Google Photos Picker OAuth) to generate a day-by-day sketchbook with illustrated route maps, public transport legs/lines/stops, Polaroid photo galleries, editable journal notes, optional Gemini AI journaling, and PDF/print export.

- **Live site:** https://minizekrom.github.io/holiday-sketchbook/
- **GitHub repo:** https://github.com/Minizekrom/holiday-sketchbook
- **Auto-deploy:** Pushing to `main` triggers `.github/workflows/deploy.yml`, which runs `npm ci`, `npm run build`, and deploys `./dist` to GitHub Pages.

## Tech Stack
- **Framework:** React 19 + TypeScript (strict) + Vite 6
- **Styling:** Tailwind CSS v4 (`@tailwindcss/vite`) + custom sketchbook styles in `src/index.css`
- **Maps:** `leaflet` directly (no `react-leaflet`)
- **Parsing & Storage:** `exifr` (EXIF timestamps/GPS), `jszip` (Google Photos album ZIPs), `idb` (IndexedDB `wandersketch-db`), `lucide-react` (icons)
- **Testing:** Vitest (`vitest run`)

## Commands
Run inside `c:\GEMINI PROJECTS\holiday-sketchbook` (on Windows PowerShell 5.1, use `;` instead of `&&`):
- `npm install` — install dependencies
- `npm run dev` — start Vite dev server (`http://localhost:5173`)
- `npm test` — run Vitest unit tests
- `npm run build` — run `tsc -b && vite build` (must pass before committing/pushing)

## Repository Map
- `vite.config.ts` — Vite config (`base: './'` is required for GitHub Pages subpath hosting)
- `.github/workflows/deploy.yml` — GitHub Pages CI/CD workflow
- `src/types/sketchbook.ts` — Core domain types (`HolidayTrip`, `SketchbookDay`, `TimelineStop`, `TimelineRoute`, `SketchPhoto`, `TransportMode`, `AppSettings`)
- `src/utils/transportMeta.ts` — Mode labels, travel colours (all readable on white), Leaflet dashArrays, weather stickers, distance/duration/date formatters
- `src/index.css` — Colours, fonts, the line, shared buttons and fields, pop-ups, and `@media print` rules
- `src/services/timelineParser.ts` — Pure parser `parseTimelineContent` + `parseTimelineFiles` supporting:
  - Modern on-device Android/iPhone `Timeline.json` (`semanticSegments`, `visit`, `activity`, `timelinePath`)
  - Google Takeout Semantic Location History (`timelineObjects`, `placeVisit`, `activitySegment`, `waypointPath`, `transitPath` + `transitStops`)
  - Raw `Records.json` (`locations`) and `.gpx` tracks
- `src/services/photoParser.ts` — Unpacks `.zip` archives, reads EXIF timestamps/GPS via `exifr`, and merges Google Takeout `.json` / `.supplemental-metadata.json` sidecars
- `src/services/heicConverter.ts` — Converts iPhone HEIC photos to JPEG on import (`heic-to`, loaded only when needed) and finds their EXIF block when `exifr` cannot
- `src/services/holidayTime.ts` — Stores times as local to the place, without a zone (`2025-06-10T16:00:00`), using an offline time zone lookup. Times still ending in `Z` are not localised yet
- `src/services/photoPlacement.ts` — Works out missing photo locations from the Timeline (`coordsEstimated`) and picks the stop for a photo
- `src/services/tripAssembler.ts` — Filters timeline to holiday date range, stitches `timelinePath` breadcrumbs into sparse routes, computes Haversine distances & flight arcs, matches photos to days & stops, and computes `DayStats`
- `src/services/storage.ts` — IndexedDB (`wandersketch-db`) persistence for trips, photo blobs, settings, and geocode cache + JSON backup export/import
- `src/services/tripBackup.ts` — Full backup of a trip with its photos (`.wandersketch.zip`) and restoring it as a separate copy with new photo ids
- `src/utils/zipArchive.ts` — ZIP reader/writer that never loads the whole file into memory and handles backups over 4 GB
- `src/services/geocoder.ts` — Polite OpenStreetMap Nominatim reverse geocoder (cached, 1.1s spacing, cancellable)
- `src/services/transitMatcher.ts` — Pure matcher: fits a bus/train/tram/subway/ferry ride to OpenStreetMap route relations (stops in travel order, GPS trail closeness), cuts the real track to the part ridden, and asks the user when lines share a corridor (`lineMatch` on `TimelineRoute`). Ignores the worst quarter of the trail, and `reusePick` applies a line the user picked to the same trip on other days. Tested in `__tests__/transitMatcher.test.ts`
- `src/services/changeOfLine.ts` — Pure: when no single line explains a ride (none fits, or the best one stops over 300 m short of where the ride, its GPS trail or the next place visited was), finds two or three lines that meet (300 m) and follow the GPS trail, and splits the ride into ordinary rides (`change` on `TimelineRoute`; the first part keeps the `whole` ride so it can be put back). Asks "Which way did you go?" when it is not clear, and always when a single line fits too (`ways` on `lineMatch`). Tested in `__tests__/changeOfLine.test.ts`
- `src/services/transitLines.ts` — Overpass queries for the matcher, up to 5 rides per question because the servers mostly queue (asks a second server after 15 s of silence, 1.2s spacing, cancellable); results are stored on the ride, so a ride is only looked up once. `lookUpChanges` asks the bigger questions for rides with a change of line, one ride at a time and never remembered, because one answer can be 5 MB
- `src/services/timelineCleaner.ts` — Pure rules for GPS points the phone got wrong (jumps away and back, poor accuracy, walking at either end of a ride)
- `src/services/tripCleanup.ts` — Applies them to a trip and joins split journeys (`cleanTrip`), with everything kept for `undoCleanup`. Public transport legs are only joined when together they fit a real line, because they may be a change of line
- `src/config.ts` — Built-in Google OAuth Client ID (public) and photo relay address
- `src/services/googleSignIn.ts` — Google's sign-in window (access token only, kept in memory, lasts about an hour, needs a click)
- `src/services/driveApi.ts` — Small Google Drive client: search, upload, download, retries, and asking for a new token when it ran out
- `src/services/onlineTrips.ts` — Saves a trip to the user's own Google Drive and opens it on another computer with the same ids. Photos go first and the trip file last; `saveId` shows when another computer saved since, and then the user is asked. Any edit must set `online.changed` (`updateTripById` does). Tested in `__tests__/onlineTrips.test.ts`
- `src/services/googlePhotosPicker.ts` — Optional Google Identity Services + Google Photos Picker API client; downloads photos through the relay
- `relay/worker.js` — Cloudflare Worker that passes picked photos from Google to the app (Google blocks direct downloads from web pages). Stores and logs nothing. Not deployed by the GitHub workflow
- `src/services/geminiService.ts` — Optional user-key Gemini REST API client for daily journal summaries and Polaroid captions
- `src/services/__tests__/timelineAndAssembler.test.ts` — Unit tests for parsers and trip assembly
- `src/data/demoTrip.ts` — Built-in 3-day "Autumn in Kansai" demo trip with inline SVG postcards
- `src/hooks/usePhotoThumbs.ts` — Small preview URLs for every photo, made once in a worker (`thumbnailQueue.ts`) and saved in IndexedDB under `<photoId>#thumb`
- `src/hooks/useGoogleDrive.ts` — Runs one Drive job at a time (save, open, list), with stopping, signing in again half way, and the "which copy?" question
- `src/hooks/useFullPhotoUrl.ts` — Loads one original photo, only while it is open in the viewer
- `src/hooks/useStableCallback.ts` — Unchanging callbacks so memoised cards skip redraws
- `src/utils/clusterPins.ts` — Groups overlapping photo pins on maps; `groupStops.ts` does the same for stop pins ("2-4")
- `src/utils/track.ts`, `src/utils/readableColor.ts` — How the line looks beside a stop, and colours that work on white
- `src/components/`:
  - `SketchMap.tsx` — Direct Leaflet map wrapper with `ResizeObserver`. Routes and pins share one canvas: `mapRoutes.ts` (lines), `mapPins.ts` (stop and photo pins), `mapTiles.ts` (OpenStreetMap images made pale so routes stand out)
  - `DraftField.tsx` — Frameless text box as tall as its text (`GrowingText`); `DraftField` also keeps typing local and reports on blur
  - `DaySpread.tsx` — The day as a line of stops and rides, beside a map that stays in view
  - `TripOverview.tsx` — Cover: title, whole-trip map, distance by travel mode, GPS cleanup, and the days as stations on a line
  - `GoogleDrive.tsx` — Saved-online line on the cover, list of trips in Drive, and the "which copy?" question
  - `StopCard.tsx`, `TransitLegCard.tsx`, `PolaroidCard.tsx`, `PhotoLightbox.tsx`
  - `ImportWizardModal.tsx`, `AddPhotosModal.tsx` (both use `PhotoImportPanel.tsx`), `SettingsModal.tsx`, `PrintSketchbookView.tsx`

## Design System & Conventions
- **Look: station signs.** White page, ink `#14213D`, muted `#56627A`, line `#D3DAE3`, wash `#F1F4F8`, action blue `#1F4FD8`, station yellow `#FFCF33`. They are Tailwind colours (`text-ink`, `bg-wash`, `text-act`...) set in `@theme` in `src/index.css`; use those, not hex values. Shared pieces there: `.btn`, `.link`, `.field`, `.modal`, `.shot`, `.board`.
- **The line is the one bold idea.** A day is one track down the page (`.stop`, `.ride`, `.station`), coloured by how you travelled, and the cover links the days the same way. Keep everything around it plain: no boxes around content, no icons or emoji as decoration (weather is the exception).
- **Typography:** `Overpass` for everything, sentence case, 15px or larger for reading. `Caveat` (`font-hand`) only for words the traveller wrote: notes, captions, subtitle.
- **Line colours:** draw with `trackColor()`, write names with `readableColor()`; real line colours can be too pale for white.
- **Print / PDF:** Keep interactive controls marked with `.no-print` and maintain `PrintSketchbookView.tsx` (`.print-only`) for clean multi-page PDF export.

## Technical Constraints & Pitfalls
1. **Keep `base: './'` in `vite.config.ts`** — required so assets resolve under `/holiday-sketchbook/` on GitHub Pages and `/` locally.
2. **Do not install `react-leaflet`** — `SketchMap.tsx` uses `leaflet` directly to avoid React 19 peer dependency conflicts and broken default Leaflet marker PNG paths. Always preserve the `ResizeObserver` calling `map.invalidateSize()` and `map.remove()` cleanup.
3. **Privacy-first local storage** — Never upload user photos, Google Maps Timeline exports, journal notes, or API keys to any server (except optional user-triggered Nominatim geocoding, optional Overpass transit line lookups that send only each ride's start and end points rounded to about 100 m, a rough box around the ride, and for a ride with two changes one or two points from its middle rounded the same, saving a trip to the user's own Google Drive when they press Save, Google Photos Picker downloads through the no-storage relay in `relay/`, or Gemini API calls using the user's own keys).
4. **Memory & large files** — Never show originals in lists, maps or print; use the previews from `usePhotoThumbs`, because full-size albums crash the browser. `PrintSketchbookView` is only mounted while printing. Revoke object URLs created for IndexedDB blobs. Keep polyline downsampling (`downsamplePath`) so large multi-year `Timeline.json` files stay fast.
5. **Speed on slow computers** — Must stay smooth with 1,500+ photos and no graphics card. Do not add a DOM marker per photo or stop, CSS filters over the map, `backdrop-blur` on the nav, or `overflow-hidden` on the whole page surface. Keep `StopCard`, `TransitLegCard` and `PolaroidCard` memoised with stable props. Save edits right away: a delay loses edits made just before closing.
6. **Testing & verification** — Keep `parseTimelineContent` and `assembleHolidayTrip` pure and well-tested in `src/services/__tests__/timelineAndAssembler.test.ts`. Always run `npm test` and `npm run build` before committing changes.
