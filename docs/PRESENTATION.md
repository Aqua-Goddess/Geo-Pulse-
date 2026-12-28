# GeoPulse: final iteration and development freeze (29 Dec 2026)

**GeoPulse — Mapping safety. Enabling accountability.** A participatory geospatial intelligence platform connecting citizens, communities and public authorities to identify, investigate and address road safety concerns through transparent, evidence-driven collaboration.

GeoPulse is a participatory geospatial road safety and civic accountability platform connecting everyday road users, communities and public authorities. It is an independent product design and technical feasibility proposition, not commissioned or endorsed by SAInnovation, any government body, Google or Waze.

- **GeoPulse Navigate — Awareness**: citizen navigation and historical road safety awareness.
- **GeoPulse Intelligence — Intervention**: spatial analytics, investigation and institutional decision support.
- **GeoPulse Civic — Accountability**: community participation, transparent issue tracking and corrective action.

Live prototype: https://aqua-goddess.github.io/Geo-Pulse-/connected/ · Previous working version (fallback): https://aqua-goddess.github.io/Geo-Pulse-/connected-v1/ · Demo video: `docs/demo/geopulse-connected-demo.mp4` (1 min 55 s) · Code: https://github.com/Aqua-Goddess/Geo-Pulse- (branch `dev/connected`)
Research sheets: `geopulse/02-infographics/16-competitive-positioning.html`, `17-product-ecosystem-civic.html`

## Five-minute demonstration script

Before you start: open two browser windows side by side. Left, a phone-sized window on Navigate. Right, Intelligence, signed in as the demonstration reviewer. In Navigate, open **Map layers** and switch on **Test mode**.

| Time | Step | Window | What to do | What to say |
| --- | --- | --- | --- | --- |
| 0:00 | Frame | Both | Launcher | "Mapping safety. Enabling accountability. Navigate for awareness, Civic for accountability, Intelligence for intervention. Independent prototype; institutions here are simulated." |
| 0:25 | 1. Plan a ride | Left | Journey → *Habima Square* → *Rabin Square* → Cycling → Plan route | "Real routing from openrouteservice through a server function; the key never reaches the browser." |
| 0:50 | 2. Crash history | Left | Severity row, then a junction under *View →*, then *← Back to journey* | "Police-recorded injury crashes within 50 m, from CBS. Waze also alerts on crash history, but from user reports and without severity." |
| 1:20 | 3. Report | Left | Report → safety check → *Cycling infrastructure hazard* → cross on Derekh Namir & Arlosoroff → description → Submit | "No name or phone. Test mode labels it TEST." |
| 1:50 | 4. Corroborate | Second phone | Civic → the issue → *Confirm hazard still exists* | "An independent confirmation, with its time. It helps prioritise; it is not verification." |
| 2:15 | 5. Verify | Right | Include TEST reports → open the row → reason → Verify | "The database, not the screen, decides who can verify." |
| 2:40 | 6. Department | Right | Acknowledged, then *Demo: Walking and cycling* → Assign | "A simulated department accepts responsibility. Nothing goes to a real authority." Watch the left update without a reload. |
| 3:10 | 7. In progress | Right | Action note → In progress | |
| 3:25 | 8. Resolve | Right | Evidence note → Resolved | "Resolution needs an evidence note." |
| 3:45 | 9. Confirm or dispute | Left | *Yes, it's fixed* (or *No, dispute it*, which sends it to the Disputed queue) | "The community has the last word on whether it was fixed." |
| 4:10 | 10. History | Both | Scroll the timeline and the crash context; show the reviewer's audit history | "Every step dated, with its role, reason and result. The original report never changes." |
| 4:40 | Close | Both | Research sheet 16 | "Each capability exists somewhere; GeoPulse joins them on official crash data." |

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
| Roles enforced by the database | Implemented | Row Level Security and checked functions; tested with 23 database tests |
| Departments and reviewers | Simulated | Demonstration accounts and labels only; no real authority, nothing sent anywhere |
| Demonstration mode | Simulated data | Test reports are labelled TEST and hidden from the public by default |
| Live status sync between citizen and reviewer | Implemented and tested | Two separate browser sessions: the citizen's open issue page showed "Assigned" 1.2 s after the reviewer clicked, with no reload (Realtime). Other viewers refresh every 10 s |
| Background navigation, rerouting, turn-by-turn guidance | Not built | Progress only while the screen is open |
| Captcha, Hebrew right-to-left interface, real authority integration | Not built | Future scope |
| User demand, willingness to pay, pilot partner | Unvalidated | No interviews have been done |

