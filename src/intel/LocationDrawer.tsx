// Location Investigation (PRD module 3): opens contextually from the map, Overview, Analysis and Investigations.
import { useMemo, useState } from "react";
import { byYearSeverity, bySeverity, countBy, recordsAt, share, applyFilters, DEFAULT_FILTERS } from "../data/aggregate";
import { HBars, PanelHead, SeverityStats, StateMessage, YearBars, fmt, Label, Chip } from "../ds/components";
import { INV_LABELS, INV_STATUSES, KEYS, nowIso, uid, useLocal, type Investigation, type InvStatus } from "../store/local";
import { describeFilters, useIntel, type Sel } from "./state";

export const placeTitle = (s: Sel) => (s.kind === "junction" ? `Junction ${s.key}` : `Crash record ${s.key}`);
export const placeSub = (s: Sel) => (s.names?.length ? `Near ${s.names.join(" · ")} (OpenStreetMap names)` : "Street names not available at this zoom; CBS records carry codes, not names");

export default function LocationDrawer() {
  const { crashes, filtered, filters, meta, selection: s, select, compare, toggleCompare, go } = useIntel();
  const [invs, setInvs] = useLocal<Investigation[]>(KEYS.investigations, []);
  const [saving, setSaving] = useState(false);
  const recs = useMemo(() => (s ? recordsAt(filtered, s.kind, s.key) : []), [filtered, s]);
  const allYears = useMemo(() => (s ? recordsAt(crashes, s.kind, s.key) : []), [crashes, s]);
  if (!s) return null;
  const L = meta.labels;
  const sev = bySeverity(recs);
  const saved = invs.find((i) => i.kind === s.kind && i.key === s.key);
  const inCompare = compare.some((c) => c.kind === s.kind && c.key === s.key);
  const city = applyFilters(crashes, { ...filters, years: filters.years });
  const ped = recs.filter((r) => r.type === "1").length;
  const types = countBy(recs, (r) => L.type[r.type] ?? `Code ${r.type}`).slice(0, 5);
  const cityTypes = new Map(countBy(city, (r) => L.type[r.type] ?? r.type));
  const cond = (k: "lighting" | "weather" | "surface" | "speed" | "road") => countBy(recs, (r) => L[k][r[k]] ?? `Code ${r[k]}`).slice(0, 3);

  return (
    <section className="panel info" aria-label="Location investigation">
      <PanelHead title="Location investigation" onClose={() => select(null)} />
      <div className="panel-body">
        <div>
          <h3>{placeTitle(s)}</h3>
          <div className="sub">{placeSub(s)}</div>
          <div className="sub">{describeFilters(filters, L)}</div>
        </div>

        {recs.length === 0 ? (
          <StateMessage kind="empty">No recorded injury crashes at this location match the current filters. {allYears.length} recorded here across 2020–2024 with all filters cleared.</StateMessage>
        ) : (<>
          <SeverityStats counts={sev} />
          {s.kind === "junction" && <div>
            <Label>Recorded per year</Label>
            <div style={{ marginTop: 8 }}><YearBars rows={byYearSeverity(recs, filters.years.slice().sort())} years={filters.years.slice().sort()} /></div>
          </div>}

          <div>
            <Label>How sure is this?</Label>
            <div style={{ marginTop: 6, display: "grid", gap: 4, color: "var(--text-2)", fontSize: "var(--fs-12)" }}>
              <span><b style={{ color: "var(--text-1)" }}>{fmt(recs.length)}</b> recorded crash{recs.length > 1 ? "es" : ""} in the selected period ({fmt(allYears.length)} across 2020–2024).</span>
              <span>{s.kind === "junction" ? "Location: CBS junction point. Crashes are placed on the junction, not their exact position." : "Location: exact coordinate recorded by CBS."}</span>
              {recs.length < 5 && <span>Small number of records: patterns below are descriptive only.</span>}
              <span>Not known from this data: traffic and pedestrian volumes, crashes without injury, causes.</span>
            </div>
          </div>

          <div>
            <Label>Recorded patterns · descriptive, not causes</Label>
            <div style={{ marginTop: 6, fontSize: "var(--fs-12)", color: "var(--text-2)" }}>Pedestrian hit: <b style={{ color: "var(--text-1)" }}>{ped}</b> of {recs.length} ({share(ped, recs.length)}%) · city {share(city.filter((r) => r.type === "1").length, city.length)}%</div>
            <div style={{ marginTop: 8 }}><HBars items={types} total={recs.length} /></div>
            <div style={{ fontSize: "var(--fs-11)", color: "var(--text-3)", marginTop: 4 }}>
              {types[0] && `Most common here: ${types[0][0]} (${share(types[0][1], recs.length)}%; ${share(cityTypes.get(types[0][0]) ?? 0, city.length)}% citywide). No statistical test applied.`}
            </div>
          </div>

          <div>
            <Label>Recorded conditions</Label>
            <table className="dt" style={{ marginTop: 6 }}><tbody>
              {(["road", "lighting", "weather", "surface", "speed"] as const).map((k) => (
                <tr key={k}><td style={{ width: 92, color: "var(--text-3)" }}>{{ road: "Road type", lighting: "Lighting", weather: "Weather", surface: "Surface", speed: "Speed limit" }[k]}</td>
                  <td>{cond(k).map(([n, v]) => `${n} (${v})`).join(" · ")}</td></tr>
              ))}
            </tbody></table>
          </div>

          <div>
            <Label>Underlying records ({fmt(recs.length)})</Label>
            <div className="records" style={{ marginTop: 6 }}>
              <table className="dt"><thead><tr><th>Month</th><th>Severity</th><th>Type</th><th>CBS ID</th></tr></thead><tbody>
                {recs.slice().sort((a, b) => b.year - a.year || b.month - a.month).map((r) => (
                  <tr key={r.id}><td className="num">{String(r.month).padStart(2, "0")}/{r.year}</td><td>{L.severity[r.severity]}</td><td>{L.type[r.type]}</td><td className="id">{r.id}</td></tr>
                ))}
              </tbody></table>
            </div>
          </div>
        </>)}

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {saved ? <button className="btn" onClick={() => go("investigations", saved.id)}>Saved · {saved.status} →</button>
            : <button className="btn" onClick={() => setSaving(true)} disabled={saving}>Save investigation</button>}
          <button className="btn ghost" aria-pressed={inCompare} onClick={() => toggleCompare(s)} disabled={!inCompare && compare.length >= 4}>{inCompare ? "✓ In comparison" : compare.length >= 4 ? "Comparison full (4)" : "Add to comparison"}</button>
          <button className="btn ghost" onClick={() => go("reports")}>Report</button>
        </div>
        {saving && !saved && <SaveForm onCancel={() => setSaving(false)} onSave={(title, labels, notes, status) => {
          const inv: Investigation = { id: uid(), kind: s.kind, key: s.key, title, lat: s.lat, lon: s.lon, status, labels, notes, owner: "",
            evidence: [{ savedAt: nowIso(), dataVersion: meta.dataVersion, filters, counts: sev, total: recs.length, recordIds: recs.map((r) => r.id), nearbyNames: s.names ?? [] }],
            history: [{ at: nowIso(), text: `Created with status “${status}” from ${describeFilters(filters, L)}` }], created: nowIso(), updated: nowIso() };
          setInvs((p) => [inv, ...p]); setSaving(false);
        }} defaultTitle={placeTitle(s)} />}
        {JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS) && <div style={{ fontSize: "var(--fs-11)", color: "var(--text-3)" }}>Saved evidence records the active filters.</div>}
      </div>
    </section>
  );
}

