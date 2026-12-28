// Run: npm test  — checks the app's counting logic against the verified project totals.
import { readFileSync } from "node:fs";
import { applyFilters, bySeverity, decode, placement, toFeatures, type Filters } from "./aggregate.ts";

const raw = JSON.parse(readFileSync(new URL("../../public/data/v1/records.json", import.meta.url), "utf8"));
const all = decode(raw);
const every: Filters = { years: [2020, 2021, 2022, 2023, 2024], severities: ["1", "2", "3"], type: "all", daynight: "all" };
const ok = (name: string, cond: boolean) => { console.log(cond ? "PASS" : "FAIL", name); if (!cond) process.exitCode = 1; };

const p = placement(applyFilters(all, every));
ok("total 4,947", p.total === 4947);
ok("mapped = 4,170 exact; street 757; unknown 20", p.mapped === 4170 && p.street === 757 && p.unknown === 20);
const s = bySeverity(applyFilters(all, every));
ok("severity 82 / 960 / 3,905", s["1"] === 82 && s["2"] === 960 && s["3"] === 3905);
const fc = toFeatures(applyFilters(all, every));
const sum = fc.features.reduce((n, f) => n + (f.properties!.count as number), 0);
ok("map features carry every mapped crash once", sum === 4170);
ok("one feature per junction code (868)", fc.features.filter((f) => f.properties!.kind === "junction").length === 868);
const serious = applyFilters(all, { ...every, severities: ["1", "2"] });
ok("fatal + severe = 1,042", serious.length === 1042);
const ped = applyFilters(all, { ...every, type: "1" });
ok("pedestrian hit = 1,265 (sheet 01)", ped.length === 1265);
const y24 = bySeverity(applyFilters(all, { ...every, years: [2024] }));
ok("2024: 13 fatal, 185 severe, 384 light", y24["1"] === 13 && y24["2"] === 185 && y24["3"] === 384);

// ---------- additional aggregation tests ----------
import { crashesNearRoute, distanceToLine, locateOnLine, junctionSummaries, recordsAt, byYearSeverity, share } from "./aggregate.ts";
const js = junctionSummaries(applyFilters(all, every));
ok("junction summaries: 868 junctions totalling the junction-placed crashes", js.length === 868 && js.reduce((n, j) => n + j.total, 0) === placement(applyFilters(all, every)).junction);
ok("junction ranking ordered by recorded fatal + severe", js.every((j, i) => i === 0 || js[i - 1].serious >= j.serious));
ok("recordsAt matches summary count", recordsAt(all, "junction", js[0].key).length === js[0].total);
const yr = byYearSeverity(all, [2020, 2021, 2022, 2023, 2024]);
ok("year series sums to 4,947", yr.reduce((n, y) => n + y.c["1"] + y.c["2"] + y.c["3"], 0) === 4947);
ok("share() rounds to one decimal: 1,265 / 4,947 = 25.6%", share(1265, 4947) === 25.6);
// geometry: a point 0.001° north of an east–west segment at lat 32.08 is ~111 m away
const d = distanceToLine(32.081, 34.78, [[34.77, 32.08], [34.79, 32.08]]);
ok("distanceToLine ≈ 111 m", Math.abs(d - 111.2) < 1);
const loc = locateOnLine(32.081, 34.78, [[34.77, 32.08], [34.79, 32.08]]);
ok("locateOnLine: halfway along a ~1.89 km line, 111 m off it", Math.abs(loc.along - loc.total / 2) < 1 && Math.abs(loc.total - 1887) < 5 && Math.abs(loc.dist - 111.2) < 1);
ok("crashesNearRoute finds only exact points, all within the buffer", crashesNearRoute(all, [[34.77, 32.08], [34.79, 32.08]], 50).every((c) => c.lat !== null && distanceToLine(c.lat!, c.lon!, [[34.77, 32.08], [34.79, 32.08]]) <= 50));
const wet = applyFilters(all, { ...every, attrs: { surface: "2" } });
ok("attribute filter (wet surface) returns only wet-surface records", wet.length > 0 && wet.every((c) => c.surface === "2"));
const jan = applyFilters(all, { ...every, attrs: { month: "1" } });
ok("month filter works on numeric field", jan.length > 0 && jan.every((c) => c.month === 1));
