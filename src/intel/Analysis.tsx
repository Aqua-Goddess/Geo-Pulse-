// Pattern Discovery and Location Comparison (PRD modules 4 and 5).
import { applyFilters, byYearSeverity, countBy, DEFAULT_FILTERS, junctionSummaries, placement, recordsAt, share, bySeverity, type AttrKey, type Filters } from "../data/aggregate";
import { Columns, Rows, sevSeg, type Col } from "../ds/charts";
import { fmt, StateMessage, YearBars } from "../ds/components";
import FilterPanel from "./FilterPanel";
import { placeTitle } from "./LocationDrawer";
import { describeFilters, useIntel, type Sel } from "./state";

const YEARS = [2020, 2021, 2022, 2023, 2024];

export default function Analysis({ sub }: { sub?: string }) {
  const tab = sub === "compare" ? "compare" : "patterns";
  const { compare } = useIntel();
  return (
    <div className="screen">
      <div className="screen-head"><div><h1>Analysis</h1><p>Recorded patterns, descriptive only. A pattern in recorded crashes is not evidence of its cause.</p></div></div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "patterns"} onClick={() => (location.hash = "/intel/analysis")}>Pattern discovery</button>
        <button role="tab" aria-selected={tab === "compare"} onClick={() => (location.hash = "/intel/analysis/compare")}>Compare locations ({compare.length}/4)</button>
      </div>
      {tab === "patterns" ? <Patterns /> : <Compare />}
    </div>
  );
}

