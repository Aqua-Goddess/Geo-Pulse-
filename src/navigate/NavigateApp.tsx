// GeoPulse Navigate: public, mobile-first. Pre-journey awareness from recorded injury crashes. No predictions, no live data.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Map as MLMap } from "maplibre-gl";
import maplibregl from "maplibre-gl";
import { applyFilters, countBy, crashesNearRoute, DEFAULT_FILTERS, junctionSummaries, recordsAt, share, toFeatures, type Crash, type Filters } from "../data/aggregate";
import type { Meta } from "../data/useData";
import { Icon, Logo } from "../ds/icons";
import { MyMapsExport } from "../ds/MyMapsExport";
import { GoogleView } from "./GoogleView";
import { fmt, StateMessage } from "../ds/components";
import { addCrashLayers, createMap, safeRemove, nearbyStreetNames, setCrashData, setSelected, TA_BOUNDS } from "../map/mapCore";
import { googleMapsUrl, route as getRoute, searchPlaces, type Mode, type Place, type Route } from "../services/geo";
import { HAZARDS, KEYS, nowIso, uid, useLocal, type CommunityReport, type HazardCategory, type SavedPlace } from "../store/local";

type Tab = "map" | "journey" | "report" | "saved" | "about";
type View = { kind: "junction" | "crash"; key: string; lat: number; lon: number; names: string[] };
const VIEWS: Record<string, Filters> = {
  all: DEFAULT_FILTERS,
  serious: { ...DEFAULT_FILTERS, severities: ["1", "2"] },
  pedestrian: { ...DEFAULT_FILTERS, type: "1" },
};
const VIEW_NAME: Record<string, string> = { all: "All injury crashes", serious: "Serious injuries", pedestrian: "Pedestrians hit" };

