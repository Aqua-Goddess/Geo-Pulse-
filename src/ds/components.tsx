// GeoPulse design-system components. Styling lives in styles/app.css; tokens in styles/tokens.css.
import type { ReactNode } from "react";
import { Icon } from "./icons";

export const SEV_COLOR: Record<string, string> = { "1": "var(--sev-fatal)", "2": "var(--sev-severe)", "3": "var(--sev-light)" };
export const SEV_NAME: Record<string, string> = { "1": "Fatal", "2": "Severe", "3": "Light" };
export const fmt = (n: number) => n.toLocaleString("en-GB");

export function Label({ children, id }: { children: ReactNode; id?: string }) { return <div className="label" id={id}>{children}</div>; }

export function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return <button type="button" className="chip" aria-pressed={on} aria-label={label} onClick={onClick}>{children}</button>;
}

export function Check({ checked, onChange, children, count, swatch }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; count?: number; swatch?: string }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="swatch" style={{ background: swatch ?? "transparent" }} aria-hidden />
      <span>{children}</span>
      {count !== undefined && <span className="count num">{fmt(count)}</span>}
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, t]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{t}</button>)}
    </div>
  );
}

export function IconButton({ label, onClick, pressed, children }: { label: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return <button type="button" className="iconbtn" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}>{children}</button>;
}

export function PanelHead({ title, onClose, extra }: { title: ReactNode; onClose?: () => void; extra?: ReactNode }) {
  return (
    <div className="panel-head">
      <h2>{title}</h2>
      <div style={{ display: "flex", gap: 4 }}>{extra}{onClose && <IconButton label="Close" onClick={onClose}><Icon.close size={16} /></IconButton>}</div>
    </div>
  );
}

/** Three-column severity stat row. */
export function SeverityStats({ counts }: { counts: Record<string, number> }) {
  return (
    <div className="stat-row">
      {["1", "2", "3"].map((s) => (
        <div className="stat" key={s}>
          <div className="v">{fmt(counts[s] ?? 0)}</div>
          <div className="k"><span className="swatch" style={{ background: SEV_COLOR[s] }} />{SEV_NAME[s]}</div>
        </div>
      ))}
    </div>
  );
}

/** Stacked severity bars per year. Values shown as numbers too, so colour is never the only channel. */
export function YearBars({ rows, years }: { rows: { year: number; c: Record<string, number> }[]; years: number[] }) {
  const max = Math.max(1, ...rows.map((r) => r.c["1"] + r.c["2"] + r.c["3"]));
  return (
    <div className="bars" role="table" aria-label="Crashes per year by severity">
      {years.map((y) => {
        const r = rows.find((x) => x.year === y) ?? { year: y, c: { "1": 0, "2": 0, "3": 0 } };
        const t = r.c["1"] + r.c["2"] + r.c["3"];
        return (
          <div className="bar-row" role="row" key={y} title={`${y}: ${r.c["1"]} fatal, ${r.c["2"]} severe, ${r.c["3"]} light`}>
            <span role="cell" className="num">{y}</span>
            <span role="cell" className="bar-track">
              {["1", "2", "3"].map((s) => r.c[s] > 0 && <span key={s} className="bar-seg" style={{ width: `${(r.c[s] / max) * 100}%`, background: SEV_COLOR[s] }} />)}
            </span>
            <span role="cell" className="num" style={{ textAlign: "right" }}>{fmt(t)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function HBars({ items, total }: { items: [string, number][]; total: number }) {
  return (
    <div className="hbars">
      {items.map(([k, v]) => (
        <div key={k} className="row">
          <span>{k}</span><span className="num" style={{ textAlign: "right" }}>{fmt(v)}</span>
          <span className="track"><span className="fill" style={{ display: "block", width: `${(v / Math.max(1, total)) * 100}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

type StateKind = "loading" | "empty" | "error" | "insufficient" | "missing" | "notice";
const STATE_TITLE: Record<StateKind, string> = { loading: "Loading", empty: "0 recorded", error: "Something went wrong", insufficient: "Too few records to summarise", missing: "No data", notice: "Note" };
/** One component for every non-ideal state. "0 recorded", "Too few records" and "No data" are deliberately different. */
export function StateMessage({ kind, title, children }: { kind: StateKind; title?: string; children?: ReactNode }) {
  if (kind === "loading") return <div aria-busy="true" style={{ display: "grid", gap: 8 }}><div className="skeleton" style={{ height: 18 }} /><div className="skeleton" style={{ height: 60 }} /><span className="sr">Loading</span></div>;
  return <div className={`state ${kind === "error" ? "error" : kind === "notice" ? "notice" : ""}`} role={kind === "error" ? "alert" : "status"}><b>{title ?? STATE_TITLE[kind]}</b>{children && <span>{children}</span>}</div>;
}
