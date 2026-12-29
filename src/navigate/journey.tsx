// Journey planning inside GeoPulse: real route from the provider, turn instructions, historical crashes and
// reported incidents near the route, and an optional foreground progress view. Not validated turn-by-turn guidance.
import { useEffect, useMemo, useRef, useState } from "react";
import { crashesNearRoute, junctionSummaries, locateOnLine, type Crash } from "../data/aggregate";
import { Icon } from "../ds/icons";
import { fmt, StateMessage } from "../ds/components";
import { googleMapsUrl, route as getRoute, type Mode, type Place, type Route } from "../services/geo";
import { CATEGORY_NAME, supabase, type PublicIncident } from "../services/backend";
import { StatusPill } from "./live";
import type { Map as MLMap } from "maplibre-gl";
import { MAX_VIA, midRoute, nudge, useMapPlanner, type PlanMode, type Points, type Pt } from "./mapPlanner";

export const CORRIDOR_M = 50;
const OFF_ROUTE_M = 60;
type View = { kind: "junction" | "crash"; key: string; lat: number; lon: number; names: string[] };
export type Progress = { lat: number; lon: number; acc: number; along: number; off: number } | null;
const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
const mins = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

// Remembers the trip while the user looks at a junction and comes back (this visit only).
let kept: { a: Place | null; b: Place | null; mode: Mode; plan: PlanMode; via: Pt[] } = { a: null, b: null, mode: "foot", plan: "search", via: [] };

