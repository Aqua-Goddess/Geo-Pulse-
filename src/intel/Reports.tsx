// Reports (PRD module 7): structured, sourced, printable. Print uses the browser (Save as PDF); records export as CSV.
import { useState } from "react";
import { byYearSeverity, bySeverity, countBy, placement, recordsAt, share } from "../data/aggregate";
import { MiniMap } from "../ds/charts";
import { fmt, StateMessage } from "../ds/components";
import { KEYS, useLocal, type Investigation } from "../store/local";
import { placeTitle } from "./LocationDrawer";
import { MyMapsExport } from "../ds/MyMapsExport";
import { describeFilters, useIntel, type Sel } from "./state";

export default function Reports() {
  const [myMaps, setMyMaps] = useState(false);
  const { selection, filtered, filters, meta, crashes } = useIntel();
  const [invs] = useLocal<Investigation[]>(KEYS.investigations, []);
  const [scope, setScope] = useState<string>(selection ? "selection" : invs[0] ? invs[0].id : "city");
  const inv = invs.find((i) => i.id === scope);
  const sel: Sel | null = scope === "selection" ? selection : inv ? { kind: inv.kind, key: inv.key, lat: inv.lat, lon: inv.lon, names: inv.evidence.at(-1)?.nearbyNames } : null;
  const recs = sel ? recordsAt(filtered, sel.kind, sel.key) : filtered;
  const L = meta.labels;
  const sev = bySeverity(recs), pl = placement(recs), years = filters.years.slice().sort();
  const title = sel ? placeTitle(sel) : "Tel Aviv-Yafo, whole city";
  const csv = () => {
    const rows = [["cbs_id", "year", "month", "severity", "crash_type", "road_type", "day_night", "lighting", "weather", "surface", "location_quality", "junction_code", "lat", "lon"]]
      .concat(recs.map((r) => [r.id, String(r.year), String(r.month), L.severity[r.severity], L.type[r.type], L.road[r.road] ?? r.road, L.daynight[r.daynight] ?? r.daynight, L.lighting[r.lighting] ?? r.lighting, L.weather[r.weather] ?? r.weather, L.surface[r.surface] ?? r.surface, L.quality[r.quality], r.junction ?? "", r.lat === null ? "" : String(r.lat), r.lon === null ? "" : String(r.lon)]));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" })); a.download = `geopulse-report-records-${sel ? sel.key : "city"}.csv`; a.click();
  };
  return (
    <div className="screen">
      <div className="screen-head noprint">
        <div><h1>Reports</h1><p>Choose what the report covers. Current filters apply: {describeFilters(filters, L)}.</p></div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button className="btn" aria-expanded={myMaps} onClick={() => setMyMaps(!myMaps)}>Export to Google My Maps</button>
          <select className="select" style={{ width: 280 }} value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Report scope">
            {selection && <option value="selection">Current selection · {placeTitle(selection)}</option>}
            {invs.map((i) => <option key={i.id} value={i.id}>Investigation · {i.title}</option>)}
            <option value="city">Whole city</option>
          </select>
          <button className="btn" onClick={() => print()}>Print / save as PDF</button>
          <button className="btn ghost" onClick={csv} disabled={!recs.length}>Records CSV</button>
        </div>
      </div>
      {myMaps && <div className="noprint"><MyMapsExport /></div>}
      <article className="report" aria-label="Report preview">
        <header><div className="label">GeoPulse · location evidence report</div><h1>{title}</h1>
          <p>{sel?.names?.length ? `Near ${sel.names.join(" · ")} (OpenStreetMap names). ` : ""}Generated {new Date().toLocaleString("en-GB")} · data {meta.dataVersion} · {describeFilters(filters, L)}</p></header>
        {!recs.length ? <StateMessage kind="empty">No recorded injury crashes match this scope and filters.</StateMessage> : <>
          <section><h2>Historical findings</h2>
            <p><b>{fmt(recs.length)}</b> police-reported injury crashes were recorded: {sev["1"]} fatal, {fmt(sev["2"])} severe and {fmt(sev["3"])} light. {share(recs.filter((r) => r.type === "1").length, recs.length)}% involved a pedestrian being hit. {share(recs.filter((r) => r.daynight === "5").length, recs.length)}% happened at night.</p>
            <table className="dt"><thead><tr><th>Year</th><th>Fatal</th><th>Severe</th><th>Light</th><th>Total</th></tr></thead><tbody>
              {byYearSeverity(recs, years).map((y) => <tr key={y.year}><td className="num">{y.year}</td><td className="num">{y.c["1"]}</td><td className="num">{y.c["2"]}</td><td className="num">{y.c["3"]}</td><td className="num">{y.c["1"] + y.c["2"] + y.c["3"]}</td></tr>)}
            </tbody></table>
            <h3>Most common crash types</h3>
            <table className="dt"><tbody>{countBy(recs, (r) => r.type).slice(0, 5).map(([k, v]) => <tr key={k}><td>{L.type[k]}</td><td className="num">{v} ({share(v, recs.length)}%)</td></tr>)}</tbody></table>
          </section>
          <section className="report-map"><h2>Map</h2>
            <MiniMap crashes={sel ? crashes : recs} center={sel ? [sel.lon, sel.lat] : undefined} radiusM={sel ? 300 : undefined} mark={sel ? [{ lat: sel.lat, lon: sel.lon }] : undefined} width={420} height={sel ? 300 : 420} label="Report map of recorded crashes" />
            <p className="cap">{sel ? "All recorded crashes within 300 m (all filters cleared), selected location ringed." : `${fmt(pl.mapped)} exactly located crashes; ${fmt(pl.street + pl.unknown)} approximate, not drawn.`}</p></section>
          {inv && <section><h2>Investigator annotations</h2><p>Status: <b>{inv.status}</b>{inv.labels.length ? ` · Labels: ${inv.labels.join(", ")}` : ""}</p><p style={{ whiteSpace: "pre-wrap" }}>{inv.notes || "No notes."}</p><p className="cap">Analyst text, not data.</p></section>}
        </>}
        <section><h2>Data sources and methodology</h2>
          <p>{meta.source.name}, {meta.source.publisher}, via data.gov.il ({meta.source.dataset}), fetched {meta.source.fetched}. Tel Aviv-Yafo city code 5000. Coordinates converted from the Israeli grid (EPSG:2039) to WGS84 with PROJ. Counts are recorded crashes; no statistical model, weighting or prediction is applied.</p></section>
        <section><h2>Limitations</h2><ul>
          <li>Injury crashes only; crashes without injury are not in the source.</li>
          <li>No traffic volumes: counts show where crashes were recorded, not risk.</li>
          <li>{meta.notes.lightInjuryDecline}</li>
          <li>{meta.notes.junctionPoints} {meta.notes.streets}</li>
          <li>Reconciliation with CBS publications: 2024 reconciled; 2023 partly; 2020–2022 not yet.</li>
        </ul></section>
        <footer>Historical injury-crash evidence. Not a prediction. Decisions require qualified engineering assessment. GeoPulse is an independent prototype.</footer>
      </article>
    </div>
  );
}
