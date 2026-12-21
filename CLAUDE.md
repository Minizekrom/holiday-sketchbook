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
- `src/utils/transportMeta.ts` — Mode labels, sketchbook ink colors, Leaflet dashArrays, emoji stamps, distance/duration/date formatters
- `src/index.css` — Sketchbook design tokens, paper grain, `.ink-box`, `.polaroid-card`, `.tape-strip`, `.notebook-ruled`, `.transit-stamp`, `.sketch-map`, and `@media print` rules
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
- `src/services/transitLines.ts` — Overpass queries for the matcher, up to 5 rides per question because the servers mostly queue (asks a second server after 15 s of silence, 1.2s spacing, cancellable); results are stored on the ride, so a ride is only looked up once
- `src/services/timelineCleaner.ts` — Pure rules for GPS points the phone got wrong (jumps away and back, poor accuracy, walking at either end of a ride)
- `src/services/tripCleanup.ts` — Applies them to a trip and joins split journeys (`cleanTrip`), with everything kept for `undoCleanup`. Public transport legs are only joined when together they fit a real line, because they may be a change of line
- `src/config.ts` — Built-in Google OAuth Client ID (public) and photo relay address
- `src/services/googlePhotosPicker.ts` — Optional Google Identity Services + Google Photos Picker API client; downloads photos through the relay
- `relay/worker.js` — Cloudflare Worker that passes picked photos from Google to the app (Google blocks direct downloads from web pages). Stores and logs nothing. Not deployed by the GitHub workflow
- `src/services/geminiService.ts` — Optional user-key Gemini REST API client for daily journal summaries and Polaroid captions
- `src/services/__tests__/timelineAndAssembler.test.ts` — Unit tests for parsers and trip assembly
- `src/data/demoTrip.ts` — Built-in 3-day "Autumn in Kansai" demo trip with inline SVG postcards
- `src/hooks/usePhotoThumbs.ts` — Small preview URLs for every photo, made once in a worker (`thumbnailQueue.ts`) and saved in IndexedDB under `<photoId>#thumb`
- `src/hooks/useFullPhotoUrl.ts` — Loads one original photo, only while it is open in the viewer
- `src/hooks/useStableCallback.ts` — Unchanging callbacks so memoised cards skip redraws
- `src/utils/clusterPins.ts` — Groups overlapping photo pins on maps
- `src/components/`:
  - `SketchMap.tsx` — Direct Leaflet map wrapper with `ResizeObserver`. Routes and pins share one canvas: `mapRoutes.ts` (lines), `mapPins.ts` (stop and photo pins), `mapTiles.ts` (OpenStreetMap images with the paper look painted in)
  - `DraftField.tsx` — Text box that keeps typing local and reports on blur
  - `DaySpread.tsx` — Two-column open-notebook daily view
  - `TripOverview.tsx` — Cover page, full-trip atlas, transport ledger, and day postcard grid
  - `StopCard.tsx`, `TransitLegCard.tsx`, `PolaroidCard.tsx`, `PhotoLightbox.tsx`
  - `ImportWizardModal.tsx`, `AddPhotosModal.tsx` (both use `PhotoImportPanel.tsx`), `SettingsModal.tsx`, `PrintSketchbookView.tsx`

## Design System & Conventions
- **Aesthetic:** Illustrated travel sketchbook — warm cotton paper (`#FAF6EE`), desk parchment (`#EAE0CE`), deep charcoal ink (`#2B2623`), muted graphite (`#6E655D`), terracotta accent (`#C85A32`).
- **Typography:** `Fraunces` (headings), `Caveat` (handwritten captions & margin notes), `Lora` (body prose), `JetBrains Mono` (transit times, tickets, distances).
- **Print / PDF:** Keep interactive controls marked with `.no-print` and maintain `PrintSketchbookView.tsx` (`.print-only`) for clean multi-page PDF export.

## Technical Constraints & Pitfalls
1. **Keep `base: './'` in `vite.config.ts`** — required so assets resolve under `/holiday-sketchbook/` on GitHub Pages and `/` locally.
2. **Do not install `react-leaflet`** — `SketchMap.tsx` uses `leaflet` directly to avoid React 19 peer dependency conflicts and broken default Leaflet marker PNG paths. Always preserve the `ResizeObserver` calling `map.invalidateSize()` and `map.remove()` cleanup.
3. **Privacy-first local storage** — Never upload user photos, Google Maps Timeline exports, journal notes, or API keys to any server (except optional user-triggered Nominatim geocoding, optional Overpass transit line lookups that send only each ride's start and end points rounded to about 100 m and a rough box around the ride, Google Photos Picker downloads through the no-storage relay in `relay/`, or Gemini API calls using the user's own keys).
4. **Memory & large files** — Never show originals in lists, maps or print; use the previews from `usePhotoThumbs`, because full-size albums crash the browser. `PrintSketchbookView` is only mounted while printing. Revoke object URLs created for IndexedDB blobs. Keep polyline downsampling (`downsamplePath`) so large multi-year `Timeline.json` files stay fast.
5. **Speed on slow computers** — Must stay smooth with 1,500+ photos and no graphics card. Do not add a DOM marker per photo or stop, CSS filters over the map, `backdrop-blur` on the nav, or `overflow-hidden` on the whole page surface. Keep `StopCard`, `TransitLegCard` and `PolaroidCard` memoised with stable props. Save edits right away: a delay loses edits made just before closing.
6. **Testing & verification** — Keep `parseTimelineContent` and `assembleHolidayTrip` pure and well-tested in `src/services/__tests__/timelineAndAssembler.test.ts`. Always run `npm test` and `npm run build` before committing changes.
