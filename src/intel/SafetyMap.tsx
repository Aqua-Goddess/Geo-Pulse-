// Safety Map: the default Intelligence workspace (PRD module 2).
import { useEffect, useMemo, useRef, useState } from "react";
import type { Map as MLMap, MapGeoJSONFeature } from "maplibre-gl";
import { placement, toFeatures } from "../data/aggregate";
import { IconButton, PanelHead, StateMessage, fmt, SEV_COLOR } from "../ds/components";
import { Icon } from "../ds/icons";
import { NO_MAP_MESSAGE, webglAvailable, addCrashLayers, createMap, safeRemove, fitPadding, nearbyStreetNames, setBasemapLabels, setCrashData, setSelected, streetIndex, TA_BOUNDS, visible } from "../map/mapCore";
import FilterPanel from "./FilterPanel";
import LocationDrawer from "./LocationDrawer";
import { describeFilters, useIntel } from "./state";

type Layers = { points: boolean; junctions: boolean; density: boolean; labels: boolean };

export default function SafetyMap() {
  const { filtered, meta, filters, selection, select } = useIntel();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [basemapError, setBasemapError] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [layersOpen, setLayersOpen] = useState(false);
  const [layers, setLayers] = useState<Layers>({ points: true, junctions: true, density: false, labels: true });
  const [tip, setTip] = useState<{ x: number; y: number; t: string; m: string } | null>(null);
  const fc = useMemo(() => toFeatures(filtered), [filtered]);
  const pl = useMemo(() => placement(filtered), [filtered]);

  const [noMap, setNoMap] = useState(false);
  useEffect(() => {
    if (!webglAvailable()) { setNoMap(true); return; }
    const map = createMap(el.current!, { padding: { top: 70, left: 340, right: 400, bottom: 60 }, onBasemapError: () => setBasemapError(true) });
    mapRef.current = map;
    map.on("load", () => {
      if (mapRef.current !== map) return; // a discarded map (StrictMode remount) finished loading late
      addCrashLayers(map, fc, "intel");
      setReady(true);
      const hoverable = ["gp-points", "gp-junctions", "gp-clusters"];
      let hovered: MapGeoJSONFeature | null = null;
      map.on("mousemove", (e) => {
        const f = map.queryRenderedFeatures(e.point, { layers: hoverable })[0];
        if (hovered && hovered.id !== undefined) map.setFeatureState({ source: "gp-crashes", id: hovered.id }, { hover: false });
        hovered = f ?? null;
        map.getCanvas().style.cursor = f ? "pointer" : "";
        if (!f) return setTip(null);
        if (f.id !== undefined && !f.properties.cluster) map.setFeatureState({ source: "gp-crashes", id: f.id }, { hover: true });
        const p = f.properties;
        if (p.cluster) setTip({ x: e.point.x, y: e.point.y, t: `${fmt(p.total)} recorded crashes`, m: `${fmt(p.serious)} fatal or severe · map grouping, click to zoom in` });
        else if (p.kind === "junction") setTip({ x: e.point.x, y: e.point.y, t: `Junction · ${fmt(p.count)} crash${p.count > 1 ? "es" : ""}`, m: `${p.fatal} fatal · ${p.severe} severe · ${p.light} light` });
        else setTip({ x: e.point.x, y: e.point.y, t: `${["", "Fatal", "Severe", "Light"][p.sev]} injury crash`, m: "Exact location" });
      });
      map.on("mouseleave", "gp-points", () => setTip(null));
      map.on("click", (e) => {
        const f = map.queryRenderedFeatures(e.point, { layers: hoverable })[0];
        if (!f) return;
        const g = f.geometry as GeoJSON.Point; const [lon, lat] = g.coordinates;
        if (f.properties.cluster) {
          (map.getSource("gp-crashes") as import("maplibre-gl").GeoJSONSource).getClusterExpansionZoom(f.properties.cluster_id).then((z) => map.easeTo({ center: [lon, lat], zoom: z + 0.3, duration: 450 }));
          return;
        }
        select({ kind: f.properties.kind, key: String(f.properties.key), lat, lon, names: nearbyStreetNames(map, { lng: lon, lat }) });
      });
    });
    return () => { setReady(false); mapRef.current = null; safeRemove(map); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (ready && mapRef.current) setCrashData(mapRef.current, fc); }, [fc, ready]);
  useEffect(() => {
    const m = mapRef.current; if (!ready || !m) return;
    visible(m, ["gp-points"], layers.points); visible(m, ["gp-junctions", "gp-junction-count"], layers.junctions);
    visible(m, ["gp-clusters", "gp-cluster-count"], layers.points || layers.junctions); visible(m, ["gp-density"], layers.density); setBasemapLabels(m, layers.labels);
  }, [layers, ready]);
  useEffect(() => {
    const m = mapRef.current; if (!ready || !m) return;
    setSelected(m, selection);
    if (selection) { const z = Math.max(m.getZoom(), 15.2); m.easeTo({ center: [selection.lon, selection.lat], zoom: z, duration: 500, padding: fitPadding(el.current!, { left: filtersOpen ? 340 : 0, right: 420, top: 0, bottom: 0 }) }); }
  }, [selection, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="workspace">
      {noMap && <div className="map-fallback" role="status"><StateMessage kind="error" title="Map unavailable">{NO_MAP_MESSAGE}</StateMessage></div>}
      <div id="map" ref={el} role="region" aria-label="Map of recorded injury crashes in Tel Aviv-Yafo" />
      <div className="topbar">
        <div className="title-block"><h1>Safety Map</h1><span>Tel&nbsp;Aviv‑Yafo · recorded injury crashes · {describeFilters(filters, meta.labels)}</span></div>
        <div className="grow" />
        <StreetSearch map={mapRef.current} ready={ready} />
      </div>
      {!filtersOpen && <div className="filters-toggle"><button className="btn" onClick={() => setFiltersOpen(true)}><Icon.filter size={16} /> Filters</button></div>}
      <aside className={`panel filters ${filtersOpen ? "" : "closed"}`} aria-label="Filters" aria-hidden={!filtersOpen}>
        <PanelHead title="Filters" onClose={() => setFiltersOpen(false)} />
        <div className="panel-body"><FilterPanel /></div>
      </aside>

      <div className="right-col">
        <div className="controls">
          <div className="ctl">
            <IconButton label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Icon.plus size={16} /></IconButton>
            <IconButton label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Icon.minus size={16} /></IconButton>
            <IconButton label="Show all of Tel Aviv-Yafo" onClick={() => mapRef.current && mapRef.current.fitBounds(TA_BOUNDS, { padding: fitPadding(el.current!, { top: 70, left: filtersOpen ? 340 : 20, right: 400, bottom: 60 }) })}><Icon.home size={16} /></IconButton>
          </div>
          <div className="ctl"><IconButton label="Map layers" pressed={layersOpen} onClick={() => setLayersOpen(!layersOpen)}><Icon.layers size={16} /></IconButton></div>
        </div>
        {layersOpen && <LayersPopover layers={layers} setLayers={setLayers} />}
        {selection ? <LocationDrawer /> : <Legend pl={pl} />}
      </div>

      <div className={`summary ${filtersOpen ? "shifted" : ""}`} aria-live="polite">
        <span><b>{fmt(pl.total)}</b> match</span><span className="sep" />
        <span><b>{fmt(pl.point)}</b> exact</span>
        <span><b>{fmt(pl.junction)}</b> at junctions</span><span className="sep" />
        <span title="CBS placed these at a street centre or the city centre, so they are counted but not drawn"><b>{fmt(pl.street + pl.unknown)}</b> approximate, not drawn</span>
      </div>
      {!ready && !basemapError && !noMap && <div className="map-loading" role="status">Loading map…</div>}
      {basemapError && <div className="panel" style={{ left: "50%", top: 70, transform: "translateX(-50%)", padding: 10, zIndex: 6 }}><StateMessage kind="error" title="Basemap unavailable">Street tiles could not load. Crash data is unaffected and still shown.</StateMessage></div>}
      {tip && <div className="tooltip" style={{ left: tip.x, top: tip.y }}><div className="t">{tip.t}</div><div className="m">{tip.m}</div></div>}
      <div className="attrib">Data: <a href={meta.source.dataset} target="_blank" rel="noreferrer">CBS public-use file</a> (data.gov.il), fetched {meta.source.fetched} · data {meta.dataVersion}</div>
    </div>
  );
}

function LayersPopover({ layers, setLayers }: { layers: Layers; setLayers: (l: Layers) => void }) {
  const row = (k: keyof Layers, name: string, note?: string) => (
    <label className="check" style={{ gridTemplateColumns: "16px 1fr" }}>
      <input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} />
      <span>{name}{note && <span style={{ display: "block", color: "var(--text-3)", fontSize: "var(--fs-11)" }}>{note}</span>}</span>
    </label>
  );
  return (
    <div className="panel layers-pop" role="dialog" aria-label="Map layers">
      <div className="label" style={{ marginBottom: 4 }}>Layers</div>
      {row("points", "Exact crash locations")}
      {row("junctions", "Junction locations", "Crashes CBS placed on a junction point")}
      {row("density", "Density", "Visual density of mapped crashes. Not a statistical hotspot test.")}
      {row("labels", "Street labels")}
    </div>
  );
}

function Legend({ pl }: { pl: ReturnType<typeof placement> }) {
  return (
    <section className="panel legend" aria-label="Legend">
      <div className="label">Legend</div>
      {[["1", 13, "Fatal"], ["2", 10, "Severe"], ["3", 7, "Light"]].map(([s, d, n]) => (
        <div className="row" key={s as string}><svg width="22" height="16" aria-hidden><circle cx="11" cy="8" r={(d as number) / 2} fill={SEV_COLOR[s as string]} stroke="#0b0c0a" /></svg><span>{n} injury crash · exact location</span></div>
      ))}
      <div className="row"><svg width="22" height="16" aria-hidden><circle cx="11" cy="8" r="6" fill="none" stroke="#6aabf1" strokeWidth="2" /></svg><span>Junction · ring colour = most severe crash recorded</span></div>
      <div className="row"><svg width="22" height="16" aria-hidden><circle cx="11" cy="8" r="7" fill="#2a2e25" stroke="#5b604f" /></svg><span>Map grouping at low zoom (not a hotspot)</span></div>
      <div className="note">{fmt(pl.street + pl.unknown)} matching crashes have only an approximate location (street or city centre) and are counted, not drawn. Select a point or junction to investigate.</div>
    </section>
  );
}

function StreetSearch({ map, ready }: { map: MLMap | null; ready: boolean }) {
  const [q, setQ] = useState(""); const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState<Map<string, [number, number, number, number]>>(new Map());
  useEffect(() => {
    if (!map || !ready) return;
    const upd = () => setIdx((prev) => { const n = streetIndex(map); for (const [k, v] of prev) if (!n.has(k)) n.set(k, v); return n; });
    upd(); map.on("idle", upd); return () => { map.off("idle", upd); };
  }, [map, ready]);
  const res = q.trim().length < 2 ? [] : [...idx.keys()].filter((n) => n.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);
  const goTo = (n: string) => { const b = idx.get(n)!; map?.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 120, maxZoom: 16.5, duration: 600 }); setQ(n); setOpen(false); };
  return (
    <div className="search" role="search">
      <Icon.search size={16} />
      <input aria-label="Search streets" placeholder="Search a street (OpenStreetMap names)" value={q} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown={(e) => { if (e.key === "Enter" && res[0]) goTo(res[0]); }} />
      {open && q.trim().length >= 2 && (
        <div className="results" role="listbox">
          {res.length ? res.map((n) => <button key={n} role="option" onMouseDown={() => goTo(n)}>{n}</button>)
            : <div className="hint">No street with that name in the loaded map area. Zoom or pan to load more streets.</div>}
        </div>
      )}
    </div>
  );
}
