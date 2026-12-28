// Overview (PRD module 1): every figure here is computed from the loaded CBS records at render time.
import { useState } from "react";
import { applyFilters, byYearSeverity, DEFAULT_FILTERS, junctionSummaries, placement, share, bySeverity } from "../data/aggregate";
import { Columns, MiniMap, sevSeg } from "../ds/charts";
import { fmt, SEV_COLOR, SEV_NAME, StateMessage } from "../ds/components";
import { useIntel } from "./state";

const YEARS = [2020, 2021, 2022, 2023, 2024];

export default function Overview() {
  const { crashes, meta, select, setFilters, go } = useIntel();
  const [withLight, setWithLight] = useState(false);
  const all = crashes;
  const sev = bySeverity(all);
  const serious = sev["1"] + sev["2"];
  const ped = all.filter((c) => c.type === "1").length;
  const pl = placement(all);
  const trendRows = byYearSeverity(withLight ? all : all.filter((c) => c.severity !== "3"), YEARS);
  const top = junctionSummaries(applyFilters(all, { ...DEFAULT_FILTERS, severities: ["1", "2"] })).slice(0, 8);
  const totals = new Map(junctionSummaries(all).map((j) => [j.key, j.total]));
  const pedYears = YEARS.map((y) => { const r = all.filter((c) => c.year === y && c.severity !== "3"); return { y, n: r.filter((c) => c.type === "1").length, t: r.length }; });

  return (
    <div className="screen">
      <div className="screen-head">
        <div><h1>Tel Aviv‑Yafo at a glance</h1><p>Police-reported injury crashes, 2020–2024 · {meta.source.publisher} · data {meta.dataVersion}</p></div>
        <button className="btn" onClick={() => go("map")}>Open Safety Map →</button>
      </div>

      <div className="kpis">
        <div className="kpi"><div className="v">{fmt(all.length)}</div><div className="k">injury crashes recorded</div><div className="s">2020–2024, city code 5000</div></div>
        <div className="kpi"><div className="v">{fmt(serious)}</div><div className="k">fatal or severe ({share(serious, all.length)}%)</div><div className="s">{sev["1"]} fatal · {fmt(sev["2"])} severe</div></div>
        <div className="kpi"><div className="v">{share(ped, all.length)}%</div><div className="k">involved a pedestrian being hit</div><div className="s">{fmt(ped)} crashes</div></div>
        <div className="kpi"><div className="v">{share(pl.mapped, all.length)}%</div><div className="k">have an exact map location</div><div className="s">{fmt(pl.street + pl.unknown)} approximate, counted not drawn</div></div>
      </div>

      <div className="grid2">
        <div className="block">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <h2>Crashes per year · {withLight ? "all severities" : "fatal and severe"}</h2>
            <button className="btn ghost" onClick={() => setWithLight(!withLight)} aria-pressed={withLight}>{withLight ? "Show fatal and severe only" : "Include light injuries"}</button>
          </div>
          <Columns ariaLabel="Crashes per year" height={150} data={trendRows.map((r) => ({ key: String(r.year), label: String(r.year), value: r.c["1"] + r.c["2"] + r.c["3"], seg: sevSeg(r.c) }))}
            onSelect={(y) => { setFilters({ ...DEFAULT_FILTERS, years: [+y], severities: withLight ? ["1", "2", "3"] : ["1", "2"] }); go("map"); }} />
          <div className="cap">{withLight ? meta.notes.lightInjuryDecline : "Fatal and severe crashes are the steadier series; light-injury records fell sharply after 2021 for reasons not known."} Click a year to see it on the map.</div>
          <div style={{ display: "flex", gap: 16, fontSize: "var(--fs-11)", color: "var(--text-3)" }}>
            {(withLight ? ["1", "2", "3"] : ["1", "2"]).map((s) => <span key={s}><span className="swatch" style={{ background: SEV_COLOR[s], marginRight: 6 }} />{SEV_NAME[s]}</span>)}
          </div>
        </div>
        <div className="block">
          <h2>Where crashes were recorded</h2>
          <MiniMap crashes={all} width={360} height={330} label={`Dot map of ${fmt(pl.mapped)} exactly located injury crashes in Tel Aviv-Yafo`} />
          <div className="cap">{fmt(pl.mapped)} exactly located crashes (larger, brighter dots = more severe). No base map; streets show through the crashes.</div>
        </div>
      </div>

      <div className="grid3">
        <div className="block">
          <h2>Notable concentrations</h2>
          <div className="cap">Junctions with the most recorded fatal and severe crashes, 2020–2024. Exploratory ranking by count: not a risk score, not adjusted for traffic.</div>
          <div className="list">
            {top.map((j, i) => (
              <button key={j.key} className="list-row" onClick={() => { setFilters(DEFAULT_FILTERS); select({ kind: "junction", key: j.key, lat: j.lat, lon: j.lon }, true); }}>
                <span className="t">{i + 1}. Junction {j.key}</span><span className="num">{j.serious} serious</span>
                <span className="m">{j.counts["1"]} fatal · {j.counts["2"]} severe of {fmt(totals.get(j.key) ?? j.total)} recorded</span><span className="m">Investigate →</span>
              </button>
            ))}
          </div>
        </div>
        <div className="block">
          <h2>Pedestrians in serious crashes</h2>
          <Columns ariaLabel="Pedestrian-hit crashes among fatal and severe crashes, per year" height={110}
            data={pedYears.map((p) => ({ key: String(p.y), label: String(p.y), value: p.n, seg: [[SEV_COLOR["2"], p.n]] }))} />
          <div className="cap">Pedestrian-hit crashes among fatal and severe crashes per year ({pedYears.map((p) => `${p.y}: ${share(p.n, p.t)}%`).join(" · ")}).</div>
          <button className="btn ghost" style={{ justifySelf: "start" }} onClick={() => { setFilters({ ...DEFAULT_FILTERS, type: "1", severities: ["1", "2"] }); go("map"); }}>Map pedestrian-hit fatal and severe crashes →</button>
        </div>
        <div className="block">
          <h2>Coverage and limitations</h2>
          <table className="dt"><tbody>
            {YEARS.map((y) => <tr key={y}><td className="num">{y}</td><td>{fmt(all.filter((c) => c.year === y).length)} crashes</td><td style={{ color: "var(--text-3)" }}>{meta.reconciliation[String(y)]?.status}</td></tr>)}
          </tbody></table>
          <div className="cap">Reconciliation: national yearly totals compared with CBS publications.</div>
          <StateMessage kind="notice" title="Read with care">Injury crashes only · no traffic volumes, so counts are not risk · {fmt(pl.street + pl.unknown)} approximate locations · junction crashes sit on the junction point.</StateMessage>
          <button className="btn ghost" style={{ justifySelf: "start" }} onClick={() => go("data")}>Data & methodology →</button>
        </div>
      </div>
    </div>
  );
}
