# GeoPulse connected prototype (branch `dev/connected`)

A proof of concept for SAInnovation, not a production government or emergency system. The published site (`main` → GitHub Pages) is unchanged until you approve publishing.

## 1. What is built

| Area | Status |
|---|---|
| Journey planning inside Navigate (walking, cycling, driving) | **Built.** Real route from openrouteservice (HeiGIT) through a server-side function; distance, time and turn instructions from the provider; route drawn on the map. Falls back to the OSRM public demo server (labelled, no turn instructions) when the backend is not configured. |
| Foreground journey progress | **Built.** Uses the browser's location only after you press *Start journey*, only while the screen is open. Shows distance left, next instruction, crashes and reports ahead vs passed, and an "off the route" notice. **No rerouting, no background tracking, not validated turn-by-turn guidance.** |
| Historical layers | **Built.** Independent toggles for fatal, severe and light injury crashes and for concentration (density shading). Approximate locations are never drawn. Same records for every travel mode. Pedestrian-hit stays a separate analytical filter. |
| Concentration classes (high / medium / low) | **Not adopted**, see §4. Density shading and counts instead. |
| Crashes near a route | **Built.** Exactly located crashes within 50 m of the route line, by severity, plus the junctions with most records. Labelled "near the route": the route is not matched to individual roads. |
| Reported incidents near a route | **Built (needs backend).** PostGIS query (`incidents_near_route`), with distance from the start, and "ahead / passed" during a journey. |
| Connected citizen reporting | **Built (needs backend).** Safety check → type (8 categories) → location (map pin or GPS) → optional text → review → submit → confirmation. Anonymous session: no name, email or phone. |
| Live public incident layer | **Built (needs backend).** Sanitised: category, location rounded to ~10 m, status; no description, no reporter. Last 48 h. Distinct ochre "!" markers; states: plausible, verified active, cleared, expired/nullified. Refreshes every 20 s. |
| Test mode | **Built.** TEST reports are flagged in the database and are hidden from the public layer unless test mode is switched on. |
| Intelligence live review queue | **Built (needs backend).** Staff sign-in; realtime queue; filters and search; time to expiry; read-only original; historical context within 100 m; investigator notes; verify / nullify / active / cleared / unknown with a mandatory reason; full chronological audit history. |
| Append-only records and permissions | **Built and tested** (17 database tests). |
| 24 h expiry | **Built and tested** (scheduled job every 5 min + status derived on read). |
| Google Maps view, My Maps export, Google Maps handoff | **Kept unchanged.** The Google view shows historical layers; reported incidents are on the GeoPulse map. |
| HERE Traffic, Waze for Cities | **Not integrated** (future, needs licensing and your approval). |

## 2. Architecture

```
Browser (GitHub Pages, static)                Supabase (free plan)
 React + TypeScript + MapLibre ──────────────▶ Postgres + PostGIS
   historical CBS data: static JSON             reports (append-only original)
   publishable key only                         report_events (verification / incident / redaction)
   │                                            annotations (investigator notes)
   │  supabase-js: RLS-governed reads/writes    user_roles (officer / reviewer / admin)
   │  Realtime: staff queue, citizen's own      public_incidents() sanitised projection
   │                                            incidents_near_route() PostGIS
   │                                            pg_cron: expire_reports() every 5 min
   └─ functions.invoke("route") ─────────────▶ Edge Function "route" ──▶ api.heigit.org (ORS key held here)
```

- Current status is **derived from the event history**, never stored on the report.
- `review_report()` is the only way to change status: reviewer or admin only, reason required, previous status recorded server-side, row locked against concurrent reviews.
- Triggers refuse UPDATE and DELETE on originals, events and notes for every role. The single exception is `redact_report()` (admin only, clears the free-text description and logs who and why).
- Server sets reporter, submission time and expiry. Inserts are validated (Tel Aviv-Yafo area, category list, 280 characters, no phone / ID / plate-like numbers) and rate-limited (1 per minute, 5 per hour per reporter).
- **Honest limit:** someone with direct database-owner access (the Supabase project owner) can still disable triggers. The design stops ordinary officers, reviewers and citizens from silently changing records; it is not tamper-proof against infrastructure administrators.