## Regression test record (29 Dec 2026, against the hosted Supabase project)

| Suite | Command | Result |
| --- | --- | --- |
| Database permissions and lifecycle (Postgres 17 + PostGIS, in-process) | `npm run test:db` | 23 / 23 pass: the 17 existing checks plus Civic permissions, confirm and dispute (reporter and confirming community members), no duplicate confirmations, corroboration never changing verification, persistent listing after expiry, and timeline privacy |
| Aggregation logic | `npm test` | Pass |
| Type check and production build | `npx tsc --noEmit`, `npx vite build` | Pass |
| Rendered app, existing features (Playwright, Chrome) | `npx playwright test` | 18 pass, 1 skipped (the offline-only report flow, which runs only without a backend) |
| Two sessions: report, verify, status back to the phone | `tests/connected.spec.ts` | Pass |
| Three sessions: citizen, neighbour and reviewer, all eight demo steps | `tests/connected.spec.ts` | Pass; live update measured at 0.8 s with no reload |

Not tested: the Google Maps view shows historical crashes only, not Civic issues; Civic markers appear on the GeoPulse map. Every test run adds TEST reports to the database; they are hidden from the public by default.

## Competitive positioning

Google Maps, Apple Maps and Waze already let drivers report crashes and hazards; Waze already alerts drivers to roads with a history of crashes and partners with cities through Waze for Cities, a free data-sharing partnership. FixMyStreet and SeeClickFix already route civic reports to councils and track them to resolution. None of these capabilities is unique to GeoPulse on its own. GeoPulse's proposed differentiation is their combination in one road safety-focused, participatory geospatial intelligence ecosystem: official police-recorded crash severity (Waze's crash history is based on user reports and does not separate major from minor crashes), GIS investigation for authorities, walking and cycling as first-class journeys, and a public accountability trail that keeps verification and resolution separate. Sources and method: research sheet 16.

## Final refinement (freeze)

- **Civic issue page:** status grid (verification, resolution, responsible department marked Simulated); a prominent "Confirm hazard still exists" action for eligible community members, once per person, with the number of independent confirmations and the latest confirmation time; confirmations never change verification; people who confirmed a hazard, as well as the reporter, can confirm or dispute a resolution.
- **Accountability timeline:** every event shows the action, date and time, role or department, the reason or evidence note, and the resulting status; an empty state explains what the issue is waiting for.
- **Historical context:** total crashes nearby, fatal, severe and light breakdown, distance (50 m) and period (2020–2024), the required disclaimer, and an expandable "About this data" with method and source.
- **Reliability:** when WebGL is unavailable, both maps show a clear message and the rest of the app keeps working.
- **Design system:** Avenir type scale and Carbon spacing tokens, set centrally (see DESIGN-TOKENS.md).

## Live synchronisation (tested 29 Dec 2026, separate browser sessions)

| Check | Result |
| --- | --- |
| A new report appears in the reviewer queue | Works (Realtime) |
| Community confirmations update on the reporter's open issue page | Works (within the 10-second refresh) |
| Verification reaches the citizen | Works without a reload |
| Corrective action appears in the timeline | Works without a reload; "Assigned" appeared 0.8 s after the reviewer's click |
| Resolution and dispute events | Work in both directions; disputes appear in the reviewer's Disputed queue |

