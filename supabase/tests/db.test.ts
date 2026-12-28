// Database permission and lifecycle tests: real Postgres 17 + PostGIS in-process (PGlite), running the
// migration as Supabase would, with the auth schema stubbed. Run: npm run test:db
import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const db = await PGlite.create({ extensions: { postgis } });
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth; create schema extensions;
  create table auth.users (id uuid primary key, email text, last_sign_in_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth, extensions to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`);
for (const f of ["0001_reports.sql", "0004_civic.sql", "0005_civic_refine.sql", "0006_departments.sql", "0007_command.sql"]) await db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));

const U = { citizenA: "00000000-0000-0000-0000-00000000000a", citizenB: "00000000-0000-0000-0000-00000000000b", citizenC: "00000000-0000-0000-0000-00000000000c", citizenD: "00000000-0000-0000-0000-00000000000d",
  officer: "00000000-0000-0000-0000-0000000000f1", reviewer: "00000000-0000-0000-0000-0000000000e1", reviewer2: "00000000-0000-0000-0000-0000000000e2", citizenE: "00000000-0000-0000-0000-00000000000e", newstaff: "00000000-0000-0000-0000-0000000000a1", admin: "00000000-0000-0000-0000-0000000000ad" };
await db.exec(`insert into auth.users values ${Object.values(U).map((u) => `('${u}')`).join(",")};
  insert into public.user_roles values ('${U.officer}','officer'), ('${U.reviewer}','reviewer'), ('${U.reviewer2}','reviewer'), ('${U.admin}','admin');
  update auth.users set email = 'u' || right(id::text, 2) || '@example.com';`);

let pass = 0, fail = 0;
async function as<T>(who: keyof typeof U | "anon", fn: () => Promise<T>): Promise<T> {
  await db.exec(who === "anon" ? `reset request.jwt.claim.sub; set role anon;` : `set request.jwt.claim.sub = '${U[who]}'; set role authenticated;`);
  try { return await fn(); } finally { await db.exec(`reset role; reset request.jwt.claim.sub;`); }
}
const q = (sql: string, p: unknown[] = []) => db.query<any>(sql, p).then((r) => r.rows);
async function t(name: string, fn: () => Promise<void>) {
  try { await fn(); pass++; console.log("PASS", name); } catch (e) { fail++; console.log("FAIL", name, "→", (e as Error).message); }
}
async function denied(fn: () => Promise<unknown>, re = /./) {
  try { await fn(); } catch (e) { assert.match((e as Error).message, re); return; }
  throw new Error("expected the database to refuse this");
}
const ins = (cat = "pothole", lat = 32.0735, lon = 34.7818, desc: string | null = "Large pothole in right lane", test = true) =>
  q(`insert into public.reports (category, lat, lon, location_source, location_accuracy_m, description, is_test, submitted_at, reporter_id)
     values ($1,$2,$3,'map_pin',15,$4,$5,'2000-01-01','${U.admin}') returning *`, [cat, lat, lon, desc, test]).then((r) => r[0]);

let A: any, B: any;
await t("signed-out visitor cannot submit or read reports", async () => {
  await as("anon", async () => { await denied(() => ins(), /permission denied/); await denied(() => q("select * from public.reports"), /permission denied/); });
});
await t("citizen submits; server sets reporter, timestamp and 24 h expiry", async () => {
  A = await as("citizenA", () => ins());
  assert.equal(A.reporter_id, U.citizenA, "reporter forced to signed-in user");
  assert.ok(new Date(A.submitted_at).getFullYear() >= 2026, "client timestamp ignored");
  assert.equal(new Date(A.expires_at).getTime() - new Date(A.submitted_at).getTime(), 24 * 3600 * 1000);
});
await t("validation: outside Tel Aviv-Yafo, unknown category, long text, ID/plate numbers are refused", async () => {
  await as("citizenB", async () => {
    await denied(() => ins("pothole", 31.5, 34.8), /check constraint/);
    await denied(() => ins("explosion"), /check constraint/);
    await denied(() => ins("other", 32.07, 34.78, "x".repeat(281)), /check constraint/);
    await denied(() => ins("collision", 32.07, 34.78, "car 12-345-67 hit a pole"), /registration numbers/);
  });
});
await t("rate limit: a second report within 60 s is refused", async () => {
  await as("citizenA", async () => { await denied(() => ins("other"), /wait a minute/); });
});
await t("citizen cannot edit or delete their own original report", async () => {
  await as("citizenA", async () => {
    await denied(() => q(`update public.reports set description = 'changed' where id = $1`, [A.id]), /permission denied/);
    await denied(() => q(`delete from public.reports where id = $1`, [A.id]), /permission denied/);
  });
});
await t("even the database owner cannot change an original through normal SQL", async () => {
  await denied(() => q(`update public.reports set category = 'other' where id = $1`, [A.id]), /cannot be changed/);
  await denied(() => q(`delete from public.reports where id = $1`, [A.id]), /cannot be changed/);
});
await t("citizens see only their own reports", async () => {
  B = await as("citizenB", () => ins("signals", 32.0800, 34.7800, null));
  const seen = await as("citizenB", () => q(`select id from public.reports`));
  assert.deepEqual(seen.map((r) => r.id), [B.id]);
});
await t("citizen and officer cannot change status or write events directly", async () => {
  for (const who of ["citizenA", "officer"] as const) await as(who, async () => {
    await denied(() => q(`select public.review_report($1,'verification','verified','looks right')`, [A.id]), /Only authorised reviewers/);
    await denied(() => q(`insert into public.report_events (report_id, kind, new_status, actor_role, reason) values ($1,'verification','verified','reviewer','x x x')`, [A.id]), /permission denied/);
  });
});
await t("officer monitors all reports and adds notes, attributed to them", async () => {
  const n = await as("officer", async () => {
    assert.equal((await q(`select count(*)::int c from public.report_state`))[0].c, 2);
    return (await q(`insert into public.annotations (report_id, note, author_id) values ($1, 'Checked CCTV request', '${U.citizenA}') returning *`, [A.id]))[0];
  });
  assert.equal(n.author_id, U.officer);
  await as("citizenA", async () => { assert.equal((await q(`select * from public.annotations`)).length, 0, "citizens cannot read officer notes"); });
  await as("officer", async () => { await denied(() => q(`update public.annotations set note = 'x' where id = $1`, [n.id]), /permission denied/); });
});
await t("reviewer: reason is mandatory; verify records previous status; original unchanged", async () => {
  const before = (await q(`select to_jsonb(r) j from public.reports r where id = $1`, [A.id]))[0].j;
  await as("reviewer", async () => {
    await denied(() => q(`select public.review_report($1,'verification','verified','')`, [A.id]), /reason is required/);
    await denied(() => q(`select public.review_report($1,'incident','active','on site')`, [A.id]), /Only verified/);
    const ev = (await q(`select * from public.review_report($1,'verification','verified','Confirmed by second report and photo')`, [A.id]))[0];
    assert.equal(ev.prev_status, "plausible"); assert.equal(ev.new_status, "verified"); assert.equal(ev.actor_id, U.reviewer);
    await denied(() => q(`select public.review_report($1,'verification','verified','again')`, [A.id]), /already recorded verified/);
    await q(`select public.review_report($1,'incident','active','Crew dispatched')`, [A.id]);
  });
  const after = (await q(`select to_jsonb(r) j from public.reports r where id = $1`, [A.id]))[0].j;
  assert.deepEqual(after, before, "original submission byte-for-byte unchanged");
});
await t("citizen sees their own report's status history, not others'", async () => {
  const st = await as("citizenA", () => q(`select verification, incident from public.report_state where id = $1`, [A.id]));
  assert.deepEqual(st[0], { verification: "verified", incident: "active" });
  assert.equal((await as("citizenA", () => q(`select * from public.report_events`))).length, 2);
  assert.equal((await as("citizenB", () => q(`select * from public.report_events`))).length, 0);
});
await t("nullify requires a reason and is logged", async () => {
  await as("reviewer", async () => {
    await denied(() => q(`select public.review_report($1,'verification','nullified',null)`, [B.id]), /reason is required/);
    await q(`select public.review_report($1,'verification','nullified','Signals checked by city engineer, working')`, [B.id]);
  });
  assert.equal((await q(`select verification from public.report_state where id = $1`, [B.id]))[0].verification, "nullified");
});
await t("public projection: no description or reporter, rounded location, test reports hidden by default", async () => {
  const C = await as("citizenC", () => ins("crossing", 32.091234, 34.781234, "Zebra paint gone", false));
  await as("anon", async () => {
    const pub = await q(`select * from public.public_incidents()`);
    assert.deepEqual(pub.map((r) => r.id), [C.id], "only the non-test report");
    assert.ok(!("description" in pub[0]) && !("reporter_id" in pub[0]));
    assert.equal(pub[0].lat, 32.0912);
    assert.equal((await q(`select * from public.public_incidents(true)`)).length, 3);
  });
});
await t("PostGIS: incidents within 50 m of a route, with distance along it", async () => {
  const line = JSON.stringify({ type: "LineString", coordinates: [[34.7818, 32.0700], [34.7818, 32.0770]] }); // passes report A
  const near = await as("anon", () => q(`select id, distance_m, along_m from public.incidents_near_route($1::jsonb, 50, true)`, [line]));
  assert.deepEqual(near.map((r) => r.id), [A.id], "B (~200 m away) and C (~2 km) excluded");
  assert.ok(near[0].distance_m < 5 && Math.abs(near[0].along_m - 389) < 5, `along ${near[0].along_m}`);
});
await t("24 h expiry (isolated clock): unreviewed → expired_unverified by system; reviewed ones untouched", async () => {
  const later = "now()::timestamptz + interval '25 hours'";
  const n = (await q(`select public.expire_reports(${later}) n`))[0].n;
  const ev = await q(`select r.category, e.* from public.report_events e join public.reports r on r.id = e.report_id where e.actor_role = 'system' order by e.id`);
  assert.ok(ev.some((e) => e.category === "crossing" && e.new_status === "expired_unverified" && e.actor_id === null), "C expired");
  assert.ok(!ev.some((e) => e.kind === "verification" && e.report_id === A.id), "verified report not expired");
  assert.ok(ev.some((e) => e.report_id === A.id && e.kind === "incident" && e.new_status === "unknown"), "active lapses to unknown after 6 h unreviewed");
  assert.equal(n, ev.length);
  assert.equal((await q(`select public.expire_reports(${later}) n`))[0].n, 0, "idempotent");
});
await t("expired report can still be verified later (expired ≠ disproved)", async () => {
  const C = (await q(`select id from public.reports where category = 'crossing'`))[0];
  const ev = await as("reviewer", () => q(`select * from public.review_report($1,'verification','verified','Late confirmation from patrol')`, [C.id]));
  assert.equal(ev[0].prev_status, "expired_unverified");
});
await t("events are append-only; redaction is admin-only, logged, and touches only the description", async () => {
  await as("reviewer", async () => { await denied(() => q(`select public.redact_report($1,'privacy request')`, [A.id]), /Only administrators/); });
  const before = (await q(`select to_jsonb(r) - 'description' j from public.reports r where id = $1`, [A.id]))[0].j;
  await as("admin", () => q(`select public.redact_report($1,'Reporter asked to remove text')`, [A.id]));
  const after = (await q(`select description, to_jsonb(r) - 'description' j from public.reports r where id = $1`, [A.id]))[0];
  assert.equal(after.description, null); assert.deepEqual(after.j, before);
  assert.equal((await q(`select count(*)::int c from public.report_events where kind = 'redaction'`))[0].c, 1);
  await denied(() => q(`update public.report_events set reason = 'rewritten'`), /cannot be changed/);
  await denied(() => q(`delete from public.report_events`), /cannot be changed/);
});

// ── GeoPulse Civic (0004) ──
let D: any;
const rv = (id: string, kind: string, s: string, why: string, dept: string | null = null) =>
  q(`select * from public.review_report($1,$2,$3,$4,$5)`, [id, kind, s, why, dept]);
await t("civic: citizens and officers cannot move resolution; reviewer must verify first; assigning needs a department", async () => {
  await as("citizenA", () => denied(() => rv(A.id, "resolution", "assigned", "doing it", "Demo: Roads maintenance"), /Only authorised reviewers/));
  await as("officer", () => denied(() => rv(A.id, "resolution", "assigned", "doing it", "Demo: Roads maintenance"), /Only authorised reviewers/));
  D = await as("citizenD", () => ins("pothole", 32.07, 34.78, "Deep pothole near the crossing"));
  await as("reviewer", async () => {
    await denied(() => rv(D.id, "resolution", "assigned", "to roads", "Demo: Roads maintenance"), /Verify the report/);
    await rv(D.id, "resolution", "acknowledged", "Seen, awaiting verification");
    await denied(() => rv(B.id, "resolution", "acknowledged", "seen"), /nullified report cannot/);
    await denied(() => rv(A.id, "resolution", "assigned", "to roads"), /Choose a department/);
    await denied(() => rv(A.id, "resolution", "assigned", "to roads", "City Hall"), /check constraint/);
    const before = (await q(`select description from public.reports where id = $1`, [A.id]))[0].description;
    const ev = (await rv(A.id, "resolution", "assigned", "Assigned for repair", "Fire and rescue"))[0];
    assert.equal(ev.prev_status, "open"); assert.equal(ev.department, "Fire and rescue");
    await rv(A.id, "resolution", "in_progress", "Crew scheduled");
    await rv(A.id, "resolution", "resolved", "Evidence: patched, photo on file");
    const st = (await q(`select resolution, department, description from public.report_state where id = $1`, [A.id]))[0];
    assert.equal(st.resolution, "resolved"); assert.equal(st.department, "Fire and rescue");
    assert.equal(st.description, before, "original unchanged");
  });
});
await t("civic: only the reporter can confirm or dispute, and only a resolved issue", async () => {
  await as("citizenB", () => denied(() => q(`select public.citizen_respond($1,false,'not fixed')`, [A.id]), /Only the reporter or people who confirmed/));
  await as("citizenA", async () => {
    await denied(() => q(`select public.citizen_respond($1,false,'')`, [A.id]), /Say briefly/);
    await denied(() => q(`select public.citizen_respond($1,false,'call 054 123 4567')`, [A.id]), /registration numbers/);
    await q(`select public.citizen_respond($1,false,'Still broken at the kerb')`, [A.id]);
    assert.equal((await q(`select public.resolution_of($1) r`, [A.id]))[0].r, "disputed");
    await denied(() => q(`select public.citizen_respond($1,true,null)`, [A.id]), /Only a resolved issue/);
  });
  await as("reviewer", () => rv(A.id, "resolution", "resolved", "Re-inspected after dispute, kerb repaired"));
  await as("citizenA", () => q(`select public.citizen_respond($1,true,null)`, [A.id]));
  const st = await as("citizenA", () => q(`select confirmed, resolution from public.civic_issues(true) where id = $1`, [A.id]));
  assert.equal(st[0].confirmed, true); assert.equal(st[0].resolution, "resolved");
});
await t("civic: corroboration once per person, never on your own report", async () => {
  await as("citizenA", () => denied(() => q(`insert into public.corroborations (report_id) values ($1)`, [A.id]), /own report/));
  await as("citizenB", async () => {
    await q(`insert into public.corroborations (report_id, user_id) values ($1, $2)`, [A.id, U.citizenC]); // user_id forced server-side
    await denied(() => q(`insert into public.corroborations (report_id) values ($1)`, [A.id]), /duplicate key/);
    const r = (await q(`select corroborations, corroborated_by_me from public.civic_issues(true) where id = $1`, [A.id]))[0];
    assert.equal(r.corroborations, 1); assert.equal(r.corroborated_by_me, true);
  });
  await as("anon", () => denied(() => q(`insert into public.corroborations (report_id) values ($1)`, [A.id]), /permission denied/));
});
await t("civic list: unreviewed reports stay listed after expiry; nullified hidden; test hidden by default", async () => {
  await as("anon", async () => {
    await q(`select * from public.civic_issues(true)`); // signed-out visitors can read the public view
  });
  await q(`select public.expire_reports(now() + interval '25 hours')`);
  const rows = await as("citizenB", () => q(`select id, verification, resolution from public.civic_issues(true)`));
  const d = rows.find((r: any) => r.id === D.id);
  assert.ok(d, "expired, unverified report still listed"); assert.equal(d.verification, "expired_unverified"); assert.equal(d.resolution, "acknowledged");
  assert.ok(!rows.some((r: any) => r.id === B.id), "nullified report not listed");
  const pub = await as("citizenB", () => q(`select is_test from public.civic_issues(false)`));
  assert.ok(pub.every((r: any) => r.is_test === false), "test reports hidden by default");
});
await t("civic timeline: staff notes public; a citizen's own words only to them and staff", async () => {
  const other = await as("citizenB", () => q(`select * from public.civic_timeline($1)`, [A.id]));
  assert.equal(other[0].kind, "submitted");
  const dispute = other.find((e: any) => e.new_status === "disputed");
  assert.equal(dispute.actor_role, "citizen"); assert.equal(dispute.note, null);
  assert.ok(other.some((e: any) => e.department === "Fire and rescue" && e.note === "Assigned for repair"));
  assert.ok(!other.some((e: any) => e.kind === "redaction"));
  const own = await as("citizenA", () => q(`select * from public.civic_timeline($1)`, [A.id]));
  assert.equal(own.find((e: any) => e.new_status === "disputed").note, "Still broken at the kerb");
  assert.equal((await as("citizenB", () => q(`select * from public.civic_timeline($1)`, [B.id]))).length, 0, "nullified report has no public timeline");
});

await t("civic refine: a community member who confirmed the hazard can dispute or confirm the fix, once; others cannot", async () => {
  await as("citizenB", async () => {
    const r = (await q(`select corroborations, last_corroborated, can_respond from public.civic_issues(true) where id = $1`, [A.id]))[0];
    assert.equal(r.corroborations, 1); assert.ok(r.last_corroborated, "latest confirmation time shown"); assert.equal(r.can_respond, true);
    await q(`select public.citizen_respond($1,false,'Pothole has opened again')`, [A.id]);
  });
  assert.equal((await q(`select public.resolution_of($1) r`, [A.id]))[0].r, "disputed");
  assert.equal((await q(`select public.verification_of(id, expires_at) v from public.reports where id = $1`, [A.id]))[0].v, "verified", "corroboration and disputes never change verification");
  await as("reviewer", () => rv(A.id, "resolution", "resolved", "Second repair, photo on file"));
  await as("citizenB", async () => {
    assert.equal((await q(`select confirmed from public.civic_issues(true) where id = $1`, [A.id]))[0].confirmed, false, "earlier confirmation does not carry over a new resolution");
    await q(`select public.citizen_respond($1,true,null)`, [A.id]);
    await denied(() => q(`select public.citizen_respond($1,true,null)`, [A.id]), /already confirmed/);
  });
  await as("citizenC", async () => {
    assert.equal((await q(`select can_respond from public.civic_issues(true) where id = $1`, [A.id]))[0].can_respond, false);
    await denied(() => q(`select public.citizen_respond($1,false,'not fixed')`, [A.id]), /Only the reporter or people who confirmed/);
  });
});

// ── GeoPulse Command (0007) ──
let E: any;
await t("multi-level: counts distinct reviewers; repeats refused; conflicts shown, not out-voted", async () => {
  E = await as("citizenE", () => ins("signals", 32.07, 34.78, "Signal stuck on red"));
  const lvl = async () => (await q(`select verification, verification_level from public.report_state where id = $1`, [E.id]))[0];
  await as("reviewer", () => rv(E.id, "verification", "verified", "Seen on camera"));
  assert.deepEqual(await lvl(), { verification: "verified", verification_level: 1 });
  await as("reviewer", () => denied(() => rv(E.id, "verification", "verified", "again"), /already recorded verified/));
  assert.equal((await lvl()).verification_level, 1, "repeat submissions do not raise the count");
  await as("reviewer2", () => rv(E.id, "verification", "verified", "Confirmed on site"));
  assert.equal((await lvl()).verification_level, 2);
  await as("admin", () => rv(E.id, "verification", "nullified", "Signal works when tested"));
  assert.deepEqual(await lvl(), { verification: "conflicting", verification_level: 2 }, "a 2-to-1 majority is not treated as truth");
  await as("reviewer", () => denied(() => rv(E.id, "resolution", "acknowledged", "seen"), /conflicting report cannot/));
  await as("admin", () => rv(E.id, "verification", "verified", "Re-tested at peak hour: fault confirmed"));
  assert.deepEqual(await lvl(), { verification: "verified", verification_level: 3 });
});
await t("policy: only the super admin sets required verifications; every change is logged and permanent", async () => {
  await as("reviewer", () => denied(() => q(`select public.set_verification_policy('pothole', 2, 'raise bar')`), /super administrator/));
  await as("admin", () => q(`select public.set_verification_policy('pothole', 2, 'Potholes need two reviewers')`));
  assert.equal((await q(`select public.required_reviews('pothole') n`))[0].n, 2);
  assert.equal((await q(`select public.required_reviews('signals') n`))[0].n, 1, "default is one");
  const g = await q(`select * from public.governance_events where kind = 'policy'`); assert.equal(g[0].old_value, "1"); assert.equal(g[0].new_value, "2");
  await denied(() => q(`delete from public.governance_events`), /cannot be changed/);
});
await t("roles: super admin grants and removes roles with a reason; others cannot; the last admin cannot be removed", async () => {
  await db.exec(`update auth.users set email = 'new.staff@example.com' where id = '${U.newstaff}'`);
  await as("reviewer", () => denied(() => q(`select public.set_staff_role('new.staff@example.com', 'reviewer', 'promote')`), /super administrator/));
  await as("admin", async () => {
    await q(`select public.set_staff_role('new.staff@example.com', 'reviewer', 'Joins the review team')`);
    await q(`select public.set_staff_role('new.staff@example.com', null, 'Left the review team')`);
    await denied(() => q(`select public.set_staff_role($1, 'reviewer', 'step down')`, [`u${U.admin.slice(-2)}@example.com`]), /at least one super administrator/);
  });
  assert.equal((await q(`select count(*)::int n from public.governance_events where kind = 'role'`))[0].n, 2);
  assert.equal((await q(`select count(*)::int n from public.user_roles where user_id = $1`, [U.newstaff]))[0].n, 0);
});
await t("review requests: assigned to a reviewer, pending until that reviewer assesses; internal, not public", async () => {
  await as("officer", () => denied(() => q(`select public.request_review($1, null, 'check')`, [E.id]), /super administrator/));
  await as("admin", () => q(`select public.request_review($1, $2, 'Please assess independently')`, [D.id, `u${U.reviewer2.slice(-2)}@example.com`]));
  let row = await as("admin", () => q(`select open_request, assignee_email from public.command_reports(true) where id = $1`, [D.id]));
  assert.equal(row[0].open_request, true); assert.equal(row[0].assignee_email, `u${U.reviewer2.slice(-2)}@example.com`);
  let me = (await as("admin", () => q(`select pending, assigned from public.command_roster() where user_id = $1`, [U.reviewer2])))[0];
  assert.deepEqual(me, { pending: 1, assigned: 1 });
  await as("reviewer2", () => rv(D.id, "verification", "verified", "Independent check done"));
  row = await as("admin", () => q(`select open_request from public.command_reports(true) where id = $1`, [D.id]));
  assert.equal(row[0].open_request, false);
  me = (await as("admin", () => q(`select pending from public.command_roster() where user_id = $1`, [U.reviewer2])))[0];
  assert.equal(me.pending, 0);
  const pub = await as("citizenB", () => q(`select kind from public.civic_timeline($1)`, [D.id]));
  assert.ok(!pub.some((e: any) => e.kind === "review_request"), "review requests stay internal");
});
await t("command views: super admin only; no reporter identifiers; citizens anonymous in the audit", async () => {
  await as("reviewer", () => denied(() => q(`select * from public.command_reports(true)`), /super administrator/));
  await as("officer", () => denied(() => q(`select * from public.command_audit(50)`), /super administrator/));
  await as("anon", () => denied(() => q(`select * from public.command_roster()`), /permission denied/));
  const rows = await as("admin", () => q(`select * from public.command_reports(true)`));
  assert.ok(rows.length > 0); assert.ok(!("reporter_id" in rows[0]), "reporter identifiers are not returned");
  assert.ok(rows.every((r: any) => r.reporter_type === "Citizen (anonymous)" || r.reporter_type === "Staff"));
  const audit = await as("admin", () => q(`select * from public.command_audit(500)`));
  assert.ok(audit.some((a: any) => a.kind === "role_change"));
  assert.ok(audit.filter((a: any) => a.kind === "submission").every((a: any) => a.actor === "Citizen (anonymous)"));
  assert.ok(!audit.some((a: any) => String(a.actor).includes(U.citizenA)), "no citizen ids in the audit");
  await as("admin", () => denied(() => q(`update public.reports set description = 'edited' where id = $1`, [E.id]), /permission denied|cannot be changed/));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
