// Filters with progressive disclosure: period, severity and road user first; advanced conditions on request.
import { useState } from "react";
import { bySeverity, applyFilters, DEFAULT_FILTERS, type AttrKey, type Sev } from "../data/aggregate";
import { Check, Chip, Label, SEV_COLOR, Segmented, fmt } from "../ds/components";
import { useIntel } from "./state";

const YEARS = [2020, 2021, 2022, 2023, 2024];
const ADV: [AttrKey, string][] = [["road", "Road type"], ["lighting", "Lighting"], ["weather", "Weather"], ["surface", "Road surface"], ["dow", "Day of week"]];

export default function FilterPanel() {
  const { crashes, meta, filters: f, setFilters } = useIntel();
  const [adv, setAdv] = useState(Object.keys(f.attrs ?? {}).length > 0 || (f.type !== "all" && f.type !== "1"));
  // severity counts reflect every other active filter, so the numbers beside each box are what you would get
  const sevCounts = bySeverity(applyFilters(crashes, { ...f, severities: ["1", "2", "3"] }));
  const toggleYear = (y: number) => setFilters((p) => ({ ...p, years: p.years.includes(y) ? (p.years.length > 1 ? p.years.filter((x) => x !== y) : p.years) : [...p.years, y].sort() }));
  const toggleSev = (s: Sev, on: boolean) => setFilters((p) => ({ ...p, severities: on ? [...new Set([...p.severities, s])] : p.severities.length > 1 ? p.severities.filter((x) => x !== s) : p.severities }));
  const setAttr = (k: AttrKey, v: string) => setFilters((p) => ({ ...p, attrs: { ...p.attrs, [k]: v } }));
  const changed = JSON.stringify(f) !== JSON.stringify(DEFAULT_FILTERS);
  const L = meta.labels;
  return (
    <>
      <div className="group">
        <Label>Period</Label>
        <div className="chips" role="group" aria-label="Years">
          {YEARS.map((y) => <Chip key={y} on={f.years.includes(y)} onClick={() => toggleYear(y)}>{y}</Chip>)}
        </div>
      </div>
      <div className="group">
        <Label>Severity</Label>
        <div>
          {(["1", "2", "3"] as Sev[]).map((s) => (
            <Check key={s} checked={f.severities.includes(s)} onChange={(v) => toggleSev(s, v)} swatch={SEV_COLOR[s]} count={sevCounts[s]}>{L.severity[s]}</Check>
          ))}
        </div>
        {f.severities.includes("3") && f.years.length > 1 && <details className="why"><summary>Light-injury records fell sharply after 2021</summary><p>{meta.notes.lightInjuryDecline} Compare years using fatal and severe crashes.</p></details>}
      </div>
      <div className="group">
        <Label>Road user</Label>
        <Segmented label="Road user" value={f.type === "1" ? "1" : f.type === "all" ? "all" : "other"} onChange={(v) => setFilters((p) => ({ ...p, type: v === "other" ? p.type : v }))}
          options={[["all", "All crashes"], ["1", "Pedestrian hit"]]} />
        <span style={{ fontSize: "var(--fs-11)", color: "var(--text-3)" }}>The crash-level file records pedestrian hits; other road users are not identified in it.</span>
      </div>
      <div className="group">
        <Label>Time of day</Label>
        <Segmented label="Day or night" value={f.daynight} onChange={(v) => setFilters((p) => ({ ...p, daynight: v }))} options={[["all", "All"], ["1", "Day"], ["5", "Night"]]} />
      </div>
      <div className="group">
        <button type="button" className="btn ghost" aria-expanded={adv} onClick={() => setAdv(!adv)} style={{ justifySelf: "start", paddingLeft: 0 }}>{adv ? "− Fewer filters" : "+ More filters"}</button>
        {adv && (
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "grid", gap: 4 }}><Label>Crash type</Label>
              <select className="select" value={f.type} onChange={(e) => setFilters((p) => ({ ...p, type: e.target.value }))}>
                <option value="all">All crash types</option>
                {Object.entries(L.type).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {ADV.map(([k, name]) => (
              <label key={k} style={{ display: "grid", gap: 4 }}><Label>{name}</Label>
                <select className="select" value={f.attrs?.[k] ?? "all"} onChange={(e) => setAttr(k, e.target.value)}>
                  <option value="all">Any</option>
                  {Object.entries(L[k] ?? {}).map(([c, v]) => <option key={c} value={c}>{v}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
      </div>
      {changed && <div className="group"><button className="btn" onClick={() => setFilters(DEFAULT_FILTERS)}>Reset all filters</button>
        <span style={{ fontSize: "var(--fs-11)", color: "var(--text-3)" }}>{fmt(applyFilters(crashes, f).length)} of {fmt(crashes.length)} crashes match.</span></div>}
    </>
  );
}
