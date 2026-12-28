# GeoPulse — application prototype

Two connected products on one verified data layer: **GeoPulse Intelligence** (government, desktop) and **GeoPulse Navigate** (public, mobile first).
Data: 4,947 police-reported injury crashes in Tel Aviv-Yafo, 2020–2024 (Central Bureau of Statistics public-use file via data.gov.il).

Independent prototype by Ranjana Majumdar. Not commissioned or endorsed by SAInnovation, any government body, Google or Waze. Historical records only: no predictions, no live data, no AI models.

**Live demo:** https://ranjanamajumdar-ship-it.github.io/geopulse/ (the Google Maps view needs a key and is switched off in the public build).

To update the live site: `VITE_GOOGLE_MAPS_KEY= npm run build`, then push the `dist` folder to the `gh-pages` branch.

**Connected prototype (branch `dev/connected`):** in-app journey planning, shared citizen reporting and live review. Setup, architecture, tests and limitations: [docs/CONNECTED.md](docs/CONNECTED.md).

## Run it

```bash
cd ~/Desktop/geopulse-app
npm install            # first time only
npm run dev            # http://localhost:5180
```

| Entry | URL |
|---|---|
| Experience switcher | http://localhost:5180/ |
| GeoPulse Intelligence | http://localhost:5180/#/intel/map |
| GeoPulse Navigate (try a 390 px window or phone emulation) | http://localhost:5180/#/navigate/map |