export default function NavigateApp({ crashes, meta, route }: { crashes: Crash[]; meta: Meta; route: string[] }) {
  const tab = (["map", "journey", "report", "saved", "about"].includes(route[0]) ? route[0] : "map") as Tab;
  const el = useRef<HTMLDivElement>(null); const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [viewKey, setViewKey] = useState<keyof typeof VIEWS>("all");
  const [view, setView] = useState<View | null>(null);
  const [fromJourney, setFromJourney] = useState(false);
  useEffect(() => { if (!view) setFromJourney(false); }, [view]);
  const [routeLine, setRouteLine] = useState<Route | null>(null);
  const [me, setMe] = useState<Place | null>(null);
  const [geoMsg, setGeoMsg] = useState("");
  const [basemap, setBasemap] = useLocal<"geopulse" | "google">("navigate-basemap", "geopulse");
  const rows = useMemo(() => applyFilters(crashes, VIEWS[viewKey]), [crashes, viewKey]);
  const fc = useMemo(() => toFeatures(rows), [rows]);

  useEffect(() => {
    const narrow = innerWidth < 760;
    const map = createMap(el.current!, { padding: narrow ? { top: 64, bottom: 330, left: 16, right: 16 } : { top: 40, bottom: 40, left: 440, right: 40 } });
    document.title = "GeoPulse Navigate · Tel Aviv-Yafo";
    mapRef.current = map;
    map.on("load", () => {
      if (mapRef.current !== map) return; // a discarded map (StrictMode remount) finished loading late
      addCrashLayers(map, fc, "public");
      // public view: density first; individual places appear when zoomed in; no cluster badges
      for (const id of ["gp-clusters", "gp-cluster-count"]) map.setLayoutProperty(id, "visibility", "none");
      for (const id of ["gp-junctions", "gp-junction-count", "gp-points"]) map.setLayerZoomRange(id, 14, 24);
      map.addSource("gp-route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "gp-route", type: "line", source: "gp-route", paint: { "line-color": "#c2812f", "line-width": 5, "line-opacity": 0.9 }, layout: { "line-cap": "round", "line-join": "round" } }, "gp-junctions");
      map.addSource("gp-pins", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "gp-pins", type: "circle", source: "gp-pins", paint: { "circle-radius": 7, "circle-color": ["match", ["get", "role"], "me", "#ecebe6", "#c2812f"], "circle-stroke-color": "#0b0c0a", "circle-stroke-width": 2 } });
      setReady(true);
      map.on("click", (e) => {
        const f = map.queryRenderedFeatures(e.point, { layers: ["gp-junctions", "gp-points"] })[0];
        if (!f) return;
        const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
        setView({ kind: f.properties.kind, key: String(f.properties.key), lat, lon, names: nearbyStreetNames(map, { lng: lon, lat }) });
      });
      map.on("mousemove", (e) => { map.getCanvas().style.cursor = map.queryRenderedFeatures(e.point, { layers: ["gp-junctions", "gp-points"] }).length ? "pointer" : ""; });
    });
    return () => { setReady(false); mapRef.current = null; safeRemove(map); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (ready && mapRef.current) setCrashData(mapRef.current, fc); }, [fc, ready]);
  useEffect(() => { const m = mapRef.current; if (!ready || !m) return; setSelected(m, view); if (view) m.easeTo({ center: [view.lon, view.lat], zoom: Math.max(m.getZoom(), 15.5), padding: { top: 0, bottom: 300, left: 0, right: 0 }, duration: 450 }); }, [view, ready]);
  useEffect(() => {
    const m = mapRef.current; if (!ready || !m) return;
    (m.getSource("gp-route") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: routeLine ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: routeLine.line } }] : [] });
    if (routeLine) { const b = new maplibregl.LngLatBounds(); routeLine.line.forEach((c) => b.extend(c)); m.fitBounds(b, { padding: { top: 90, bottom: 340, left: 40, right: 40 }, maxZoom: 16, duration: 500 }); }
  }, [routeLine, ready]);
  const setPins = (pins: { lat: number; lon: number; role: string }[]) => { const m = mapRef.current; if (m?.getSource("gp-pins")) (m.getSource("gp-pins") as maplibregl.GeoJSONSource).setData({ type: "FeatureCollection", features: pins.map((p) => ({ type: "Feature", properties: { role: p.role }, geometry: { type: "Point", coordinates: [p.lon, p.lat] } })) }); };
  const locate = () => {
    if (!navigator.geolocation) return setGeoMsg("Location is not available in this browser.");
    setGeoMsg("Waiting for your permission…");
    navigator.geolocation.getCurrentPosition((p) => {
      const pl = { name: "My location", lat: p.coords.latitude, lon: p.coords.longitude }; setMe(pl); setGeoMsg("Using your location on this device only; it is not stored or sent to GeoPulse.");
      setPins([{ ...pl, role: "me" }]); mapRef.current?.easeTo({ center: [pl.lon, pl.lat], zoom: 15 });
    }, () => setGeoMsg("Location permission was not given. You can still search for a place."), { enableHighAccuracy: false, timeout: 10000 });
  };
  const nav = (t: Tab) => { location.hash = `/navigate/${t}`; };

  return (
    <div className="nav-app">
      <div ref={el} className="nav-map" role="region" aria-label="Map of recorded injury crashes" hidden={basemap === "google"} />
      {basemap === "google" && <GoogleView fc={fc} selectedKey={view?.key} routeLine={routeLine} onPick={setView} />}
      <header className="nav-top">
        <a href="#/" className="nav-logo" aria-label="GeoPulse home"><Logo /></a>
        {tab === "map" && <PlaceSearch onPick={(p) => { setPins([{ ...p, role: "dest" }]); mapRef.current?.easeTo({ center: [p.lon, p.lat], zoom: 15.5, duration: 600 }); }} />}
        {tab !== "map" && <div className="nav-title">{{ journey: "Plan a journey", report: "Report a hazard", saved: "Saved", about: "About this map" }[tab]}</div>}
      </header>
      {tab === "map" && (
        <div className="nav-fabs">
          <button className="fab gm-toggle" aria-pressed={basemap === "google"} aria-label={basemap === "google" ? "Switch to the GeoPulse map" : "Switch to Google Maps view"} onClick={() => setBasemap(basemap === "google" ? "geopulse" : "google")}><Icon.layers size={20} /><span>{basemap === "google" ? "GeoPulse" : "Google"}</span></button>
          <button className="fab" aria-label="Show all of Tel Aviv-Yafo" hidden={basemap === "google"} onClick={() => mapRef.current?.fitBounds(TA_BOUNDS, { padding: 40 })}><Icon.home size={20} /></button>
          <button className="fab" aria-label="Use my location (asks permission)" onClick={locate} hidden={basemap === "google"}><Icon.locate size={20} /></button>
        </div>
      )}

      <section className={`sheet ${tab === "map" && !view ? "peek" : ""}`} aria-label="Details">
        <div className="handle" aria-hidden />
        {tab === "map" && !view && <MapHome viewKey={viewKey} setViewKey={setViewKey} rows={rows} geoMsg={geoMsg} onReport={() => nav("report")} />}
        {tab === "map" && view && <PlaceSheet view={view} crashes={crashes} meta={meta} onClose={() => setView(null)} onBack={fromJourney ? () => { setView(null); nav("journey"); } : undefined} />}
        {tab === "journey" && <Journey crashes={crashes} me={me} onLocate={locate} geoMsg={geoMsg} routeLine={routeLine} setRouteLine={(r, a, b) => { setRouteLine(r); setPins([...(a ? [{ ...a, role: "me" }] : []), ...(b ? [{ ...b, role: "dest" }] : [])]); }} onOpenPlace={(v) => { setView(v); setFromJourney(true); nav("map"); }} />}
        {tab === "report" && <ReportFlow map={mapRef.current} />}
        {tab === "saved" && <Saved onOpen={(p) => { if (p.kind === "junction" && p.key) setView({ kind: "junction", key: p.key, lat: p.lat, lon: p.lon, names: [p.name] }); mapRef.current?.easeTo({ center: [p.lon, p.lat], zoom: 16 }); nav("map"); }} />}
        {tab === "about" && <About meta={meta} total={crashes.length} />}
      </section>

      <nav className="tabbar" aria-label="GeoPulse Navigate">
        {([["map", "Map", Icon.map], ["journey", "Journey", Icon.route], ["report", "Report", Icon.flag], ["saved", "Saved", Icon.star], ["about", "About", Icon.info]] as const).map(([k, n, Ic]) => (
          <a key={k} href={`#/navigate/${k}`} aria-current={tab === k ? "page" : undefined} onClick={() => k !== "map" && setView(null)}><Ic size={22} /><span>{n}</span></a>
        ))}
      </nav>
    </div>
  );
}

