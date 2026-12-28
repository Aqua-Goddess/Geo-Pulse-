// External OpenStreetMap services used by GeoPulse Navigate (free, keyless, fair-use). Called only on explicit user action.
//  - Search: Nominatim (https://nominatim.org), limited to the Tel Aviv-Yafo area. Policy: ≤1 request/second, no autocomplete.
//  - Routing: openrouteservice (HeiGIT) through the Supabase Edge Function "route" (key stays server-side).
//    Fallback when the backend is not configured: FOSSGIS OSRM public demo server (fair use, no turn instructions).
//  - Handoff: Google Maps URLs (https://developers.google.com/maps/documentation/urls) — a link, not an integration.
export interface Place { name: string; lat: number; lon: number; }
export interface Step { instruction: string; name: string; distance: number; duration: number; type: number; wayPoints: [number, number]; }
export interface Route { line: [number, number][]; metres: number; seconds: number; profile: Mode; provider: string; steps?: Step[]; }
export type Mode = "car" | "foot" | "bike";
import { supabase } from "./backend";

const VIEWBOX = "34.70,32.18,34.90,31.98"; // west,north,east,south: wider than the city so nearby origins still resolve
let last = 0;
export async function searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]> {
  const wait = Math.max(0, 1100 - (Date.now() - last)); if (wait) await new Promise((r) => setTimeout(r, wait)); last = Date.now();
  const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&bounded=1&viewbox=${VIEWBOX}&accept-language=en&q=${encodeURIComponent(q)}`;
  const r = await fetch(u, { signal, headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`Search service returned ${r.status}`);
  const j = (await r.json()) as { display_name: string; lat: string; lon: string }[];
  return j.map((x) => ({ name: x.display_name.split(",").slice(0, 3).join(","), lat: +x.lat, lon: +x.lon }));
}

const PROFILE = { car: "routed-car/route/v1/driving", foot: "routed-foot/route/v1/foot", bike: "routed-bike/route/v1/bike" } as const;
export async function route(a: Place, b: Place, mode: Mode, signal?: AbortSignal, via: [number, number][] = []): Promise<Route> {
  if (supabase) {
    const { data, error } = await supabase.functions.invoke("route", { body: { mode, from: [a.lon, a.lat], to: [b.lon, b.lat], ...(via.length ? { via } : {}) } });
    if (error) { const d = await (error as any).context?.json?.().catch(() => null); throw new Error(d?.message ?? "Routing service is unavailable"); }
    return { ...(data as Omit<Route, "profile">), profile: mode };
  }
  const pts = [[a.lon, a.lat], ...via, [b.lon, b.lat]].map((p) => p.join(",")).join(";");
  const u = `https://routing.openstreetmap.de/${PROFILE[mode]}/${pts}?overview=full&geometries=geojson&alternatives=false`;
  const r = await fetch(u, { signal });
  if (!r.ok) throw new Error(`Routing service returned ${r.status}`);
  const j = await r.json();
  if (j.code !== "Ok" || !j.routes?.[0]) throw new Error("No route found between these places");
  const x = j.routes[0];
  return { line: x.geometry.coordinates, metres: x.distance, seconds: x.duration, profile: mode, provider: "OSRM public demo server, routing.openstreetmap.de (OpenStreetMap data; fair use, no turn instructions)" };
}

/** Google Maps directions link. Opens Google Maps; GeoPulse has no partnership or integration with Google. */
export function googleMapsUrl(a: Place | null, b: Place, mode: Mode) {
  const tm = { car: "driving", foot: "walking", bike: "bicycling" }[mode];
  const p = new URLSearchParams({ api: "1", destination: `${b.lat},${b.lon}`, travelmode: tm });
  if (a) p.set("origin", `${a.lat},${a.lon}`);
  return `https://www.google.com/maps/dir/?${p}`;
}
