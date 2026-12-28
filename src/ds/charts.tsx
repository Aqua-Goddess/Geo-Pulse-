// Chart primitives. Every value is printed as text beside its mark, so colour is never the only channel.
import type { Crash } from "../data/aggregate";
import { SEV_COLOR, fmt } from "./components";

export interface Col { key: string; label: string; value: number; seg?: [string, number][]; }

/** Vertical columns; click a column to filter by it (cross-filtering). */
export function Columns({ data, onSelect, active, height = 130, ariaLabel }: { data: Col[]; onSelect?: (k: string) => void; active?: string; height?: number; ariaLabel: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="cols" role="group" aria-label={ariaLabel} style={{ height: height + 44 }}>
      {data.map((d) => {
        const h = (d.value / max) * height;
        const body = (
          <>
            <span className="cv num">{fmt(d.value)}</span>
            <span className="cbar" style={{ height: Math.max(2, h) }}>
              {d.seg ? d.seg.map(([c, v]) => v > 0 && <span key={c} style={{ height: `${(v / Math.max(1, d.value)) * 100}%`, background: c }} />) : <span style={{ height: "100%", background: "var(--text-3)" }} />}
            </span>
            <span className="cl">{d.label}</span>
          </>
        );
        return onSelect
          ? <button key={d.key} type="button" className="col" aria-pressed={active === d.key} onClick={() => onSelect(d.key)} aria-label={`${d.label}: ${fmt(d.value)}, filter by this`} title={`${d.label}: ${fmt(d.value)} — click to filter`}>{body}</button>
          : <div key={d.key} className="col" role="img" aria-label={`${d.label}: ${fmt(d.value)}`} title={`${d.label}: ${fmt(d.value)}`}>{body}</div>;
      })}
    </div>
  );
}

/** Horizontal bars with a comparison tick (e.g. citywide share). Clickable for cross-filtering. */
export function Rows({ data, total, onSelect, active, compare }: { data: Col[]; total: number; onSelect?: (k: string) => void; active?: string; compare?: Map<string, number> }) {
  return (
    <div className="rows">
      {data.map((d) => {
        const pct = total ? (d.value / total) * 100 : 0;
        const inner = (
          <>
            <span className="rl">{d.label}</span><span className="rv num">{fmt(d.value)} · {pct.toFixed(1)}%</span>
            <span className="rt"><span className="rf" style={{ width: `${pct}%` }} />{compare?.has(d.key) && <span className="rc" style={{ left: `${compare.get(d.key)}%` }} title={`Citywide ${compare.get(d.key)!.toFixed(1)}%`} />}</span>
          </>
        );
        return onSelect ? <button key={d.key} type="button" className="rowb" aria-pressed={active === d.key} aria-label={`${d.label}: ${fmt(d.value)}, ${pct.toFixed(1)}%, filter by this`} onClick={() => onSelect(d.key)}>{inner}</button> : <div key={d.key} className="rowb">{inner}</div>;
      })}
    </div>
  );
}

export const sevSeg = (c: Record<string, number>): [string, number][] => [[SEV_COLOR["3"], c["3"]], [SEV_COLOR["2"], c["2"]], [SEV_COLOR["1"], c["1"]]];

/** Static dot map (no tiles): equirectangular projection of exact crash points. Used where a live map would be overkill. */
export function MiniMap({ crashes, width = 320, height = 360, center, radiusM, mark, label }: { crashes: Crash[]; width?: number; height?: number; center?: [number, number]; radiusM?: number; mark?: { lat: number; lon: number }[]; label: string }) {
  const pts = crashes.filter((c) => c.lat !== null) as (Crash & { lat: number; lon: number })[];
  let la0: number, la1: number, lo0: number, lo1: number;
  if (center && radiusM) { const dLa = radiusM / 111320, dLo = radiusM / (111320 * Math.cos((center[1] * Math.PI) / 180)); [lo0, lo1, la0, la1] = [center[0] - dLo, center[0] + dLo, center[1] - dLa, center[1] + dLa]; }
  else { la0 = 32.028; la1 = 32.147; lo0 = 34.739; lo1 = 34.848; }
  const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const s = Math.min(width / ((lo1 - lo0) * k), height / (la1 - la0));
  const ox = (width - (lo1 - lo0) * k * s) / 2, oy = (height - (la1 - la0) * s) / 2;
  const P = (lat: number, lon: number) => [ox + (lon - lo0) * k * s, oy + (la1 - lat) * s];
  const inView = pts.filter((c) => c.lat >= la0 && c.lat <= la1 && c.lon >= lo0 && c.lon <= lo1);
  return (
    <svg className="minimap" width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <rect width={width} height={height} fill="var(--bg)" />
      {inView.sort((a, b) => +b.severity - +a.severity).map((c) => { const [x, y] = P(c.lat, c.lon); return <circle key={c.id} cx={x} cy={y} r={c.severity === "1" ? 2.6 : c.severity === "2" ? 2 : 1.3} fill={SEV_COLOR[c.severity]} opacity={0.85} />; })}
      {mark?.map((m, i) => { const [x, y] = P(m.lat, m.lon); return <circle key={i} cx={x} cy={y} r={9} fill="none" stroke="var(--ochre)" strokeWidth={2} />; })}
      {radiusM && <text x={8} y={height - 8} fontSize={10} fill="var(--text-3)">{Math.round(radiusM * 2)} m across · North up</text>}
    </svg>
  );
}