Routing provider, verified 28 Dec 2026: `POST https://api.heigit.org/openrouteservice/v2/directions/{foot-walking|cycling-regular|driving-car}/geojson`, key in the `Authorization` header. The old `api.openrouteservice.org` returns `410 Gone`. HeiGIT Standard plan: free, 2,000 directions per day, 40 per minute; HeiGIT has no paid plans. HeiGIT's FAQ says public apps must keep the key server-side, which is why the Edge Function exists.

## 3. Setup (about 20 minutes, all free, no card)

Never paste passwords or secret keys into chat. Put them only where these steps say.

**A. Supabase project**
1. Go to https://supabase.com → **Start your project** → sign in with GitHub.
2. **New project**: name `geopulse`, choose a strong database password (save it in your password manager), region **Central EU (Frankfurt)**, plan **Free**. Wait about 2 minutes.
3. Left menu **SQL Editor** → **New query** → open `supabase/migrations/0001_reports.sql` from this folder, copy everything, paste, **Run**. You should see "Success. No rows returned".
4. New query again → paste `supabase/migrations/0002_cron.sql` → **Run**.
5. **Authentication → Sign In / Providers**: switch on **Allow anonymous sign-ins** → Save. (Email stays on.)
6. **Authentication → Users → Add user → Create new user**: create two demo staff accounts, for example `you+reviewer@yourmail` and `you+officer@yourmail`, each with its own password, and tick **Auto Confirm User**.
7. **SQL Editor**, new query, replace the two emails, **Run**:
   ```sql
   insert into public.user_roles (user_id, role) select id, 'reviewer' from auth.users where email = 'you+reviewer@yourmail';
   insert into public.user_roles (user_id, role) select id, 'officer'  from auth.users where email = 'you+officer@yourmail';
   ```

**B. Routing key (HeiGIT)**
1. Go to https://account.heigit.org → **Sign up** → confirm the email.
2. In the dashboard, copy your **API key** (Standard plan). It starts with `eyJ`.

**C. Routing function**
1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**. Name it exactly `route`.
2. Replace the sample code with everything in `supabase/functions/route/index.ts` → **Deploy function**.
3. Open the function → **Details**: switch **Verify JWT with legacy secret** off → Save. (The app calls it with the publishable key; the function validates every request itself.)
4. **Edge Functions → Secrets → Add new secret**: name `ORS_API_KEY`, value = your HeiGIT key → Save.

