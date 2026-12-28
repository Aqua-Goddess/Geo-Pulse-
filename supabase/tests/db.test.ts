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
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth, extensions to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`);
await db.exec(readFileSync(new URL("../migrations/0001_reports.sql", import.meta.url), "utf8"));

const U = { citizenA: "00000000-0000-0000-0000-00000000000a", citizenB: "00000000-0000-0000-0000-00000000000b", citizenC: "00000000-0000-0000-0000-00000000000c",
  officer: "00000000-0000-0000-0000-0000000000f1", reviewer: "00000000-0000-0000-0000-0000000000e1", admin: "00000000-0000-0000-0000-0000000000ad" };
await db.exec(`insert into auth.users values ${Object.values(U).map((u) => `('${u}')`).join(",")};
  insert into public.user_roles values ('${U.officer}','officer'), ('${U.reviewer}','reviewer'), ('${U.admin}','admin');`);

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
    await denied(() => q(`select public.review_report($1,'verification','verified','again')`, [A.id]), /already verified/);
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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
