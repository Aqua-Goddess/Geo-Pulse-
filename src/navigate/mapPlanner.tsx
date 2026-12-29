// Map-based journey planning: tap to place A and B, add waypoints, drag any point (or move it with buttons).
// Routes are recalculated only when a point is placed, dropped or nudged, never while dragging.
import { useEffect, useRef } from "react";
import maplibregl, { type Map as MLMap } from "maplibre-gl";
import { locateOnLine } from "../data/aggregate";
import type { Place, Route } from "../services/geo";

export type PlanMode = "search" | "pick" | "custom";
export type Pt = [number, number]; // [lon, lat]
export interface Points { a: Place | null; b: Place | null; via: Pt[] }
export const MAX_VIA = 5;
/** True while a map planner owns map clicks, so Navigate does not open a crash panel instead. */
export const journeyPicking = { current: false };
const NUDGE_M = 20;

export const placeAt = (lon: number, lat: number, name = "Point on map"): Place => ({ name, lat: +lat.toFixed(6), lon: +lon.toFixed(6) });

/** Insert a waypoint in route order: by its position along the current route line (or at the end). */
export function insertVia(via: Pt[], p: Pt, line: Pt[] | null): Pt[] {
  if (!line || line.length < 2 || !via.length) return [...via, p];
  const at = (q: Pt) => locateOnLine(q[1], q[0], line).along;
  const k = at(p), next = [...via];
  const i = next.findIndex((v) => at(v) > k);
  next.splice(i < 0 ? next.length : i, 0, p);
  return next;
}
export function nudge(p: Pt, dir: "n" | "s" | "e" | "w"): Pt {
  const dLat = NUDGE_M / 111_320, dLon = NUDGE_M / (111_320 * Math.cos((p[1] * Math.PI) / 180));
  return dir === "n" ? [p[0], p[1] + dLat] : dir === "s" ? [p[0], p[1] - dLat] : dir === "e" ? [p[0] + dLon, p[1]] : [p[0] - dLon, p[1]];
}
/** A point half-way along the route, for adding a waypoint without a pointer. */
export function midRoute(line: Pt[]): Pt {
  const total = locateOnLine(line[0][1], line[0][0], line).total;
  let run = 0;
  for (let i = 1; i < line.length; i++) {
    const [x0, y0] = line[i - 1], [x1, y1] = line[i];
    const d = Math.hypot((x1 - x0) * 111_320 * Math.cos((y0 * Math.PI) / 180), (y1 - y0) * 111_320);
    if (run + d >= total / 2) { const t = d ? (total / 2 - run) / d : 0; return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]; }
    run += d;
  }
  return line[Math.floor(line.length / 2)];
}

/** Draws A, B and numbered waypoint markers; wires map clicks and marker drags to `onChange`. */
export function useMapPlanner({ map, mode, pts, route, onChange }: { map: MLMap | null; mode: PlanMode; pts: Points; route: Route | null; onChange: (p: Points) => void }) {
  const markers = useRef<maplibregl.Marker[]>([]);
  const latest = useRef({ pts, route, onChange });
  latest.current = { pts, route, onChange };
  useEffect(() => {
    journeyPicking.current = mode !== "search";
    return () => { journeyPicking.current = false; };
  }, [mode]);
  useEffect(() => { // map taps: pick sets A then B; custom adds a waypoint in route order
    if (!map || mode === "search") return;
    const click = (e: maplibregl.MapMouseEvent) => {
      const { pts: p, route: r, onChange: set } = latest.current;
      const here = placeAt(e.lngLat.lng, e.lngLat.lat);
      if (mode === "pick") { if (!p.a) set({ ...p, a: here }); else if (!p.b) set({ ...p, b: here }); return; }
      if (p.via.length < MAX_VIA) set({ ...p, via: insertVia(p.via, [here.lon, here.lat], r?.line ?? null) });
    };
    map.on("click", click);
    map.getCanvas().style.cursor = "crosshair";
    return () => { map.off("click", click); map.getCanvas().style.cursor = ""; };
  }, [map, mode]);
  useEffect(() => { // markers redrawn from state; dragging updates state only on drop
    markers.current.forEach((m) => m.remove()); markers.current = [];
    if (!map || mode === "search") return;
    const add = (lon: number, lat: number, label: string, kind: string, drop: (lon: number, lat: number) => void) => {
      const el = document.createElement("div");
      el.className = `gp-pt ${kind}`; el.textContent = label; el.setAttribute("aria-hidden", "true"); el.dataset.pt = label; el.title = label === "A" ? "Start (A): drag to move" : label === "B" ? "Destination (B): drag to move" : `Waypoint ${label}: drag to move`;
      el.addEventListener("click", (ev) => ev.stopPropagation()); // a tap on a marker never adds another point
      const m = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([lon, lat]).addTo(map);
      m.on("dragend", () => { const ll = m.getLngLat(); drop(ll.lng, ll.lat); });
      markers.current.push(m);
    };
    const { a, b, via } = pts;
    if (a) add(a.lon, a.lat, "A", "a", (lon, lat) => latest.current.onChange({ ...latest.current.pts, a: placeAt(lon, lat) }));
    if (mode === "custom") via.forEach((v, i) => add(v[0], v[1], String(i + 1), "via", (lon, lat) => {
      const p = latest.current.pts; const next = [...p.via]; next[i] = [+lon.toFixed(6), +lat.toFixed(6)]; latest.current.onChange({ ...p, via: next });
    }));
    if (b) add(b.lon, b.lat, "B", "b", (lon, lat) => latest.current.onChange({ ...latest.current.pts, b: placeAt(lon, lat) }));
    return () => { markers.current.forEach((m) => m.remove()); markers.current = []; };
  }, [map, mode, pts]);
}