**D. Connect the app on your Mac**
1. Supabase → **Project Settings → API Keys**: copy the **Project URL** and the **Publishable key** (`sb_publishable_…`). Never use the `secret` / `service_role` key in the app.
2. Open `~/Desktop/geopulse-app/.env.local` in TextEdit and add:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxx
   E2E_REVIEWER_EMAIL=you+reviewer@yourmail
   E2E_REVIEWER_PASSWORD=the reviewer password
   ```
   The last two lines are only for the automated test, stay on your Mac and are git-ignored.
3. Tell Claude "backend ready". Claude restarts the app and runs the connected tests.

## 4. Concentration classes: investigated, not adopted

Spatial unit tested: CBS junction points (868 junctions with exactly located crashes, 2020–2024).
- The median junction has **2** recorded crashes in five years; only 131 have 5 or more.
- Ranks are unstable: of the 50 junctions with most crashes in 2020–2022, only **23** are still in the top 50 in 2023–2024.
- There are no traffic or pedestrian volumes, so counts cannot be turned into rates or risk.

Any high / medium / low cut-off would therefore be arbitrary and would mostly reflect chance and traffic volume. GeoPulse shows counts, severity and density shading, labelled "not a risk rating or a statistical hotspot test". Defensible classes would need exposure data and a method such as Empirical Bayes (documented as future work in the PRD). Fatal severity is never treated as a probability of future crashes.

## 5. Security notes

- In the browser: Supabase URL and **publishable** key only (designed to be public; access is controlled by Row Level Security). No secret keys in source or bundles; `.env.local` is git-ignored.
- ORS key: only in Supabase Edge Function secrets.
- Google Maps Demo Key: for local prototyping only (100 requests/day, not for production). It is excluded from the public build (`VITE_GOOGLE_MAPS_KEY=` at build time), so the published Google view shows "needs a key". Delete or rotate the key you pasted in chat once the demo is over.
- Abuse controls: database rate limits, input validation, the Edge Function's per-instance limit (10/min/IP), HeiGIT's own 40/min limit. A determined attacker could create many anonymous sessions; for a real deployment add CAPTCHA (Supabase supports Turnstile/hCaptcha) and IP-level limits.
- Staff accounts are demo accounts. No government officials are connected.

## 6. Tests (run 29 Dec 2026, against the real Supabase project)

| Suite | Command | Result |
|---|---|---|
| Database permissions and lifecycle (Postgres 17 + PostGIS in-process) | `npm run test:db` | **17 / 17 pass**: signed-out access refused; server-set identity and time; validation; rate limit; originals immutable even to the table owner via SQL; citizens see only their own reports; citizens and officers cannot change status; officers' notes attributed and immutable; reason mandatory; previous status recorded; original byte-identical after review; nullify logged; sanitised public projection hides test reports; PostGIS corridor query; 24 h expiry with an isolated clock; expired ≠ disproved; admin-only logged redaction; events append-only |
| Aggregation logic | `npm test` | **18 / 18 pass** (adds route location / progress maths) |
| Rendered app (Playwright, Chrome) | `npm run e2e` | **17 pass, 1 skipped** with the backend on (the skipped one is the offline-only report flow; it runs when no backend is configured). Earlier runs had timeouts caused by slow OpenFreeMap tiles (test helpers now wait for GeoPulse layers instead) and one intermittent Google Maps load failure |
| Connected, two separate sessions | `npx playwright test tests/connected.spec.ts` | **Pass** against the hosted project (anonymous citizen session + separate signed-in reviewer session). Covers phone report → reviewer on separate session → verify → status back on phone, original unchanged, history, and a citizen's direct status-change attempt being refused |
| Production build | `npm run build` | Pass |

Checked by hand against the hosted project: anonymous sign-in works; a signed-out visitor reading the `reports` table directly is refused; the `route` Edge Function returns a real HeiGIT walking route (1,074 m, about 13 min, 33 points, turn instructions) with the key held only in Supabase secrets; the expiry job is scheduled (`cron.schedule` returned job 1).

Still not proven: **Realtime push.** In the two-session test the phone sees "Verified" after opening its Saved screen, which reloads the data; a status change arriving on an already-open screen without reloading has not been tested. **pg_cron execution**: the job is scheduled but no run has been observed yet (check `select * from cron.job_run_details order by start_time desc limit 5;` in the SQL Editor).

## 7. Demonstration script

**Journey (any browser):** Navigate → Journey → From "Habima", To "Rabin Square" → Walking → Plan route. Show distance, time and turn instructions from the provider, crashes within 50 m by severity, junctions, reported incidents. Switch to Cycling: new route and counts. *Start journey* on a phone to show progress (needs location permission).

**Connected reporting (phone + laptop):**
1. Phone: Navigate → layers button → switch on **Test mode** → Report → stopped-safely check → Road collision → place the cross → description → Review → Submit. Note the reference.
2. Laptop: Intelligence → Community observations → sign in as the reviewer. The TEST report appears live with its expiry countdown.
3. Open it: original submission (read-only), historical crashes nearby. Add a note. Enter a reason → **Verify**, then **Active**.
4. Phone: Saved → My reports shows *Verified · Active*. The public map marker turns solid ochre.
5. Laptop: audit history lists submission, note, and both decisions with times and roles; the original is unchanged.
6. Expiry: shown by the database test (`npm run test:db`, "24 h expiry (isolated clock)"), or leave a test report unreviewed for 24 h.

## 8. Publishing after your approval

1. `cd ~/Desktop/geopulse-app && git switch main && git merge dev/connected`
2. Build without the Google key: `VITE_GOOGLE_MAPS_KEY= npm run build` (the Supabase URL and publishable key from `.env.local` are included; that is intended).
3. Push the code: `git push aqua main`. Push the site: copy `dist` to the `gh-pages` branch as before (Claude can do this when you approve).
4. The `route` function already allows `https://aqua-goddess.github.io` and localhost; set the optional `ALLOWED_ORIGINS` secret only if the site moves.
