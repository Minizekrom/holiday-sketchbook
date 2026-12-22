# WanderSketch — Holiday Travel Sketchbook

A local-first, illustrated holiday travel sketchbook that turns your **Google Maps Timeline** exports and **Google Photos** albums into a day-by-day travel journal with hand-styled route maps, public transport legs & station stops, Polaroid snapshots, editable notes, optional Gemini AI journaling, and printable PDF spreads.

- **Live App:** https://minizekrom.github.io/holiday-sketchbook/

## Features
- **Google Maps Timeline Support:** Imports modern on-device Android/iPhone `Timeline.json` (with `timelinePath` breadcrumb stitching), Google Takeout Semantic Location History (`timelineObjects` including `transitPath` line names & station stops), `Records.json`, and `.gpx` tracks.
- **Google Photos Import:** Drag-and-drop downloaded album `.zip` files, folders, or individual photos (reads EXIF timestamps/GPS + Google Takeout `.json` sidecars), or use optional **Google Photos Picker API** sign-in.
- **Illustrated Day-by-Day Sketchbook:** Each day is one line down the page, coloured by how you travelled, with your stops as stations, photos, handwritten notes and a map beside it. The cover shows the whole trip and how far you went by each way of travelling.
- **Private & Local-First:** All imported photos, timeline data, notes, and optional API keys are stored only in your browser's local IndexedDB (`wandersketch-db`), unless you choose to save a trip to your own Google Drive.
- **Save to Google Drive:** Keep a copy of a trip with its photos in your own Google Drive and open it on another computer. The app can only see the files it made there.
- **Optional Gemini AI Companion:** Bring your own Gemini API key in Settings to draft daily journal entries and Polaroid captions.
- **Print / Save as PDF:** Built-in multi-page print stylesheet for exporting your holiday as a PDF sketchbook.

## Local Development
```bash
npm install
npm run dev
```
Open `http://localhost:5173`.

## Testing & Building
```bash
npm test
npm run build
```

## Exporting Your Data
- **Google Maps Timeline (Android):** Settings → Location → Location services → Timeline → *Export Timeline data* (`Timeline.json`).
- **Google Maps Timeline (iPhone):** Google Maps → Profile → Your Timeline → `•••` → Location & privacy settings → *Export Timeline data*.
- **Google Photos Album:** Open your album → `⋮` → *Download all* (drop the `.zip` directly into WanderSketch).
