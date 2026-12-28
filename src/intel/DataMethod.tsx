// Data & Methodology (PRD module 8): plain language first, technical detail on demand.
import { placement } from "../data/aggregate";
import { fmt } from "../ds/components";
import { useIntel } from "./state";

export default function DataMethod() {
  const { crashes, meta } = useIntel();
  const pl = placement(crashes);
  return (
    <div className="screen">
      <div className="screen-head"><div><h1>Data &amp; methodology</h1><p>What GeoPulse shows, how it is calculated, and what it cannot tell you.</p></div></div>
      <div className="doc">
        <section><h2>Where the data comes from</h2>
          <p>Every crash is a police-reported road crash in which someone was injured, published by Israel's Central Bureau of Statistics (CBS) as an open public-use file. GeoPulse uses Tel Aviv-Yafo, 2020–2024: <b>{fmt(crashes.length)}</b> crashes.</p>
          <details><summary>Dataset details</summary>
            <table className="dt"><tbody>
              <tr><td>Dataset</td><td>{meta.source.name}</td></tr><tr><td>Publisher</td><td>{meta.source.publisher}</td></tr>
              <tr><td>Access</td><td><a href={meta.source.dataset} target="_blank" rel="noreferrer">{meta.source.dataset}</a> (data.gov.il API)</td></tr>
              <tr><td>Fetched</td><td>{meta.source.fetched}; app data built {meta.built}; version {meta.dataVersion}</td></tr>
              <tr><td>Coverage</td><td>Years {meta.years.join(", ")}; city code 5000</td></tr>
            </tbody></table>
          </details></section>

        <section><h2>Checked against official figures</h2>
          <table className="dt"><thead><tr><th>Year</th><th>Status</th></tr></thead><tbody>
            {Object.entries(meta.reconciliation).map(([y, r]) => <tr key={y}><td className="num">{y}</td><td>{r.status}</td></tr>)}
          </tbody></table>
          <p>National totals from the files are compared with CBS publications. 2024 matches exactly (8,315 crashes; 405 fatal). The rest are still to be compared.</p></section>

        <section><h2>How locations are shown</h2>
          <p><b>{fmt(pl.point)}</b> crashes have an exact coordinate and appear as dots. <b>{fmt(pl.junction)}</b> are recorded at a junction: CBS places them on the junction point, so each junction appears once as a ring. <b>{fmt(pl.street)}</b> were placed only at a street's centre and <b>{fmt(pl.unknown)}</b> only at the city centre; these are counted but never drawn, because drawing them would invent a position.</p>
          <details><summary>Technical detail</summary>
            <p>Coordinates are converted from the Israeli Transverse Mercator grid (EPSG:2039) to WGS84 (EPSG:4326) with PROJ (pyproj), including the datum shift. A simplified formula tested earlier was about 78 m off and is not used. Location quality uses the CBS code: 1 exact, 2 settlement centre, 3 road centre. Street codes identify whole streets, not segments, so GeoPulse does not yet analyse road segments. Street names on screen come from the OpenStreetMap basemap and are for orientation only.</p>
          </details></section>

        <section><h2>How the map groups crashes</h2>
          <p>At low zoom, nearby markers are grouped into circles so the map stays readable. This is <b>visual grouping only</b>; it is not a hotspot analysis. The optional density layer shows where mapped crashes are dense; it is also visual, not a statistical test.</p></section>

        <section><h2>Calculations</h2>
          <p>All figures are counts of recorded crashes and simple shares. Rankings are ordered by recorded fatal and severe crashes, then all crashes; they are labelled exploratory and are not risk scores. Route proximity in GeoPulse Navigate counts exactly located crashes within 50 m of the route line, measured with a local flat-earth approximation accurate to well under 1% at city scale.</p>
          <details><summary>What is not calculated, and why</summary>
            <p>No crash rates (no traffic volumes exist for Tel Aviv streets). No Safety Performance Functions, Empirical Bayes or LOSS ratings (they need volumes and calibration). No priority categories (method and thresholds not yet approved). No predictions or machine learning. Hour of day is not used: the time field's coding is not documented.</p>
          </details></section>

        <section><h2>Missing and changing data</h2>
          <p>{meta.notes.lightInjuryDecline} For trends, use fatal and severe crashes. A place with no recorded crashes is not necessarily safe: the source covers injury crashes only, and low numbers can be chance.</p></section>

        <section><h2>How to interpret</h2>
          <p>Use GeoPulse to decide where to look more closely. Patterns are descriptive: they show what was recorded, not why it happened. Qualified engineers make decisions after site assessment.</p></section>

        <section><h2>Future capabilities (not built)</h2>
          <p>With traffic volumes and expert calibration: crash rates, Safety Performance Functions and Empirical Bayes estimates. With validated methods: road-segment analysis, statistical hotspot tests, and documented priority categories. None of these is implemented.</p></section>

        <section><h2>Basemap and licences</h2>
          <p>Map tiles: OpenFreeMap (OpenStreetMap data © OpenStreetMap contributors, ODbL; OpenMapTiles schema). Crash data: CBS public-use file via data.gov.il. Citizen observations in this prototype stay in your browser and are kept separate from official data.</p></section>
      </div>
    </div>
  );
}
