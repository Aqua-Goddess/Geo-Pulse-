// Journey planning inside GeoPulse: real route from the provider, turn instructions, historical crashes and
// reported incidents near the route, and an optional foreground progress view. Not validated turn-by-turn guidance.
import { useEffect, useMemo, useRef, useState } from "react";
import { crashesNearRoute, junctionSummaries, locateOnLine, type Crash } from "../data/aggregate";
import { Icon } from "../ds/icons";
import { fmt, StateMessage } from "../ds/components";
import { googleMapsUrl, route as getRoute, type Mode, type Place, type Route } from "../services/geo";
import { CATEGORY_NAME, supabase, type PublicIncident } from "../services/backend";
import { StatusPill } from "./live";

export const CORRIDOR_M = 50;
const OFF_ROUTE_M = 60;
type View = { kind: "junction" | "crash"; key: string; lat: number; lon: number; names: string[] };
export type Progress = { lat: number; lon: number; acc: number; along: number; off: number } | null;
const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
const mins = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

// Remembers the trip while the user looks at a junction and comes back (this visit only).
let kept: { a: Place | null; b: Place | null; mode: Mode } = { a: null, b: null, mode: "foot" };

export function Journey({ crashes, me, onLocate, geoMsg, routeLine, setRouteLine, onOpenPlace, incidents, testMode, onProgress, PlaceSearch }: {
  crashes: Crash[]; me: Place | null; onLocate: () => void; geoMsg: string; routeLine: Route | null;
  setRouteLine: (r: Route | null, a: Place | null, b: Place | null) => void; onOpenPlace: (v: View) => void;
  incidents: PublicIncident[]; testMode: boolean; onProgress: (p: Progress) => void;
  PlaceSearch: (p: { onPick: (p: Place) => void; placeholder?: string; value?: string }) => JSX.Element;
}) {
  const [a, setA] = useState<Place | null>(kept.a ?? me); const [b, setB] = useState<Place | null>(kept.b); const [mode, setMode] = useState<Mode>(kept.mode);
  useEffect(() => { kept = { a, b, mode }; }, [a, b, mode]);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle"); const [err, setErr] = useState("");
  const [prog, setProg] = useState<Progress>(null); const [gpsMsg, setGpsMsg] = useState(""); const watch = useRef<number | null>(null);
  useEffect(() => { if (me && !a) setA(me); }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  const near = useMemo(() => (routeLine ? crashesNearRoute(crashes, routeLine.line, CORRIDOR_M).map((c) => ({ c, along: locateOnLine(c.lat!, c.lon!, routeLine.line).along })) : []), [routeLine, crashes]);
  const sev = useMemo(() => ({ f: near.filter((x) => x.c.severity === "1").length, s: near.filter((x) => x.c.severity === "2").length, l: near.filter((x) => x.c.severity === "3").length }), [near]);
  const spots = useMemo(() => junctionSummaries(near.map((x) => x.c)).slice(0, 5), [near]);
  const [nearInc, setNearInc] = useState<(PublicIncident & { distance_m: number; along_m: number })[]>([]);
  useEffect(() => { // PostGIS corridor query on the shared backend
    if (!routeLine || !supabase) { setNearInc([]); return; }
    supabase.rpc("incidents_near_route", { p_line: { type: "LineString", coordinates: routeLine.line }, p_metres: CORRIDOR_M, p_include_test: testMode })
      .then(({ data }) => setNearInc(((data ?? []) as any[]).map((r) => ({ ...(incidents.find((i) => i.id === r.id) ?? r), distance_m: r.distance_m, along_m: r.along_m }))));
  }, [routeLine, testMode, incidents]);

  const stop = () => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; setProg(null); onProgress(null); setGpsMsg(""); };
  useEffect(() => stop, []); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = async (m: Mode = mode) => {
    if (!a || !b) return; stop(); setState("busy"); setErr("");
    try { setRouteLine(await getRoute(a, b, m), a, b); setState("idle"); } catch (e) { setState("error"); setErr((e as Error).message); setRouteLine(null, a, b); }
  };
  const start = () => {
    if (!routeLine || !navigator.geolocation) return setGpsMsg("Location is not available in this browser.");
    setGpsMsg("Waiting for your permission…");
    watch.current = navigator.geolocation.watchPosition((p) => {
      const l = locateOnLine(p.coords.latitude, p.coords.longitude, routeLine.line);
      const np = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy), along: l.along, off: l.dist };
      setProg(np); onProgress(np); setGpsMsg("");
    }, () => { setGpsMsg("Location permission was not given, so progress cannot be shown. The route preview still works."); stop(); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  };

  const total = routeLine ? locateOnLine(routeLine.line[0][1], routeLine.line[0][0], routeLine.line).total : 0;
  const scale = routeLine && total ? routeLine.metres / total : 1; // provider distance vs. geometry length
  const along = prog ? prog.along : 0;
  const nextStep = routeLine?.steps?.find((s) => (locateOnLine(routeLine.line[s.wayPoints[0]][1], routeLine.line[s.wayPoints[0]][0], routeLine.line).along) > along + 5);
  const ahead = near.filter((x) => x.along > along), aheadInc = nearInc.filter((i) => i.along_m > along);

  return (
    <div className="sheet-body">
      {!prog && <div style={{ display: "grid", gap: 8 }}>
        <PlaceSearch placeholder="From: search a place" value={a?.name} onPick={setA} />
        <button className="btn ghost" style={{ justifySelf: "start" }} onClick={onLocate}><Icon.locate size={16} /> Use my location (asks permission)</button>
        {geoMsg && <p className="muted" role="status">{geoMsg}</p>}
        <PlaceSearch placeholder="To: search a destination" value={b?.name} onPick={setB} />
        <div className="seg modes" role="group" aria-label="How are you travelling?">{([["foot", "Walking", Icon.walk], ["bike", "Cycling", Icon.bike], ["car", "Driving", Icon.car]] as const).map(([m, n, Ic]) => <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); if (routeLine) plan(m); }}><Ic size={18} /><span>{n}</span></button>)}</div>
        <button className="btn wide" disabled={!a || !b || state === "busy"} onClick={() => plan()}>{state === "busy" ? "Finding a route…" : routeLine ? "Recalculate route" : "Plan route"}</button>
      </div>}
      {state === "error" && <StateMessage kind="error" title="Route unavailable">{err}. You can still open directions in Google Maps.</StateMessage>}

      {routeLine && state !== "error" && <>
        {prog ? (
          <div className="progress" role="status" aria-live="polite">
            <div className="big-stat"><span className="v">{km(Math.max(0, routeLine.metres - along * scale))}</span><span>left · about {mins(Math.max(0, routeLine.seconds * (1 - along / (total || 1))))} (estimate)</span></div>
            {prog.off > OFF_ROUTE_M ? <StateMessage kind="notice" title="You seem to be off the route">About {Math.round(prog.off)} m away. GeoPulse does not reroute; plan again from here if needed.</StateMessage>
              : nextStep && <p className="next-step"><b>Next:</b> {nextStep.instruction}</p>}
            <p className="muted">GPS ±{prog.acc} m · only while this screen is open · not validated turn-by-turn guidance.</p>
            <div className="facts"><b>{ahead.length}</b> recorded crashes and <b>{aheadInc.length}</b> reported incidents still ahead within {CORRIDOR_M} m ({near.length - ahead.length} crashes already passed).</div>
            <button className="btn wide" onClick={stop}>End journey</button>
          </div>
        ) : (
          <div className="route-summary">
            <div className="route-head"><b>{km(routeLine.metres)}</b> · <b>{mins(routeLine.seconds)}</b><span className="muted"> by {{ foot: "walking", bike: "cycling", car: "driving" }[routeLine.profile]}</span></div>
            <p className="muted">Distance and time from {routeLine.provider}.</p>
            <button className="btn wide" onClick={start}><Icon.route size={16} /> Start journey (shows progress, asks for location)</button>
            {gpsMsg && <p className="muted" role="status">{gpsMsg}</p>}
          </div>
        )}

        <section aria-label="Recorded crashes near this route">
          <div className="big-stat"><span className="v">{near.length}</span><span>injury crashes recorded within {CORRIDOR_M} m of the route, 2020–2024</span></div>
          <div className="sev-row" aria-label="By severity"><span><i className="dot f" />{sev.f} fatal</span><span><i className="dot s" />{sev.s} severe</span><span><i className="dot l" />{fmt(sev.l)} light</span></div>
          <p className="muted">"Near the route" means within {CORRIDOR_M} m of the route line. It can include crashes on parallel or crossing streets; the route is not matched to individual roads. Only exactly located crashes are counted. This describes the past and is not a safety rating.</p>
          {spots.length > 0 && <><div className="label">Junctions near the route with the most recorded crashes</div>
            <div className="list">{spots.map((j) => <button key={j.key} className="list-row" onClick={() => onOpenPlace({ kind: "junction", key: j.key, lat: j.lat, lon: j.lon, names: [] })}><span className="t">{j.total} recorded crashes</span><span className="m">View →</span><span className="m">{j.serious} serious</span></button>)}</div></>}
        </section>

        {supabase && <section aria-label="Reported incidents near this route">
          <div className="label live-tag">Reported to GeoPulse near the route ({nearInc.length})</div>
          {!nearInc.length ? <p className="muted">No reports received near this route in the last 48 hours. That does not mean there are no incidents.</p> :
            <div className="list">{nearInc.sort((x, y) => x.along_m - y.along_m).map((i) => <div key={i.id} className="list-row" style={{ cursor: "default" }}><span className="t">{CATEGORY_NAME[i.category]}{i.is_test ? " · TEST" : ""}</span><StatusPill i={i} /><span className="m">{prog ? (i.along_m > along ? `${km(i.along_m - along)} ahead` : "passed") : `${km(i.along_m)} from start`} · {Math.round(i.distance_m)} m from the route</span></div>)}</div>}
        </section>}

        {routeLine.steps?.length ? <details className="why"><summary>Turn instructions ({routeLine.steps.length})</summary>
          <ol className="steps-list">{routeLine.steps.map((s, i) => <li key={i}><span>{s.instruction}</span><span className="muted">{km(s.distance)}</span></li>)}</ol>
          <p className="muted">From the routing provider; check street signs.</p></details>
          : <p className="muted">Turn instructions are not available from this routing service.</p>}
      </>}
      {b && <a className="btn ghost wide" href={googleMapsUrl(a, b, mode)} target="_blank" rel="noreferrer"><Icon.external size={16} /> Open in Google Maps instead</a>}
      <p className="muted">GeoPulse does not suggest “safer” routes: there is no validated method for that. Never use your phone while driving or riding.</p>
    </div>
  );
}