export function Journey({ crashes, me, onLocate, geoMsg, routeLine, setRouteLine, onOpenPlace, incidents, testMode, onProgress, PlaceSearch, map }: {
  crashes: Crash[]; me: Place | null; onLocate: () => void; geoMsg: string; routeLine: Route | null;
  setRouteLine: (r: Route | null, a: Place | null, b: Place | null) => void; onOpenPlace: (v: View) => void;
  incidents: PublicIncident[]; testMode: boolean; onProgress: (p: Progress) => void;
  PlaceSearch: (p: { onPick: (p: Place) => void; placeholder?: string; value?: string }) => JSX.Element; map?: MLMap | null;
}) {
  const [a, setA] = useState<Place | null>(kept.a ?? me); const [b, setB] = useState<Place | null>(kept.b); const [mode, setMode] = useState<Mode>(kept.mode);
  const [planMode, setPlanMode] = useState<PlanMode>(kept.plan); const [via, setVia] = useState<Pt[]>(kept.via);
  const [history, setHistory] = useState<Points[]>([]); const [sel, setSel] = useState(0);
  useEffect(() => { kept = { a, b, mode, plan: planMode, via }; }, [a, b, mode, planMode, via]);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle"); const [err, setErr] = useState("");
  const [prog, setProg] = useState<Progress>(null); const [gpsMsg, setGpsMsg] = useState(""); const watch = useRef<number | null>(null);
  useEffect(() => { if (me && !a) setA(me); }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  const near = useMemo(() => (routeLine ? crashesNearRoute(crashes, routeLine.line, CORRIDOR_M).map((c) => ({ c, along: locateOnLine(c.lat!, c.lon!, routeLine.line).along })) : []), [routeLine, crashes]);
  const sev = useMemo(() => ({ f: near.filter((x) => x.c.severity === "1").length, s: near.filter((x) => x.c.severity === "2").length, l: near.filter((x) => x.c.severity === "3").length }), [near]);
  const [details, setDetails] = useState(false);
  useEffect(() => setDetails(false), [!!routeLine]); // a new trip opens as a slim strip so the map stays visible; mode changes keep the view
  const spots = useMemo(() => junctionSummaries(near.map((x) => x.c)).slice(0, 5), [near]);
  const [nearInc, setNearInc] = useState<(PublicIncident & { distance_m: number; along_m: number })[]>([]);
  useEffect(() => { // PostGIS corridor query on the shared backend
    if (!routeLine || !supabase) { setNearInc([]); return; }
    supabase.rpc("incidents_near_route", { p_line: { type: "LineString", coordinates: routeLine.line }, p_metres: CORRIDOR_M, p_include_test: testMode })
      .then(({ data }) => setNearInc(((data ?? []) as any[]).map((r) => ({ ...(incidents.find((i) => i.id === r.id) ?? r), distance_m: r.distance_m, along_m: r.along_m }))));
  }, [routeLine, testMode, incidents]);

  const stop = () => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; setProg(null); onProgress(null); setGpsMsg(""); };
  useEffect(() => stop, []); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = async (m: Mode = mode, p: Points = { a, b, via }) => {
    if (!p.a || !p.b) return; stop(); setState("busy"); setErr("");
    try { setRouteLine(await getRoute(p.a, p.b, m, undefined, p.via), p.a, p.b); setState("idle"); }
    catch (e) { setState("error"); setErr((e as Error).message); }
  };
  // map planning: every placed, dropped or nudged point is one undoable step, then one route request
  const commit = (next: Points) => {
    setHistory((h) => [...h.slice(-19), { a, b, via }]); setA(next.a); setB(next.b); setVia(next.via);
    if (next.a && next.b) plan(mode, next); else setRouteLine(null, next.a, next.b);
  };
  const undo = () => { const prev = history.at(-1); if (!prev) return; setHistory((h) => h.slice(0, -1)); setA(prev.a); setB(prev.b); setVia(prev.via); if (prev.a && prev.b) plan(mode, prev); else setRouteLine(null, prev.a, prev.b); };
  const reset = () => { setHistory((h) => [...h, { a, b, via }]); setA(null); setB(null); setVia([]); setSel(0); setRouteLine(null, null, null); };
  useMapPlanner({ map: map ?? null, mode: prog ? "search" : planMode, pts: { a, b, via }, route: routeLine, onChange: commit });
  const pointList: { label: string; p: Pt | null; key: "a" | "b" | number }[] = [
    { label: "A · start", p: a ? [a.lon, a.lat] : null, key: "a" },
    ...(planMode === "custom" ? via.map((v, i) => ({ label: `Waypoint ${i + 1}`, p: v, key: i })) : []),
    { label: "B · destination", p: b ? [b.lon, b.lat] : null, key: "b" },
  ];
  const move = (dir: "n" | "s" | "e" | "w") => {
    const t = pointList[sel]; if (!t?.p) return;
    const q = nudge(t.p, dir); const pl = { name: "Point on map", lon: +q[0].toFixed(6), lat: +q[1].toFixed(6) };
    commit(t.key === "a" ? { a: pl, b, via } : t.key === "b" ? { a, b: pl, via } : { a, b, via: via.map((v, i) => (i === t.key ? [pl.lon, pl.lat] as Pt : v)) });
  };
  const removeSel = () => { const t = pointList[sel]; if (typeof t?.key === "number") { commit({ a, b, via: via.filter((_, i) => i !== t.key) }); setSel(0); } };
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

  // While picking A/B the panel shrinks to one bar so the map stays tappable.
  if (!prog && planMode === "pick" && (!a || !b)) return (
    <div className="sheet-body pick-bar">
      <span className={`gp-pt ${a ? "b" : "a"}`} aria-hidden>{a ? "B" : "A"}</span>
      <p className="instr" role="status">{!a ? "Tap the map to set your start" : "Now tap your destination"}</p>
      {a && <button className="btn ghost" onClick={undo} disabled={!history.length}>Undo</button>}
      <button className="btn ghost" onClick={() => setPlanMode("search")}>Cancel</button>
    </div>
  );

  if (!prog && routeLine && state !== "error" && !details && planMode !== "custom") return (
    <div className="sheet-body route-strip" aria-label="Route summary">
      <div className="rs-main">
        <div className="route-head"><b>{km(routeLine.metres)}</b> · <b>{mins(routeLine.seconds)}</b><span className="muted"> by {{ foot: "walking", bike: "cycling", car: "driving" }[routeLine.profile]}</span></div>
        <div className="sev-row" title={`Injury crashes recorded within ${CORRIDOR_M} m of the route, 2020–2024`}><span><b>{near.length}</b>&nbsp;crashes near route:</span><span><i className="dot f" />{sev.f} fatal</span><span><i className="dot s" />{sev.s} severe</span><span><i className="dot l" />{fmt(sev.l)} light</span></div>
        <p className="muted rs-note">Past records within {CORRIDOR_M} m, not a safety rating.</p>
      </div>
      <div className="rs-actions">
        <button className="btn" onClick={() => setDetails(true)} title="Junctions, reports, turn list and route editing">Details</button>
        <button className="btn primary" onClick={start} title="Shows progress along the route; asks for your location">Start</button>
      </div>
    </div>
  );

  return (
    <div className="sheet-body">
      {!prog && routeLine && state !== "error" && planMode !== "custom" && <button className="btn ghost" style={{ justifySelf: "start" }} onClick={() => setDetails(false)} title="Shrink this panel to a summary so you can see the map">↓ Show map with summary</button>}
      {!prog && <div className="seg plan-modes" role="group" aria-label="How to set the route">
        {([["search", "Search locations"], ["pick", "Select on map"], ["custom", "Customise route"]] as const).map(([k, n]) =>
          <button key={k} aria-pressed={planMode === k} disabled={k === "custom" && !routeLine && planMode !== "custom"} onClick={() => { setPlanMode(k); setSel(0); if (k !== "custom" && via.length) { setVia([]); if (a && b) plan(mode, { a, b, via: [] }); } }}>{n}</button>)}
      </div>}
      {!prog && planMode !== "search" && <div className="planner" aria-label="Map route editor">
        <div className="seg modes" role="group" aria-label="How are you travelling?">{([["foot", "Walking", Icon.walk], ["bike", "Cycling", Icon.bike], ["car", "Driving", Icon.car]] as const).map(([m, n, Ic]) => <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); if (a && b) plan(m); }}><Ic size={18} /><span>{n}</span></button>)}</div>
        <p className="instr" role="status">{planMode === "pick"
          ? (!a ? "Tap the map to set your start (A)." : !b ? "Now tap the map to set your destination (B)." : "Drag A or B to reposition them, or use the buttons below. The route updates when you drop a point.")
          : (via.length >= MAX_VIA ? `Up to ${MAX_VIA} waypoints. Drag them towards the roads you prefer.` : "Tap the map to add a waypoint, then drag it towards a road you prefer. Panning the map never changes the route.")}</p>
        {state === "error" && <StateMessage kind="error" title="Route unavailable">{err}. Move a point onto a street, or try again.<button className="btn" style={{ display: "block", marginTop: 8 }} onClick={() => plan()}>Try again</button></StateMessage>}
        <div className="pt-list" role="radiogroup" aria-label="Point to move">{pointList.map((t, i) =>
          <label key={String(t.key)} className="pt-row"><input type="radio" name="pt" checked={sel === i} onChange={() => setSel(i)} disabled={!t.p} />
            <span>{t.label}</span><span className="muted">{t.p ? `${t.p[1].toFixed(5)}, ${t.p[0].toFixed(5)}` : "not set"}</span></label>)}</div>
        <div className="nudge" aria-label="Move the selected point 20 m">
          <button className="btn" aria-label="Move north" onClick={() => move("n")} disabled={!pointList[sel]?.p || state === "busy"}>↑</button>
          <button className="btn" aria-label="Move west" onClick={() => move("w")} disabled={!pointList[sel]?.p || state === "busy"}>←</button>
          <button className="btn" aria-label="Move east" onClick={() => move("e")} disabled={!pointList[sel]?.p || state === "busy"}>→</button>
          <button className="btn" aria-label="Move south" onClick={() => move("s")} disabled={!pointList[sel]?.p || state === "busy"}>↓</button>
          {planMode === "custom" && <button className="btn ghost" onClick={() => routeLine && via.length < MAX_VIA && commit({ a, b, via: [...via, midRoute(routeLine.line).map((x) => +x.toFixed(6)) as Pt] })} disabled={!routeLine || via.length >= MAX_VIA || state === "busy"}>Add waypoint mid-route</button>}
          {typeof pointList[sel]?.key === "number" && <button className="btn ghost" onClick={removeSel}>Remove waypoint</button>}
        </div>
        <div className="btnrow">
          <button className="btn ghost" onClick={undo} disabled={!history.length || state === "busy"}>Undo</button>
          <button className="btn ghost" onClick={reset} disabled={(!a && !b) || state === "busy"}>Reset</button>
          <button className="btn primary" onClick={() => setPlanMode("search")} disabled={!routeLine || state === "busy"}>Done: use this route</button>
        </div>
        {state === "busy" && <p className="muted" role="status">Recalculating the route…</p>}
      </div>}
      {!prog && planMode === "search" && <div style={{ display: "grid", gap: 8 }}>
        <PlaceSearch placeholder="From: search a place" value={a?.name} onPick={setA} />
        <button className="btn ghost" style={{ justifySelf: "start" }} onClick={onLocate}><Icon.locate size={16} /> Use my location (asks permission)</button>
        {geoMsg && <p className="muted" role="status">{geoMsg}</p>}
        <PlaceSearch placeholder="To: search a destination" value={b?.name} onPick={setB} />
        <div className="seg modes" role="group" aria-label="How are you travelling?">{([["foot", "Walking", Icon.walk], ["bike", "Cycling", Icon.bike], ["car", "Driving", Icon.car]] as const).map(([m, n, Ic]) => <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); if (a && b) plan(m); }}><Ic size={18} /><span>{n}</span></button>)}</div>
        <button className="btn wide" disabled={!a || !b || state === "busy"} onClick={() => plan()}>{state === "busy" ? "Finding a route…" : routeLine ? "Recalculate route" : "Plan route"}</button>
      </div>}
      {state === "error" && planMode === "search" && <StateMessage kind="error" title="Route unavailable">{err}. You can still open directions in Google Maps.</StateMessage>}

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