function Patterns() {
  const { filtered, crashes, filters: f, setFilters, meta, go } = useIntel();
  const L = meta.labels;
  const setAttr = (k: AttrKey, v: string) => setFilters((p) => ({ ...p, attrs: { ...p.attrs, [k]: p.attrs?.[k] === v ? "all" : v } }));
  const city = applyFilters(crashes, { ...DEFAULT_FILTERS, years: f.years, severities: f.severities });
  const cityShare = (key: (c: (typeof crashes)[0]) => string) => { const m = new Map<string, number>(); for (const [k, v] of countBy(city, key)) m.set(k, share(v, city.length)); return m; };
  const rowsOf = (k: "lighting" | "weather" | "surface" | "road", n = 6): Col[] => countBy(filtered, (c) => c[k]).slice(0, n).map(([code, v]) => ({ key: code, label: L[k][code] ?? `Code ${code}`, value: v }));
  const years = byYearSeverity(filtered, YEARS);
  const months = Array.from({ length: 12 }, (_, i) => ({ key: String(i + 1), label: "JFMAMJJASOND"[i], value: filtered.filter((c) => c.month === i + 1).length }));
  const dows = ["1", "2", "3", "4", "5", "6", "7"].map((d) => ({ key: d, label: L.dow[d], value: filtered.filter((c) => c.dow === d).length }));
  const types: Col[] = countBy(filtered, (c) => c.type).slice(0, 8).map(([k, v]) => ({ key: k, label: L.type[k], value: v }));
  const pl = placement(filtered);
  const sev = bySeverity(filtered);
  const active = Object.entries(f.attrs ?? {}).filter(([, v]) => v && v !== "all").length + (f.type !== "all" ? 1 : 0) + (f.daynight !== "all" ? 1 : 0);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "280px 1fr", gap: 32, paddingTop: 20 }}>
      <aside className="panel" style={{ position: "static", padding: "0 14px", alignSelf: "start" }} aria-label="Filters"><FilterPanel /></aside>
      <div style={{ display: "grid", gap: 26 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, paddingBottom: 14, borderBottom: "1px solid var(--line)" }}>
          <div><div style={{ font: "400 var(--fs-22)/1.1 var(--font-serif)" }}>{fmt(filtered.length)} crashes</div><div className="cap" style={{ color: "var(--text-3)", fontSize: "var(--fs-12)", marginTop: 4 }}>{describeFilters(f, L)} · {sev["1"]} fatal · {fmt(sev["2"])} severe · {fmt(sev["3"])} light</div></div>
          <div style={{ display: "flex", gap: 6 }}>
            {active > 0 && <button className="btn ghost" onClick={() => setFilters((p) => ({ ...DEFAULT_FILTERS, years: p.years, severities: p.severities }))}>Clear chart filters ({active})</button>}
            <button className="btn" onClick={() => go("map")}>View these {fmt(pl.mapped)} mapped records →</button>
          </div>
        </div>
        {filtered.length === 0 ? <StateMessage kind="empty">No recorded injury crashes match these filters.</StateMessage> : <>
          <div className="grid2" style={{ paddingTop: 0 }}>
            <div className="block"><h2>By year</h2><Columns ariaLabel="Crashes by year" data={years.map((y) => ({ key: String(y.year), label: String(y.year), value: y.c["1"] + y.c["2"] + y.c["3"], seg: sevSeg(y.c) }))}
              onSelect={(y) => setFilters((p) => ({ ...p, years: p.years.length === 1 && p.years[0] === +y ? YEARS : [+y] }))} active={f.years.length === 1 ? String(f.years[0]) : undefined} />
              {f.severities.includes("3") && <div className="cap">{meta.notes.lightInjuryDecline}</div>}</div>
            <div className="block"><h2>By month</h2><Columns ariaLabel="Crashes by month" data={months} onSelect={(m) => setAttr("month", m)} active={f.attrs?.month} /></div>
          </div>
          <div className="grid2" style={{ paddingTop: 0 }}>
            <div className="block"><h2>Crash type</h2><Rows data={types} total={filtered.length} onSelect={(t) => setFilters((p) => ({ ...p, type: p.type === t ? "all" : t }))} active={f.type} compare={cityShare((c) => c.type)} />
              <div className="cap">White tick = share across all of Tel Aviv-Yafo for the same years and severities.</div></div>
            <div className="block"><h2>Day of week</h2><Columns ariaLabel="Crashes by day of week" data={dows} onSelect={(d) => setAttr("dow", d)} active={f.attrs?.dow} height={110} />
              <h2 style={{ marginTop: 10 }}>Day or night</h2>
              <Rows data={["1", "5"].map((k) => ({ key: k, label: L.daynight[k], value: filtered.filter((c) => c.daynight === k).length }))} total={filtered.length} onSelect={(k) => setFilters((p) => ({ ...p, daynight: p.daynight === k ? "all" : (k as Filters["daynight"]) }))} active={f.daynight} />
              <div className="cap">Hour of day is not shown: the CBS time field's coding is not documented.</div></div>
          </div>
          <div className="grid3" style={{ paddingTop: 0 }}>
            <div className="block"><h2>Junction or between</h2><Rows data={rowsOf("road", 4)} total={filtered.length} onSelect={(k) => setAttr("road", k)} active={f.attrs?.road} compare={cityShare((c) => c.road)} /></div>
            <div className="block"><h2>Lighting</h2><Rows data={rowsOf("lighting")} total={filtered.length} onSelect={(k) => setAttr("lighting", k)} active={f.attrs?.lighting} /></div>
            <div className="block"><h2>Road surface</h2><Rows data={rowsOf("surface")} total={filtered.length} onSelect={(k) => setAttr("surface", k)} active={f.attrs?.surface} /></div>
          </div>
          <div className="block">
            <h2>Data quality for this selection</h2>
            <Rows data={[{ key: "p", label: "Exact location", value: pl.point }, { key: "j", label: "Junction point (CBS)", value: pl.junction }, { key: "s", label: "Street centre only (not drawn)", value: pl.street }, { key: "u", label: "City centre only (not drawn)", value: pl.unknown }]} total={filtered.length} />
          </div>
        </>}
      </div>
    </div>
  );
}

