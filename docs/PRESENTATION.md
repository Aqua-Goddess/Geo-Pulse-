# GeoPulse: final iteration (29 Dec 2026)

GeoPulse is a participatory geospatial road safety and civic accountability platform connecting everyday road users, communities and public authorities. It is an independent product design and technical feasibility proposition, not commissioned or endorsed by SAInnovation, any government body, Google or Waze.

- **GeoPulse Navigate**: citizen navigation and historical road safety awareness.
- **GeoPulse Intelligence**: spatial analytics, investigation and institutional decision support.
- **GeoPulse Civic**: community participation, transparent issue tracking and corrective action.

Live prototype: https://aqua-goddess.github.io/Geo-Pulse-/connected/ · Code: https://github.com/Aqua-Goddess/Geo-Pulse- (branch `dev/connected`)
Research sheets: `geopulse/02-infographics/16-competitive-positioning.html`, `17-product-ecosystem-civic.html`

## Five-minute demonstration script

Before you start: open two browser windows side by side. Left, a phone-sized window on Navigate. Right, Intelligence, signed in as the demonstration reviewer. In Navigate, open **Map layers** and switch on **Test mode**.

| Time | Step | Window | What to do | What to say |
| --- | --- | --- | --- | --- |
| 0:00 | Frame | Both | Show the launcher | "One verified crash record, three products: Navigate for road users, Civic for communities, Intelligence for authorities. Independent prototype; demonstration accounts only." |
| 0:30 | 1. Plan a journey | Left | Journey → From *Habima Square* → To *Rabin Square* → Cycling → Plan route | "The route comes from openrouteservice through a server function, so the key never reaches the browser." |
| 1:00 | 2. Historical context | Left | Point at the crash count, the severity row and a junction under *View →* | "Police-recorded injury crashes within 50 m, by severity, from the CBS file. This is the past, not a safety rating. Waze has crash-history alerts too, but its own help page says they are based on user reports and do not separate major from minor crashes." |
| 1:45 | 3. Report a hazard | Left | Report → safety check → *Pedestrian crossing hazard* → place the cross → short description → Review → Submit | "No name, email or phone. Test mode labels it TEST so it never appears to the public as genuine." |
| 2:15 | 4. Reviewer verifies | Right | Community observations → tick *Include TEST reports* → open the new row → type a reason → Verify | "The original is read-only. Verify stays disabled until a reason is written; the database, not the screen, enforces who can do this." |
| 2:45 | 5. Assign | Right | Corrective action → *Demo: Walking and cycling* → action note → Assign | "A demonstration department. Nothing is sent to a real authority." |
| 3:05 | 6. Citizen timeline | Left | Civic → open the issue | "The same record, now public: verification and resolution shown apart, age and latest update, neighbours can say 'I see this too', and nearby crashes as context, never as a cause." |
| 3:35 | 7. Resolve | Right | Action note *"Evidence: kerb rebuilt, photo on file"* → In progress → Resolved | Watch the left window update without a reload. |
| 4:05 | 8. Confirm or dispute | Left | *No, dispute it* → reason → Send; then on the right open **Disputed resolutions** → re-resolve; then left *Yes, it's fixed* | "Only the reporter can confirm or dispute. Every step is a new dated entry; nothing is overwritten." |
| 4:40 | Close | Both | Show the competitive sheet | "Waze, Google and Apple Maps take reports; FixMyStreet and SeeClickFix track resolution. GeoPulse's proposition is to join these on official crash severity, GIS intelligence and a public accountability trail." |

## Implemented, simulated and unvalidated

| Capability | Status | Notes |
| --- | --- | --- |
| Historical CBS crash map, filters, junctions, density | Implemented | 4,947 crashes, Tel Aviv-Yafo 2020–2024; 777 approximate locations counted, not drawn |
| Walking, cycling and driving routes with turn instructions | Implemented | openrouteservice (HeiGIT) via Supabase Edge Function; free plan, 2,000 routes a day |
| Crashes within 50 m of a route or report | Implemented | Straight-line corridor, not matched to roads; context only |
| Anonymous hazard reporting | Implemented | Rate limit 1 a minute and 5 an hour; text filter for phone, ID and plate numbers |
| Verification: plausible, verified, nullified with a reason, expired unverified | Implemented | Expiry after 24 hours means "not reviewed", never "false"; the issue stays open in Civic |
| Resolution: open, acknowledged, assigned, in progress, resolved, disputed | Implemented | Separate from verification; reasons and evidence notes required |
| Reporter confirms or disputes a resolution | Implemented | Reporter only, enforced in the database |
| Community corroboration ("I see this too") | Implemented | Once per person, never on your own report |
| Public issue list, detail and accountability timeline | Implemented | Location rounded to about 10 m; a citizen's own words shown only to them and staff |
| Roles enforced by the database | Implemented | Row Level Security and checked functions; tested with 22 database tests |
| Departments and reviewers | Simulated | Demonstration accounts and labels only; no real authority, nothing sent anywhere |
| Demonstration mode | Simulated data | Test reports are labelled TEST and hidden from the public by default |
| Live status sync between citizen and reviewer | Implemented and tested | Two separate browser sessions: the citizen's open issue page showed "Assigned" 1.2 s after the reviewer clicked, with no reload (Realtime). Other viewers refresh every 10 s |
| Background navigation, rerouting, turn-by-turn guidance | Not built | Progress only while the screen is open |
| Captcha, Hebrew right-to-left interface, real authority integration | Not built | Future scope |
| User demand, willingness to pay, pilot partner | Unvalidated | No interviews have been done |

## Regression test record (29 Dec 2026, against the hosted Supabase project)

| Suite | Command | Result |
| --- | --- | --- |
| Database permissions and lifecycle (Postgres 17 + PostGIS, in-process) | `npm run test:db` | 22 / 22 pass: the 17 existing checks plus Civic permissions, confirm and dispute, corroboration, persistent listing after expiry, and timeline privacy |
| Aggregation logic | `npm test` | Pass |
| Type check and production build | `npx tsc --noEmit`, `npx vite build` | Pass |
| Rendered app, existing features (Playwright, Chrome) | `npx playwright test` | 18 pass, 1 skipped (the offline-only report flow, which runs only without a backend) |
| Two sessions: report, verify, status back to the phone | `tests/connected.spec.ts` | Pass |
| Three sessions: citizen, neighbour and reviewer, all eight demo steps | `tests/connected.spec.ts` | Pass; live update measured at 1.2 s with no reload |

Not tested: the Google Maps view shows historical crashes only, not Civic issues; Civic markers appear on the GeoPulse map. Every test run adds TEST reports to the database; they are hidden from the public by default.
