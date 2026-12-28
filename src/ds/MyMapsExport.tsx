// Export to Google My Maps: static files built by pipeline/export_mymaps.py from the verified records.
import { useEffect, useState } from "react";
import { fmt, StateMessage } from "./components";

type Manifest = { built: string; exact: number; approximate: number; total: number; files: { base: string; title: string; rows: number; severity: string }[] };
const DIR = "exports/mymaps/";

export function MyMapsExport() {
  const [m, setM] = useState<Manifest | null | "error">(null);
  useEffect(() => { fetch(DIR + "manifest.json").then((r) => (r.ok ? r.json() : Promise.reject())).then(setM, () => setM("error")); }, []);
  if (m === null) return <StateMessage kind="loading" />;
  if (m === "error") return <StateMessage kind="error">Export files are missing. Run pipeline/export_mymaps.py.</StateMessage>;
  return (
    <section className="block mymaps" aria-labelledby="mymaps-h">
      <h2 id="mymaps-h">Export to Google My Maps</h2>
      <p>{fmt(m.exact)} crashes with an exact CBS location, split into files under My Maps' 2,000-row import limit. Each point carries year, severity, crash type and location accuracy (exact point or junction point). The {fmt(m.approximate)} crashes with only an approximate location have no coordinates and are listed in a separate table, never placed on a map.</p>
      <table className="dt">
        <thead><tr><th>Layer</th><th className="num">Points</th><th>Download</th></tr></thead>
        <tbody>
          {m.files.map((f) => (
            <tr key={f.base}><td>{f.title.replace("GeoPulse · Tel Aviv-Yafo · ", "")}</td><td className="num">{fmt(f.rows)}</td>
              <td><a href={DIR + f.base + ".kml"} download>KML</a> · <a href={DIR + f.base + ".csv"} download>CSV</a></td></tr>
          ))}
          <tr><td>Approximate locations (table only, do not import)</td><td className="num">{fmt(m.approximate)}</td><td><a href={DIR + "geopulse-tel-aviv-approximate-locations-not-mapped.csv"} download>CSV</a></td></tr>
        </tbody>
      </table>
      <details className="why" open>
        <summary>How to import</summary>
        <ol>
          <li>Open <a href="https://www.google.com/maps/d/" target="_blank" rel="noreferrer">google.com/maps/d</a> and choose <b>Create a new map</b>.</li>
          <li>In the first layer, choose <b>Import</b> and upload one KML file. Add a layer (<b>Add layer</b>) for each further file.</li>
          <li>KML keeps the GeoPulse severity colours. If you use CSV instead, pick <b>Latitude</b> and <b>Longitude</b> as position and <b>Name</b> as title, then set <b>Style › Group places by › Severity</b>.</li>
          <li>Click a point to see its year, severity, type and location accuracy.</li>
        </ol>
        <p className="muted">Recorded injury crashes, 2020–2024, CBS public-use file. Past records, not a prediction or a safety rating. Built {m.built}.</p>
      </details>
    </section>
  );
}
