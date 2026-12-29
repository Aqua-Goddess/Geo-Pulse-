// Optional Google Maps view for GeoPulse Navigate. Same filtered features, same place sheet; MapLibre stays the default.
// The key is a browser key (Google Maps Demo Key) read from VITE_GOOGLE_MAPS_KEY in .env.local (git-ignored).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Map as MLMap } from "maplibre-gl";
import { SEV_HEX } from "../map/mapCore";
import type { Route } from "../services/geo";

const KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined;
const MIN_ZOOM = 14; // like the GeoPulse view: places appear at street zoom
const MAX_MARKERS = 600;
type Pick = { kind: "junction" | "crash"; key: string; lat: number; lon: number; names: string[] };
// shortcut: no @types/google.maps dependency; the few calls used are typed loosely here.
declare global { interface Window { google?: any; gm_authFailure?: () => void; __gpGoogle?: any } }

let loader: Promise<void> | null = null;
function loadGoogle(onAuthFail: () => void): Promise<void> {
  window.gm_authFailure = onAuthFail;
  if (window.google?.maps?.importLibrary) return Promise.resolve();
  loader ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY!)}&v=weekly&loading=async&callback=__gpGoogleReady`;
    (window as any).__gpGoogleReady = () => ok();
    s.onerror = () => { loader = null; fail(new Error("script")); };
    document.head.appendChild(s);
  });
  return loader;
}

// The Google map currently on screen (null when the GeoPulse map is shown), so "the point under the cross" reads the visible map.
export const shownGoogleMap: { current: any } = { current: null };
/** Centre of whichever map is visible, plus whether street names can be read from the GeoPulse map. */
export function visibleCentre(ml: { getCenter(): { lat: number; lng: number } } | null) {
  const g = shownGoogleMap.current?.getCenter();
  return g ? { lat: g.lat() as number, lng: g.lng() as number, google: true } : ml ? { ...ml.getCenter(), google: false } : null;
}
export function GoogleView({ fc, selectedKey, routeLine, onPick }: { fc: GeoJSON.FeatureCollection; selectedKey?: string; routeLine: Route | null; onPick: (p: Pick) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "nokey" | "error" | "auth">(KEY ? "loading" : "nokey");
  const [note, setNote] = useState("");
  const g = useRef<{ map?: any; markers: any[]; line?: any }>({ markers: [] });
  const fcRef = useRef(fc); fcRef.current = fc;
  const pickRef = useRef(onPick); pickRef.current = onPick;

  const draw = () => {
    const { map } = g.current; const gm = window.google?.maps; if (!map || !gm?.marker) return;
    g.current.markers.forEach((m) => (m.map = null)); g.current.markers = [];
    if (map.getZoom() < MIN_ZOOM) { setNote("Zoom in to street level to see places with recorded crashes."); return; }
    const b = map.getBounds(); if (!b) return;
    const inView = fcRef.current.features.filter((f) => { const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates; return b.contains({ lat, lng }); });
    inView.sort((a, b2) => (b2.properties!.count ?? 1) - (a.properties!.count ?? 1));
    for (const f of inView.slice(0, MAX_MARKERS)) {
      const p = f.properties!; const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
      const dot = document.createElement("button");
      const junction = p.kind === "junction"; const size = junction ? Math.min(14 + Math.sqrt(p.count) * 4, 34) : 10;
      dot.className = `gm-dot${junction ? " ring" : ""}${String(p.key) === selectedKey ? " sel" : ""}`;
      dot.style.cssText = `width:${size}px;height:${size}px;--c:${SEV_HEX[p.sev as "1" | "2" | "3"]}`;
      dot.textContent = junction && p.count > 1 ? String(p.count) : "";
      dot.setAttribute("aria-label", junction ? `Junction with ${p.count} recorded crashes` : "Recorded crash");
      const m = new gm.marker.AdvancedMarkerElement({ map, position: { lat, lng }, content: dot, title: dot.getAttribute("aria-label") });
      m.addListener("click", () => pickRef.current({ kind: p.kind, key: String(p.key), lat, lon: lng, names: [] }));
      g.current.markers.push(m);
    }
    setNote(inView.length > MAX_MARKERS ? `Showing the ${MAX_MARKERS} places with most records in view; zoom in for all.` : "");
  };

  useEffect(() => {
    if (!KEY) return;
    let gone = false;
    loadGoogle(() => setState("auth")).then(async () => {
      if (gone) return;
      const gm = window.google.maps;
      await Promise.all([gm.importLibrary("maps"), gm.importLibrary("marker")]);
      if (gone || !el.current) return;
      const map = new gm.Map(el.current, { center: { lat: 32.0853, lng: 34.7818 }, zoom: 13, mapId: "DEMO_MAP_ID", colorScheme: gm.ColorScheme?.DARK ?? "DARK", disableDefaultUI: true, zoomControl: true, clickableIcons: false, gestureHandling: "greedy" });
      g.current.map = map; shownGoogleMap.current = map; if (import.meta.env.DEV) window.__gpGoogle = map;
      map.addListener("idle", draw);
      setState("ready");
    }, () => !gone && setState("error"));
    return () => { gone = true; shownGoogleMap.current = null; g.current.markers.forEach((m) => (m.map = null)); g.current = { markers: [] }; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state === "ready") draw(); }, [fc, selectedKey, state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const gm = window.google?.maps; const { map } = g.current; if (state !== "ready" || !map) return;
    g.current.line?.setMap(null); g.current.line = undefined;
    if (routeLine) {
      g.current.line = new gm.Polyline({ map, path: routeLine.line.map(([lng, lat]) => ({ lat, lng })), strokeColor: "#c2812f", strokeWeight: 5, strokeOpacity: 0.9 });
      const b = new gm.LatLngBounds(); routeLine.line.forEach(([lng, lat]) => b.extend({ lat, lng })); map.fitBounds(b, { top: 90, bottom: 340, left: 40, right: 40 });
    }
  }, [routeLine, state]);
  useEffect(() => { const { map } = g.current; if (state === "ready" && map && selectedKey) { const f = fc.features.find((x) => String(x.properties!.key) === selectedKey); if (f) { const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates; map.panTo({ lat, lng }); if (map.getZoom() < 15.5) map.setZoom(16); } } }, [selectedKey, state]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="nav-map google" role="region" aria-label="Google Maps view of recorded injury crashes">
      <div ref={el} style={{ position: "absolute", inset: 0 }} />
      {state !== "ready" && (
        <div className="gm-state" role="status">
          {state === "loading" && <p>Loading Google Maps…</p>}
          {state === "nokey" && <><b>Google Maps view needs a key</b><p>Add a free Google Maps Demo Key as <code>VITE_GOOGLE_MAPS_KEY</code> in <code>.env.local</code>, then restart the app. See README › Google Maps view. The GeoPulse map works without it.</p></>}
          {state === "error" && <><b>Google Maps could not load</b><p>Check the connection, or switch back to the GeoPulse map.</p></>}
          {state === "auth" && <><b>Google rejected the key</b><p>The key is invalid, restricted to another site, or past today's free Demo Key limit (it resets daily). Switch back to the GeoPulse map.</p></>}
        </div>
      )}
      {state === "ready" && note && <div className="gm-note" role="status">{note}</div>}
    </div>
  );
}

/** The "point under the cross" marker, drawn on the GeoPulse map at the centre of the part not covered by the panel.
 *  Map padding moves getCenter() to that same spot, so visibleCentre() reads exactly where the cross is. */
export function MapCross({ map }: { map: MLMap | null }) {
  const [pt, setPt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!map || shownGoogleMap.current) return;
    const box = map.getContainer();
    const fit = () => {
      const sheet = document.querySelector(".sheet"), r = box.getBoundingClientRect();
      const bottom = sheet ? Math.max(0, Math.min(r.height - 120, r.bottom - sheet.getBoundingClientRect().top)) : 0;
      map.setPadding({ top: 72, bottom, left: 0, right: 0 });
      const p = map.project(map.getCenter()); setPt({ x: p.x, y: p.y });
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(box); const s = document.querySelector(".sheet"); if (s) ro.observe(s);
    return () => { ro.disconnect(); map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); };
  }, [map]);
  return map && pt ? createPortal(<div className="crosshair on-map" style={{ left: pt.x, top: pt.y }} aria-hidden />, map.getContainer()) : null;
}
