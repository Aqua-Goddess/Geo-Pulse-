// Pure data functions: filtering, counting and map features. No UI code here, so it can be tested in Node.
export type Sev = "1" | "2" | "3";
export interface Crash {
  id: string; year: number; month: number; severity: Sev; type: string; road: string; daynight: string; dow: string;
  lighting: string; weather: string; surface: string; speed: string; quality: string;
  junction: string | null; street: string | null; lat: number | null; lon: number | null;
}
export type AttrKey = "lighting" | "weather" | "surface" | "road" | "dow" | "month";
export interface Filters { years: number[]; severities: Sev[]; type: string; daynight: "all" | "1" | "5"; attrs?: Partial<Record<AttrKey, string>>; }
export const DEFAULT_FILTERS: Filters = { years: [2020, 2021, 2022, 2023, 2024], severities: ["1", "2", "3"], type: "all", daynight: "all", attrs: {} };
export const SEVS: Sev[] = ["1", "2", "3"];

export function decode(raw: { keys: string[]; rows: unknown[][] }): Crash[] {
  return raw.rows.map((r) => Object.fromEntries(raw.keys.map((k, i) => [k, r[i]])) as unknown as Crash);
}

export function applyFilters(all: Crash[], f: Filters): Crash[] {
  const ys = new Set(f.years), ss = new Set(f.severities);
  const at = Object.entries(f.attrs ?? {}).filter(([, v]) => v !== undefined && v !== "all") as [AttrKey, string][];
  return all.filter((c) => ys.has(c.year) && ss.has(c.severity) && (f.type === "all" || c.type === f.type) && (f.daynight === "all" || c.daynight === f.daynight)
    && at.every(([k, v]) => String(c[k]) === v));
}

/** How the filtered records are placed: exact points, junction locations, or not mappable. */
export function placement(rows: Crash[]) {
  let point = 0, junction = 0, street = 0, unknown = 0;
  for (const c of rows) {
    if (c.lat === null) { if (c.quality === "3") street++; else unknown++; }
    else if (c.junction) junction++;
    else point++;
  }
  return { total: rows.length, point, junction, street, unknown, mapped: point + junction };
}

export function bySeverity(rows: Crash[]) {
  const o: Record<Sev, number> = { "1": 0, "2": 0, "3": 0 };
  for (const c of rows) o[c.severity]++;
  return o;
}

/** GeoJSON for the map. Junction crashes share one CBS coordinate, so each junction becomes one feature (decision D-23). */
export function toFeatures(rows: Crash[]) {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  const junctions = new Map<string, { lat: number; lon: number; c: Record<Sev, number> }>();
  for (const c of rows) {
    if (c.lat === null || c.lon === null) continue; // approximate and unknown locations are never drawn
    if (c.junction) {
      const j = junctions.get(c.junction) ?? { lat: c.lat, lon: c.lon, c: { "1": 0, "2": 0, "3": 0 } };
      j.c[c.severity]++; junctions.set(c.junction, j);
    } else {
      features.push({ type: "Feature", id: features.length + 1, geometry: { type: "Point", coordinates: [c.lon, c.lat] },
        properties: { kind: "crash", key: c.id, count: 1, fatal: +(c.severity === "1"), severe: +(c.severity === "2"), light: +(c.severity === "3"), sev: +c.severity } });
    }
  }
  for (const [code, j] of junctions) {
    const count = j.c["1"] + j.c["2"] + j.c["3"];
    features.push({ type: "Feature", id: features.length + 1, geometry: { type: "Point", coordinates: [j.lon, j.lat] },
      properties: { kind: "junction", key: code, count, fatal: j.c["1"], severe: j.c["2"], light: j.c["3"], sev: j.c["1"] ? 1 : j.c["2"] ? 2 : 3 } });
  }
  return { type: "FeatureCollection" as const, features };
}

export function countBy<T extends string | number>(rows: Crash[], key: (c: Crash) => T) {
  const m = new Map<T, number>();
  for (const c of rows) m.set(key(c), (m.get(key(c)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

// ---------- shared analytical functions (used by Intelligence and Navigate) ----------
export const isSerious = (c: Crash) => c.severity === "1" || c.severity === "2";

export interface Place { kind: "junction" | "crash"; key: string; lat: number; lon: number; counts: Record<Sev, number>; total: number; serious: number; }
/** Junction summaries (one per CBS junction code with an exact coordinate), sorted by recorded fatal + severe, then total. */
export function junctionSummaries(rows: Crash[]): Place[] {
  const m = new Map<string, Place>();
  for (const c of rows) {
    if (!c.junction || c.lat === null || c.lon === null) continue;
    const p = m.get(c.junction) ?? { kind: "junction" as const, key: c.junction, lat: c.lat, lon: c.lon, counts: { "1": 0, "2": 0, "3": 0 }, total: 0, serious: 0 };
    p.counts[c.severity]++; p.total++; if (isSerious(c)) p.serious++;
    m.set(c.junction, p);
  }
  return [...m.values()].sort((a, b) => b.serious - a.serious || b.total - a.total || a.key.localeCompare(b.key));
}

export function recordsAt(rows: Crash[], kind: "junction" | "crash", key: string) {
  return rows.filter((c) => (kind === "junction" ? c.junction === key && c.lat !== null : c.id === key));
}

export function byYearSeverity(rows: Crash[], years: number[]) {
  return years.map((year) => {
    const c: Record<Sev, number> = { "1": 0, "2": 0, "3": 0 };
    for (const r of rows) if (r.year === year) c[r.severity]++;
    return { year, c };
  });
}

export function share(part: number, whole: number) { return whole ? Math.round((part / whole) * 1000) / 10 : 0; }

/** Distance in metres from a point to a polyline (equirectangular projection; accurate to well under 1% at city scale). */
export function distanceToLine(lat: number, lon: number, line: [number, number][]) { return locateOnLine(lat, lon, line).dist; }

/** Nearest point on a route: distance from it (m), distance along the route to it (m), route length (m), segment index. */
export function locateOnLine(lat: number, lon: number, line: [number, number][]) {
  const k = Math.cos((lat * Math.PI) / 180), R = 6371008.8, rad = Math.PI / 180;
  const X = (lo: number) => lo * rad * R * k, Y = (la: number) => la * rad * R;
  const px = X(lon), py = Y(lat);
  let dist = Infinity, along = 0, seg = 0, run = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay, bx, by] = [X(line[i - 1][0]), Y(line[i - 1][1]), X(line[i][0]), Y(line[i][1])];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, len = Math.sqrt(L);
    const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < dist) { dist = d; along = run + t * len; seg = i - 1; }
    run += len;
  }
  return { dist, along, total: run, seg };
}

/** Exactly located recorded crashes within `metres` of a route line ([lon, lat] pairs). */
export function crashesNearRoute(rows: Crash[], line: [number, number][], metres: number) {
  return rows.filter((c) => c.lat !== null && c.lon !== null && distanceToLine(c.lat, c.lon, line) <= metres);
}