function MapHome({ viewKey, setViewKey, rows, geoMsg, onReport }: { viewKey: string; setViewKey: (k: keyof typeof VIEWS) => void; rows: Crash[]; geoMsg: string; onReport: () => void }) {
  return (
    <div className="sheet-body">
      <div className="seg-scroll" role="group" aria-label="What to show">
        {Object.keys(VIEWS).map((k) => <button key={k} className="chip" aria-pressed={viewKey === k} onClick={() => setViewKey(k as keyof typeof VIEWS)}>{VIEW_NAME[k]}</button>)}
      </div>
      <div className="legend-strip"><span className="ramp" aria-hidden /><span>Brighter = more injury crashes recorded nearby, 2020–2024</span></div>
      <p className="muted">{fmt(rows.length)} crashes · zoom in and tap a circle or dot to see what happened there. No highlight does not mean a place is safe.</p>
      {geoMsg && <p className="muted" role="status">{geoMsg}</p>}
      <button className="btn wide" onClick={onReport}><Icon.flag size={16} /> Report a road hazard</button>
    </div>
  );
}

function PlaceSheet({ view, crashes, meta, onClose, onBack }: { view: View; crashes: Crash[]; meta: Meta; onClose: () => void; onBack?: () => void }) {
  const [saved, setSaved] = useLocal<SavedPlace[]>(KEYS.saved, []);
  const recs = recordsAt(crashes, view.kind, view.key);
  const serious = recs.filter((r) => r.severity !== "3").length;
  const ped = recs.filter((r) => r.type === "1").length;
  const top = countBy(recs, (r) => r.type)[0];
  const name = view.names.length ? view.names.slice(0, 2).join(" & ") : view.kind === "junction" ? "Junction" : "Location";
  const isSaved = saved.some((s) => s.key === view.key);
  return (
    <div className="sheet-body">
      {onBack && <button className="btn ghost" style={{ justifySelf: "start" }} onClick={onBack}>← Back to journey</button>}
      <div className="sheet-head"><div><h2>{name}</h2><div className="muted">{view.names.length ? "Street names from OpenStreetMap" : "Street name not available"} · {view.kind === "junction" ? "junction" : "single crash"}</div></div>
        <button className="iconbtn" aria-label="Close" onClick={onClose}><Icon.close size={20} /></button></div>
      <div className="big-stat"><span className="v">{recs.length}</span><span>injury crash{recs.length === 1 ? "" : "es"} recorded here, 2020–2024</span></div>
      <ul className="facts">
        <li><b>{serious}</b> with a fatal or serious injury</li>
        <li><b>{ped}</b> involved a pedestrian being hit{recs.length ? ` (${share(ped, recs.length)}%)` : ""}</li>
        {top && <li>Most common: <b>{meta.labels.type[top[0]].toLowerCase()}</b></li>}
      </ul>
      <details className="why"><summary>Why is this place highlighted?</summary>
        <p>Police recorded {recs.length} injury crash{recs.length === 1 ? "" : "es"} {view.kind === "junction" ? "at this junction" : "at this spot"} between 2020 and 2024. That is a fact about the past, not a prediction. The data does not include traffic volumes, crashes without injury, or causes, so a busy junction can show more crashes simply because more people use it.{view.kind === "junction" ? " Crashes at junctions are placed on the junction point, not their exact spot." : ""}</p>
        <p>Source: Central Bureau of Statistics, police-reported injury crashes.</p></details>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn wide" onClick={() => setSaved((p) => (isSaved ? p.filter((s) => s.key !== view.key) : [{ id: uid(), name, lat: view.lat, lon: view.lon, kind: view.kind === "junction" ? "junction" : "place", key: view.key, saved: nowIso() }, ...p]))}>
          <Icon.star size={16} /> {isSaved ? "Saved" : "Save place"}</button>
        <a className="btn wide" href={googleMapsUrl(null, { name, lat: view.lat, lon: view.lon }, "car")} target="_blank" rel="noreferrer"><Icon.external size={16} /> Directions in Google Maps</a>
      </div>
    </div>
  );
}