function SaveForm({ onSave, onCancel, defaultTitle }: { onSave: (t: string, l: string[], n: string, s: InvStatus) => void; onCancel: () => void; defaultTitle: string }) {
  const [title, setTitle] = useState(defaultTitle); const [labels, setLabels] = useState<string[]>([]); const [notes, setNotes] = useState(""); const [status, setStatus] = useState<InvStatus>("New");
  return (
    <form className="state notice" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); onSave(title.trim() || defaultTitle, labels, notes, status); }}>
      <b>Save investigation</b>
      <label style={{ display: "grid", gap: 4 }}><span className="label">Title</span><input className="select" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <div style={{ display: "grid", gap: 4 }}><span className="label">Labels</span><div className="chips">{INV_LABELS.map((l) => <Chip key={l} on={labels.includes(l)} onClick={() => setLabels((p) => (p.includes(l) ? p.filter((x) => x !== l) : [...p, l]))}>{l}</Chip>)}</div></div>
      <label style={{ display: "grid", gap: 4 }}><span className="label">Observation notes</span><textarea className="select" style={{ height: 70, paddingTop: 6 }} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Your observation (stored as analyst text, not data)" /></label>
      <label style={{ display: "grid", gap: 4 }}><span className="label">Status</span><select className="select" value={status} onChange={(e) => setStatus(e.target.value as InvStatus)}>{INV_STATUSES.map((x) => <option key={x}>{x}</option>)}</select></label>
      <div style={{ display: "flex", gap: 6 }}><button className="btn" type="submit">Save on this device</button><button className="btn ghost" type="button" onClick={onCancel}>Cancel</button></div>
      <span>Stored in this browser only, not on a shared server.</span>
    </form>
  );
}