function Compare() {
  const { compare, toggleCompare, clearCompare, crashes, filtered, filters, meta, select } = useIntel();
  const candidates = junctionSummaries(applyFilters(crashes, { ...DEFAULT_FILTERS, severities: ["1", "2"] })).slice(0, 6);
  const L = meta.labels;
  const cols = compare.map((s) => { const r = recordsAt(filtered, s.kind, s.key); return { s, r, sev: bySeverity(r) }; });
  const kinds = new Set(compare.map((c) => c.kind));
  return (
    <div style={{ paddingTop: 20, display: "grid", gap: 18 }}>
      <div className="cap" style={{ color: "var(--text-3)" }}>Same period and filters for every location: {describeFilters(filters, L)}. Raw recorded counts, not adjusted for traffic: higher counts do not mean higher risk.</div>
      {compare.length === 0 ? (
        <div style={{ display: "grid", gap: 12 }}>
          <StateMessage kind="empty" title="No locations to compare yet">Add locations from the Safety Map's investigation panel, or start with one of these concentrations.</StateMessage>
          <div className="chips">{candidates.map((j) => <button key={j.key} className="chip" onClick={() => toggleCompare({ kind: "junction", key: j.key, lat: j.lat, lon: j.lon })}>+ Junction {j.key} ({j.serious} serious)</button>)}</div>
        </div>
      ) : (<>
        {kinds.size > 1 && <StateMessage kind="notice" title="Not directly comparable">This comparison mixes junction points and single crash records.</StateMessage>}
        {cols.some((c) => c.r.length < 5) && <StateMessage kind="notice" title="Small numbers">At least one location has fewer than 5 recorded crashes in this selection; differences may be chance.</StateMessage>}
        <div style={{ overflowX: "auto" }}>
          <table className="cmp">
            <thead><tr><th>Indicator</th>{cols.map(({ s }) => <th key={s.key}>{placeTitle(s)}<div><button className="btn ghost" onClick={() => select(s, true)}>Open</button><button className="btn ghost" onClick={() => toggleCompare(s)}>Remove</button></div></th>)}</tr></thead>
            <tbody>
              <tr><td>Recorded crashes</td>{cols.map(({ s, r }) => <td key={s.key} className="num">{fmt(r.length)}</td>)}</tr>
              <tr><td>Fatal · severe · light</td>{cols.map(({ s, sev }) => <td key={s.key} className="num">{sev["1"]} · {sev["2"]} · {sev["3"]}</td>)}</tr>
              <tr><td>Fatal or severe share</td>{cols.map(({ s, r, sev }) => <td key={s.key} className="num">{share(sev["1"] + sev["2"], r.length)}%</td>)}</tr>
              <tr><td>Pedestrian hit</td>{cols.map(({ s, r }) => <td key={s.key} className="num">{r.filter((c) => c.type === "1").length} ({share(r.filter((c) => c.type === "1").length, r.length)}%)</td>)}</tr>
              <tr><td>Most common type</td>{cols.map(({ s, r }) => { const t = countBy(r, (c) => c.type)[0]; return <td key={s.key}>{t ? `${L.type[t[0]]} (${t[1]})` : "—"}</td>; })}</tr>
              <tr><td>Night</td>{cols.map(({ s, r }) => <td key={s.key} className="num">{share(r.filter((c) => c.daynight === "5").length, r.length)}%</td>)}</tr>
              <tr><td>Per year</td>{cols.map(({ s, r }) => <td key={s.key} style={{ minWidth: 200 }}><YearBars rows={byYearSeverity(r, filters.years.slice().sort())} years={filters.years.slice().sort()} /></td>)}</tr>
              <tr><td>Location accuracy</td>{cols.map(({ s }) => <td key={s.key}>{s.kind === "junction" ? "CBS junction point" : "Exact coordinate"}</td>)}</tr>
            </tbody>
          </table>
        </div>
        {compare.length < 4 && <div style={{ display: "grid", gap: 6 }}><span className="label">Add another location</span>
          <div className="chips">{candidates.filter((j) => !compare.some((c) => c.key === j.key)).map((j) => <button key={j.key} className="chip" onClick={() => toggleCompare({ kind: "junction", key: j.key, lat: j.lat, lon: j.lon })}>+ Junction {j.key} ({j.serious} serious)</button>)}</div>
          <span className="cap" style={{ color: "var(--text-3)" }}>Or select any location on the Safety Map and choose “Add to comparison”.</span></div>}
        <button className="btn ghost" style={{ justifySelf: "start" }} onClick={clearCompare}>Clear comparison</button>
      </>)}
    </div>
  );
}
export type { Sel };