function PlaceSearch({ onPick, placeholder = "Search a place in Tel Aviv-Yafo", value }: { onPick: (p: Place) => void; placeholder?: string; value?: string }) {
  const [q, setQ] = useState(value ?? ""); const [res, setRes] = useState<Place[] | null>(null); const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  useEffect(() => { if (value !== undefined) setQ(value); }, [value]);
  const go = async () => { if (q.trim().length < 2) return; setState("busy"); try { setRes(await searchPlaces(q.trim())); setState("idle"); } catch { setState("error"); setRes([]); } };
  return (
    <form className="search nav-search" role="search" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <Icon.search size={16} />
      <input aria-label={placeholder} placeholder={placeholder} value={q} onChange={(e) => { setQ(e.target.value); setRes(null); }} />
      <button className="btn" type="submit" disabled={state === "busy"}>{state === "busy" ? "…" : "Search"}</button>
      {res && (
        <div className="results" role="listbox">
          {state === "error" && <div className="hint">Search is unavailable right now. Try again.</div>}
          {state !== "error" && !res.length && <div className="hint">No places found in the Tel Aviv-Yafo area.</div>}
          {res.map((p) => <button type="button" role="option" key={p.lat + "," + p.lon} onClick={() => { setQ(p.name); setRes(null); onPick(p); }}>{p.name}</button>)}
          <div className="hint">Search by OpenStreetMap Nominatim. Your search text is sent to that service.</div>
        </div>
      )}
    </form>
  );
}