Rebuild the data from the preserved CBS files (needs the research project's Python environment):

```bash
npm run data           # pipeline/build_data.py then pipeline/test_data.py
```

## Tests (all executed 28 Dec 2026)

| Suite | Command | Result |
|---|---|---|
| Data pipeline reconciliation | `npm run data` | **9 / 9 pass** — 4,947 crashes; 82 / 960 / 3,905 by severity; 4,170 / 757 / 20 by location quality; one coordinate per junction; 2024 national totals equal CBS (8,315; 405) |
| Aggregation logic (Node) | `npm test` | **17 / 17 pass** — counts, junction summaries, filters, route distance |
| End-to-end, rendered app (Playwright, local Chrome) | `npm run e2e` | **17 / 17 pass** — see list below |
| Type check + production build | `npm run build` | **Pass** |

End-to-end coverage: launcher; Safety Map counts reconcile and respond to severity, year and pedestrian filters; map click opens Location Investigation with matching record counts; investigation saved, survives reload, logs status, exports JSON; comparison of four locations; chart cross-filter hands off to the map with the same count (2022 = 1,103); Overview figures; citizen report → municipal review → status visible to the citizen; journey preview count equals an independent calculation and Google Maps link is well formed (external services mocked); every screen renders; keyboard focus on navigation; accessible names and 44 px touch targets on Navigate; WCAG AA contrast of text tokens; no horizontal overflow at 390 / 1440 / 1920 px (screenshots in `test-results/screens/`); reduced motion; My Maps export files reconcile (4,170 + 777 = 4,947, every file < 2,000 rows, KML < 5 MB, approximate records have no coordinates) and download; Google Maps view toggles on and off with the GeoPulse map preserved (without a key only the setup message is tested; with a key the test clicks a real Google marker and checks the place sheet); no console or page errors in any test.

## Architecture

```
CBS public-use files (data.gov.il API) ── preserved in ../geopulse/data/raw
        │  pipeline/build_data.py: validate · decode codebook · Tel Aviv filter · pyproj EPSG:2039→4326 · keep location quality
        ▼
public/data/v1/records.json + meta.json   (static, versioned; tested by pipeline/test_data.py)
        │  src/data/aggregate.ts — one set of pure functions for both products (filters, counts, junctions, route distance)
        ├──────────────► GeoPulse Intelligence (src/intel)   desktop GIS workspace
        └──────────────► GeoPulse Navigate (src/navigate)     mobile public map
                               │
Citizen observations ──── src/store/local.ts (browser storage, separate key) ──► Intelligence › Community review
```

- React 18 + TypeScript + Vite; MapLibre GL JS 4 (no deck.gl: ~5,000 records render natively).
- Basemap: OpenFreeMap "dark" (OpenStreetMap data, no key), re-toned to the GeoPulse palette.
- Navigate only: place search via OpenStreetMap Nominatim; routes via FOSSGIS OSRM (routing.openstreetmap.de); directions handoff via a Google Maps URL. Called only on explicit user action; disclosed in the interface.
- No backend, no accounts, no cloud. Investigations, saved places and citizen reports are stored in this browser (`localStorage`, namespace `geopulse:v1:`).

Design system (`src/styles/tokens.css`, `src/styles/app.css`, `src/ds/`): colour, type, spacing tokens; navigation rail; buttons, chips, checkboxes, segmented controls, selects, search; stat rows, year bars, column and row charts (clickable for cross-filtering), static mini map; map markers, legend, layer control, tooltips; contextual panels and bottom sheets; one `StateMessage` for loading, empty ("0 recorded"), missing ("No data"), insufficient ("Too few records") and error states. Severity colours are a validated one-hue ramp, always paired with size and printed numbers.

## What is implemented

**GeoPulse Intelligence:** Overview · Safety Map (points, junction rings, zoom grouping, optional density, layers, legend, street search from basemap names, filters with progressive disclosure, tooltips, accurate counts, attribution) · Location Investigation (contextual drawer: counts, years, data accuracy, descriptive patterns vs city, conditions, records, save with labels and notes, compare, report) · Analysis (cross-filtering charts, data quality, hand-off to map) · Compare (up to four, same filters, small-number and comparability warnings) · Investigations (status, labels, notes, evidence snapshots, history, reopen, export JSON/CSV, import) · Community observations (pending / verified / rejected / resolved, officer notes, history) · Reports (city, selection or saved investigation; print to PDF; records CSV) · Data & Methodology.

**GeoPulse Navigate:** public map (density, then places at street zoom) · place search · optional location with explicit permission · simple view filters · location sheet with street names, counts and an expandable "why highlighted" · journey preview (real route, recorded crashes within 50 m, junctions along the way) · Google Maps handoff · hazard reporting (stationary check, map point, category, optional text, review, confirmation, status) · saved places and own reports · About and data transparency · future hands-free advisory concept (labelled, not built).

## Partially implemented

- Street search in Intelligence indexes only streets loaded in the current map tiles (no external geocoder by design); Navigate uses Nominatim.
- Location names are nearby OpenStreetMap street names, for orientation; CBS records carry codes, not names.
- Report "map" is a static dot map, not a basemap image.
- Exploratory rankings are by recorded fatal + severe counts only; no categories.

## Future requirements (not built)

Road-segment analysis (needs validated network matching) · statistical hotspot tests · documented priority categories · exposure rates, SPFs, Empirical Bayes (need traffic volumes and calibration) · hour-of-day analysis (needs CBS confirmation of the time field) · shared server storage, accounts and roles · real municipal reporting integration · Hebrew / right-to-left interface · navigation-platform partnerships · hands-free advisories after safety validation.

## Data limitations

Injury crashes only · no traffic volumes, so counts are not risk · recorded light-injury crashes fell sharply after 2021 (cause unknown) · 757 street-centre and 20 city-centre locations are counted but not drawn · junction crashes sit on the junction point · 2020–2022 totals not yet reconciled with CBS publications · public routing and search are third-party fair-use services with no availability guarantee.

## Demonstration guide (about 8 minutes)

**Government journey**
1. Open http://localhost:5180/ → *GeoPulse Intelligence*. Point out the count bar: 4,947 match · exact · at junctions · approximate, not drawn.
2. Untick *Light* (1,042), choose *Pedestrian hit*. Mention the light-injury notice.
3. Zoom into central Tel Aviv; hover a ring, click it. Walk through the drawer: counts, years, “How sure is this?”, patterns vs city, records with CBS IDs.
4. *Add to comparison*; open another junction and add it; go to *Analysis › Compare locations*. Note “raw counts, not risk”.
5. Back on the drawer: *Save investigation*, add a label and note. Open *Investigations*: change status, add an evidence snapshot, export.
6. *Reports*: choose the investigation, *Print / save as PDF*.

**Citizen journey** (narrow the window to ~390 px or use device emulation)
1. Open *GeoPulse Navigate*. Switch *Serious injuries*. Zoom in and tap a place: street names, counts, “Why is this place highlighted?”.
2. *Journey*: search a start and destination, *Preview route*: crashes within 50 m, junctions along the way; *Open directions in Google Maps*.
3. *Report*: confirm not driving, place the cross, choose *Pothole*, review, submit.

**Feedback loop**
1. In Intelligence, open *Community observations*: the report is in *Pending review* (badge on the rail).
2. Add an officer note, *Verify*. In Navigate › *Saved*, the report now shows *Verified*.

To reset the demo, clear the site's storage in the browser (or run `localStorage.clear()` in the console).

## Google interoperability (historical data only)

### Export to Google My Maps
Intelligence › Reports › **Export to Google My Maps**, or Navigate › About. Files are in `public/exports/mymaps/`, rebuilt with `../geopulse/.venv/bin/python pipeline/export_mymaps.py`.

| File | Points |
|---|---|
| `geopulse-tel-aviv-fatal-severe-1-of-1` (.kml, .csv) | 827 |
| `geopulse-tel-aviv-light-1-of-2` | 1,900 |
| `geopulse-tel-aviv-light-2-of-2` | 1,443 |
| `geopulse-tel-aviv-approximate-locations-not-mapped.csv` | 777, no coordinates, do not import |

Columns: name, latitude, longitude, year, month, severity, crash type, location accuracy (Exact point / Junction point), CBS junction and street codes (CBS gives codes, not names), day or night, CBS record ID, source. KML points use the GeoPulse severity colours.

Import: open google.com/maps/d → **Create a new map** → in the layer choose **Import** → upload a KML file → **Add layer** and repeat for each file. With CSV, choose Latitude/Longitude as position, Name as title, then **Style › Group places by › Severity**. (My Maps limits: 2,000 rows per imported file; KML up to 5 MB.)

### Google Maps view in Navigate (optional)
The Navigate map has a **Google** button. It shows the same filtered places (from street zoom), the same place sheet and the journey line on a Google basemap. The GeoPulse (MapLibre) map stays the default and is unchanged. Search, routing and the Google Maps directions link are unchanged.

Get a free **Google Maps Demo Key** (no billing, no card):
1. Sign in with a personal Google account (@gmail.com; Workspace accounts are not eligible).
2. Open https://console.cloud.google.com/google/maps-hosted/tos and accept the Maps Demo Key terms. The key is shown at once and also emailed.
3. Create `~/Desktop/geopulse-app/.env.local` containing one line: `VITE_GOOGLE_MAPS_KEY=your-key`. The file is git-ignored.
4. Restart `npm run dev`, open Navigate and press **Google**.

Know before using it:
- Limit: 100 requests per day per API. Every opening of the Google view counts as one map load. When the limit is reached, Google pauses the key until the next day. It never bills.
- The Demo Key is for prototypes, not production. Going further means adding billing, which needs your approval; nothing here turns it on.
- A Maps JavaScript key is always visible to the browser by design, so `.env.local` only keeps it out of version control. Protect it by never publishing it. A billed key would need HTTP-referrer restrictions.
- The Data layer and heatmap are not on the Demo Key feature list, so the Google view uses markers (Advanced Markers with `DEMO_MAP_ID`, dark colour scheme): junction rings and exact points. It shows at most 600 places in view at a time.
- Google shows its own attribution on the map; CBS attribution stays in the app.