Instant updates reach the reporter's own issue (and staff) through Realtime; everyone else sees changes within 10 seconds through the refresh. No status change requires a manual reload.

## Final build: map-based route planning and GeoPulse Command (29 Dec 2026)

Live: https://aqua-goddess.github.io/Geo-Pulse-/connected/ · GeoPulse Command: `#/command` (super administrators only) · Fallback before this build: https://aqua-goddess.github.io/Geo-Pulse-/connected-v2/ (code tag `stable-pre-command`).

### Demonstration guide (about 3 minutes, after the main script)

1. **Journey → Select on map.** Tap the map for A, then B. The route, distance, time and crashes within 50 m appear. Drag B a little: one recalculation when you drop it.
2. **Customise route.** Tap the map to add a waypoint, or use *Add waypoint mid-route*. Drag it towards a preferred street, or select it and use the arrow buttons (20 m steps). *Undo* steps back; *Done: use this route* ends editing. Say: "This is a preference, not a safer route; the crash count is the same 50 m corridor method."
3. **Multi-level verification.** In Intelligence, a report verified by reviewer@ shows *Single verification*; reviewer2@ verifies it too: *Double verification*. If another reviewer nullifies it, it shows *Conflicting assessments* and cannot be resolved until reconciled. Each reviewer counts once.
4. **GeoPulse Command** (sign in as superadmin@). *Overview*: public and demonstration counts side by side. *Review officers*: last recorded sign-in and activity, assigned, pending and completed reviews; manage roles with a reason. *Report registry*: filter, open a report's history, request further review from a named reviewer. *Geography*: group by road, area or month; *Use the map view as the area*. *Verification policy*: raise a category to two or three reviewers. *Audit*: search every logged event.

### What was implemented, simulated or left for later

| Capability | Status | Notes |
| --- | --- | --- |
| Select start and destination on the map, A and B markers | Implemented and tested | Tap to place; drag or arrow-button to move; undo, reset, done |
| Waypoints (up to 5), drag towards preferred roads | Implemented and tested | Recalculates on drop only, never while dragging; panning never moves points |
| Walking, cycling and driving with waypoints | Implemented | openrouteservice via the server function; points too far from a usable road get a clear message |
| Crash and incident counts recalculated per route | Implemented and tested | Same 50 m corridor; no safety ratings |
| Draggable route line | Not built | Draggable waypoint markers are used instead, as the brief allowed |
| Multi-level verification by distinct reviewers | Implemented and tested | Single, double, triple; repeats refused; conflicts shown, never decided by majority |
| Configurable verification policy | Implemented and tested | Per category, 1 to 3, default 1; changes logged |
| Super admin roles, review requests, governance log | Implemented and tested | Enforced in the database; at least one super admin always kept |
| Command overview, roster, registry, geography, audit | Implemented and tested | Admin-only database functions; citizens anonymous; no IPs or tokens |
| Road and area of a report | Implemented | OpenStreetMap reverse lookup, cached; "Unknown" or "Unassigned" where not established |
| Staff sign-in events in the audit | Partly | Last sign-in comes from Supabase Authentication; individual sign-in events appear only if Supabase's auth audit log is available to the database |
| Creating staff accounts from Command | Not built | Accounts are created in Supabase Authentication; Command grants and removes roles |
| Online presence, keystroke or device tracking | Deliberately not built | Only recorded sign-ins and recorded actions are shown, labelled as such |

### Tests (29 Dec 2026, hosted backend)

Database 28/28 (adds distinct-reviewer counting, repeat refusal, conflicts, policy, roles, review requests, admin-only views and anonymity). Browser 20 passed, 1 offline-only skipped, including the map planner (tap, drag with no requests mid-drag, waypoint, keyboard nudge, undo, cycling) and a four-session Command test (citizen, two reviewers, super admin). Logic tests, type check and build pass; no secrets in the code or the published build.