// Remembers the trip while the user looks at a junction and comes back (this visit only).
let kept: { a: Place | null; b: Place | null; mode: Mode } = { a: null, b: null, mode: "foot" };

function Journey({ crashes, me, onLocate, geoMsg, routeLine, setRouteLine, onOpenPlace }: { crashes: Crash[]; me: Place | null; onLocate: () => void; geoMsg: string; routeLine: Route | null; setRouteLine: (r: Route | null, a: Place | null, b: Place | null) => void; onOpenPlace: (v: View) => void }) {
  const [a, setA] = useState<Place | null>(kept.a ?? me); const [b, setB] = useState<Place | null>(kept.b); const [mode, setMode] = useState<Mode>(kept.mode);
  useEffect(() => { kept = { a, b, mode }; }, [a, b, mode]);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle"); const [err, setErr] = useState("");
  useEffect(() => { if (me && !a) setA(me); }, [me]); // eslint-disable-line react-hooks/exhaustive-deps
  const near = useMemo(() => (routeLine ? crashesNearRoute(crashes, routeLine.line, 50) : []), [routeLine, crashes]);
  const spots = useMemo(() => junctionSummaries(near).slice(0, 5), [near]);
  const plan = async (m: Mode = mode) => { if (!a || !b) return; setState("busy"); setErr(""); try { setRouteLine(await getRoute(a, b, m), a, b); setState("idle"); } catch (e) { setState("error"); setErr((e as Error).message); setRouteLine(null, a, b); } };
  return (
    <div className="sheet-body">
      <div style={{ display: "grid", gap: 8 }}>
        <PlaceSearch placeholder="From: search a place" value={a?.name} onPick={setA} />
        <button className="btn ghost" style={{ justifySelf: "start" }} onClick={onLocate}><Icon.locate size={16} /> Use my location (asks permission)</button>
        {geoMsg && <p className="muted" role="status">{geoMsg}</p>}
        <PlaceSearch placeholder="To: search a destination" value={b?.name} onPick={setB} />
        <div className="seg modes" role="group" aria-label="How are you travelling?">{([["foot", "Walking", Icon.walk], ["bike", "Cycling", Icon.bike], ["car", "Driving", Icon.car]] as const).map(([m, n, Ic]) => <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); if (routeLine) plan(m); }}><Ic size={18} /><span>{n}</span></button>)}</div>
        <p className="muted">The route comes from OpenStreetMap routing for your mode. Recorded crashes along it are shown the same for everyone, whoever was involved.</p>
        <button className="btn wide" disabled={!a || !b || state === "busy"} onClick={() => plan()}>{state === "busy" ? "Finding a route…" : "Preview route"}</button>
      </div>
      {state === "error" && <StateMessage kind="error" title="Route preview unavailable">{err}. You can still open directions in Google Maps.</StateMessage>}
      {routeLine && state !== "error" && (
        <div style={{ display: "grid", gap: 10 }}>
          <div className="big-stat"><span className="v">{near.length}</span><span>injury crashes recorded within 50 m of this route, 2020–2024 ({near.filter((c) => c.severity !== "3").length} serious)</span></div>
          <p className="muted">Route {(routeLine.metres / 1000).toFixed(1)} km · about {Math.round(routeLine.seconds / 60)} min ({routeLine.provider}). Counts only exactly located crashes; this is a look at the past, not a safety rating of the route.</p>
          {spots.length > 0 && <><div className="label">Junctions along the way with the most recorded crashes</div>
            <div className="list">{spots.map((j) => <button key={j.key} className="list-row" onClick={() => onOpenPlace({ kind: "junction", key: j.key, lat: j.lat, lon: j.lon, names: [] })}><span className="t">{j.total} recorded crashes</span><span className="m">View →</span><span className="m">{j.serious} serious</span></button>)}</div></>}
        </div>
      )}
      {b && <a className="btn wide" href={googleMapsUrl(a, b, mode)} target="_blank" rel="noreferrer"><Icon.external size={16} /> Open directions in Google Maps</a>}
      <p className="muted">GeoPulse does not suggest “safer” routes: there is no validated method for that yet. Never use your phone while driving.</p>
    </div>
  );
}

