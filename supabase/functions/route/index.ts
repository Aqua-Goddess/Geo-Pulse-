// Supabase Edge Function "route": server-side proxy to openrouteservice (HeiGIT) so the API key never reaches the browser.
// Secret: ORS_API_KEY (Supabase › Edge Functions › Secrets). Optional: ALLOWED_ORIGINS (comma-separated).
// Endpoint verified 2026-12-28: POST https://api.heigit.org/openrouteservice/v2/directions/{profile}/geojson, key in Authorization header.
// HeiGIT Standard plan (free): 2,000 directions/day, 40/minute.
const ORS = "https://api.heigit.org/openrouteservice/v2/directions";
const PROFILES: Record<string, string> = { foot: "foot-walking", bike: "cycling-regular", car: "driving-car" };
const BOX = { w: 34.6, e: 35.0, s: 31.9, n: 32.25 }; // Tel Aviv-Yafo and surroundings
const ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://ranjanamajumdar-ship-it.github.io,http://localhost:5180,http://localhost:5181").split(",");
const hits = new Map<string, number[]>(); // shortcut: per-instance memory rate limit; a shared store would be needed at scale

function cors(origin: string | null) {
  return { "Access-Control-Allow-Origin": origin && ORIGINS.includes(origin) ? origin : ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" };
}
const json = (body: unknown, status: number, h: Record<string, string>) => new Response(JSON.stringify(body), { status, headers: { ...h, "Content-Type": "application/json" } });
const inBox = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === "number" && isFinite(v)) && p[0] >= BOX.w && p[0] <= BOX.e && p[1] >= BOX.s && p[1] <= BOX.n;

Deno.serve(async (req) => {
  const h = cors(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, h);
  const key = Deno.env.get("ORS_API_KEY");
  if (!key) return json({ error: "not_configured", message: "Routing key is not set on the server." }, 503, h);

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  const now = Date.now(); const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 10) return json({ error: "rate_limited", message: "Too many route requests. Try again in a minute." }, 429, h);
  hits.set(ip, [...recent, now]);

  let body: { mode?: string; from?: unknown; to?: unknown };
  try { body = await req.json(); } catch { return json({ error: "bad_request", message: "Invalid JSON" }, 400, h); }
  const profile = PROFILES[body.mode ?? ""];
  if (!profile || !inBox(body.from) || !inBox(body.to)) return json({ error: "bad_request", message: "mode must be foot, bike or car; points must be in the Tel Aviv-Yafo area as [lon, lat]." }, 400, h);

  const r = await fetch(`${ORS}/${profile}/geojson`, {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json", Accept: "application/geo+json" },
    body: JSON.stringify({ coordinates: [body.from, body.to], instructions: true, units: "m" }),
  }).catch(() => null);
  if (!r) return json({ error: "upstream_unreachable", message: "Routing service could not be reached." }, 502, h);
  if (!r.ok) {
    const msg = r.status === 429 ? "Routing service is busy (minute limit). Try again shortly." : r.status === 403 ? "Daily routing limit reached." : `Routing service returned ${r.status}.`;
    return json({ error: "upstream_error", status: r.status, message: msg }, r.status === 429 ? 429 : 502, h);
  }
  const g = await r.json();
  const f = g.features?.[0];
  if (!f) return json({ error: "no_route", message: "No route found between these places." }, 404, h);
  const seg = f.properties.segments?.[0] ?? { steps: [] };
  return json({
    line: f.geometry.coordinates,
    metres: f.properties.summary?.distance ?? 0,
    seconds: f.properties.summary?.duration ?? 0,
    steps: (seg.steps ?? []).map((s: any) => ({ instruction: s.instruction, name: s.name, distance: s.distance, duration: s.duration, type: s.type, wayPoints: s.way_points })),
    provider: "openrouteservice (HeiGIT), © OpenStreetMap contributors",
  }, 200, h);
});