function ReportFlow({ map }: { map: MLMap | null }) {
  const [reports, setReports] = useLocal<CommunityReport[]>(KEYS.reports, []);
  const [step, setStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [stationary, setStationary] = useState(false);
  const [loc, setLoc] = useState<{ lat: number; lon: number; nearby: string } | null>(null);
  const [cat, setCat] = useState<HazardCategory | null>(null);
  const [desc, setDesc] = useState("");
  const [done, setDone] = useState<CommunityReport | null>(null);
  const pickCentre = () => { if (!map) return; const c = map.getCenter(); setLoc({ lat: +c.lat.toFixed(6), lon: +c.lng.toFixed(6), nearby: nearbyStreetNames(map, c).slice(0, 2).join(" & ") }); setStep(2); };
  if (done) return (
    <div className="sheet-body">
      <h2>Report sent for review</h2>
      <p>Reference <b>{done.id}</b> · status <span className="pill pending">Pending review</span></p>
      <p className="muted">In this prototype your report is stored in this browser and appears in the simulated municipal review queue (GeoPulse Intelligence → Community observations). It is not sent to a real municipality, and it is never mixed with official crash records.</p>
      <div style={{ display: "flex", gap: 8 }}><a className="btn wide" href="#/navigate/saved">See my reports</a><button className="btn wide" onClick={() => { setDone(null); setStep(0); setLoc(null); setCat(null); setDesc(""); }}>Report another</button></div>
    </div>
  );
  return (
    <div className="sheet-body">
      <ol className="steps" aria-label="Steps">{["Safety", "Location", "Hazard", "Details", "Review"].map((s, i) => <li key={s} aria-current={step === i ? "step" : undefined} className={i < step ? "done" : ""}>{s}</li>)}</ol>
      {step === 0 && <>
        <p>Only report when you are safely stopped. Never use your phone while driving or riding.</p>
        <label className="check" style={{ gridTemplateColumns: "16px 1fr" }}><input type="checkbox" checked={stationary} onChange={(e) => setStationary(e.target.checked)} /><span>I am not driving or riding right now</span></label>
        <button className="btn wide" disabled={!stationary} onClick={() => setStep(1)}>Continue</button>
      </>}
      {step === 1 && <>
        <p>Move the map so the cross sits on the hazard, then confirm. Your own location is not used or stored.</p>
        <div className="crosshair" aria-hidden />
        <button className="btn wide" onClick={pickCentre} disabled={!map}><Icon.pin size={16} /> Use the point under the cross</button>
      </>}
      {step === 2 && <>
        <p>What kind of hazard?</p>
        <div className="hazards">{HAZARDS.map((h) => <button key={h} className="chip" aria-pressed={cat === h} onClick={() => setCat(h)}>{h}</button>)}</div>
        <div style={{ display: "flex", gap: 8 }}><button className="btn ghost" onClick={() => setStep(1)}>Back</button><button className="btn wide" disabled={!cat} onClick={() => setStep(3)}>Continue</button></div>
      </>}
      {step === 3 && <>
        <label style={{ display: "grid", gap: 6 }}><span>Describe it (optional)</span>
          <textarea className="select" maxLength={280} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Deep pothole in the right lane" /></label>
        <span className="muted">{280 - desc.length} characters left. Please don't include names, phone numbers or car plates.</span>
        <div style={{ display: "flex", gap: 8 }}><button className="btn ghost" onClick={() => setStep(2)}>Back</button><button className="btn wide" onClick={() => setStep(4)}>Review</button></div>
      </>}
      {step === 4 && loc && cat && <>
        <table className="dt"><tbody>
          <tr><td>Hazard</td><td>{cat}</td></tr><tr><td>Location</td><td>{loc.nearby || "Point chosen on map"} ({loc.lat.toFixed(5)}, {loc.lon.toFixed(5)})</td></tr>
          <tr><td>Description</td><td>{desc || "None"}</td></tr><tr><td>Personal data</td><td>None collected</td></tr>
        </tbody></table>
        <div style={{ display: "flex", gap: 8 }}><button className="btn ghost" onClick={() => setStep(3)}>Back</button>
          <button className="btn wide" onClick={() => { const r: CommunityReport = { id: uid(), lat: loc.lat, lon: loc.lon, category: cat, description: desc.trim(), nearby: loc.nearby, submitted: nowIso(), status: "Pending review", officerNotes: "", history: [{ at: nowIso(), text: "Submitted by a member of the public (GeoPulse Navigate)" }] }; setReports([r, ...reports]); setDone(r); }}>Submit report</button></div>
      </>}
    </div>
  );
}

function Saved({ onOpen }: { onOpen: (p: SavedPlace) => void }) {
  const [saved, setSaved] = useLocal<SavedPlace[]>(KEYS.saved, []);
  const [reports] = useLocal<CommunityReport[]>(KEYS.reports, []);
  return (
    <div className="sheet-body">
      <div className="label">Saved places ({saved.length})</div>
      {!saved.length ? <p className="muted">Tap a place on the map and choose “Save place”.</p> : <div className="list">{saved.map((p) => (
        <div key={p.id} className="list-row" style={{ cursor: "default" }}><button className="t linkbtn" onClick={() => onOpen(p)}>{p.name}</button><button className="btn ghost" onClick={() => setSaved((x) => x.filter((y) => y.id !== p.id))}>Remove</button></div>))}</div>}
      <div className="label" style={{ marginTop: 10 }}>My hazard reports ({reports.length})</div>
      {!reports.length ? <p className="muted">Reports you submit appear here with their review status.</p> : <div className="list">{reports.map((r) => (
        <div key={r.id} className="list-row" style={{ cursor: "default" }}><span className="t">{r.category}</span><span className={`pill ${{ "Pending review": "pending", Verified: "verified", Rejected: "rejected", Resolved: "resolved" }[r.status]}`}>{r.status}</span>
          <span className="m">{r.nearby || "Point on map"} · {new Date(r.submitted).toLocaleDateString("en-GB")}</span><span className="m">{r.status === "Pending review" ? "Awaiting review" : "Reviewed"}</span></div>))}</div>}
      <p className="muted">Stored only on this device. Prototype: reviews happen in the simulated municipal workspace.</p>
    </div>
  );
}

function About({ meta, total }: { meta: Meta; total: number }) {
  return (
    <div className="sheet-body about">
      <h2>What this map shows</h2>
      <p>Places in Tel&nbsp;Aviv‑Yafo where police recorded a road crash in which someone was injured, 2020–2024: {fmt(total)} crashes. The information comes from Israel's Central Bureau of Statistics.</p>
      <h2>What it does not show</h2>
      <p>It does not predict future crashes, rate how safe a street is, or show live traffic. Crashes without injury are not included. A place with nothing highlighted is not necessarily safe.</p>
      <h2>Why the past is not a prediction</h2>
      <p>Busy places record more crashes simply because more people pass through them, and small numbers can be chance. Use the map to be aware, not to judge risk.</p>
      <h2>Walking, cycling or driving</h2>
      <p>Choose how you travel in Journey to get a walking, cycling or driving route, then see where injury crashes were recorded along and around it. The map shows the same records for everyone; the only road-user detail in the data is whether a pedestrian was hit. Fewer recorded crashes along a route does not make it safer.</p>
      <h2>Citizen reports are different</h2>
      <p>Hazards you report are your observations. They go to a review queue and are never counted as official crash records.</p>
      <MyMapsExport />
      <h2>Coming later (concept)</h2>
      <div className="concept"><span className="label">Concept · not built</span><p>Spoken, hands-free advisories when approaching a place with many recorded crashes, designed so drivers never need to look at or touch the screen. This needs validated thresholds and safety testing first. No live crash detection is planned or implied.</p></div>
      <p className="muted">Data {meta.dataVersion} · map © OpenStreetMap contributors (OpenFreeMap) · search and routing by OpenStreetMap services · independent prototype, not affiliated with Google, Waze or any authority.</p>
    </div>
  );
}
