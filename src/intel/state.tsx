// Shared state for GeoPulse Intelligence: filters, selection and comparison follow the user across screens.
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { applyFilters, DEFAULT_FILTERS, type Crash, type Filters } from "../data/aggregate";
import type { Meta } from "../data/useData";
import { KEYS, useLocal } from "../store/local";

export type Screen = "overview" | "map" | "analysis" | "investigations" | "community" | "reports" | "data";
export interface Sel { kind: "junction" | "crash"; key: string; lat: number; lon: number; names?: string[] }

interface Ctx {
  crashes: Crash[]; meta: Meta; filters: Filters; setFilters: (f: Filters | ((p: Filters) => Filters)) => void; filtered: Crash[];
  selection: Sel | null; select: (s: Sel | null, openMap?: boolean) => void;
  compare: Sel[]; toggleCompare: (s: Sel) => void; clearCompare: () => void;
  go: (s: Screen, sub?: string) => void;
}
const C = createContext<Ctx | null>(null);
export const useIntel = () => { const c = useContext(C); if (!c) throw new Error("useIntel outside provider"); return c; };

export function IntelProvider({ crashes, meta, children }: { crashes: Crash[]; meta: Meta; children: ReactNode }) {
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selection, setSelection] = useState<Sel | null>(null);
  const [compare, setCompare] = useLocal<Sel[]>(KEYS.compare, []);
  const filtered = useMemo(() => applyFilters(crashes, filters), [crashes, filters]);
  const go = (s: Screen, sub?: string) => { location.hash = `/intel/${s}${sub ? "/" + sub : ""}`; };
  const value: Ctx = {
    crashes, meta, filters, setFilters, filtered, selection,
    select: (s, openMap) => { setSelection(s); if (s && openMap) go("map"); },
    compare,
    toggleCompare: (s) => setCompare((p) => (p.some((x) => x.key === s.key && x.kind === s.kind) ? p.filter((x) => !(x.key === s.key && x.kind === s.kind)) : p.length >= 4 ? p : [...p, s])),
    clearCompare: () => setCompare([]),
    go,
  };
  return <C.Provider value={value}>{children}</C.Provider>;
}

/** Plain-language summary of the active filters, used in headers, reports and saved evidence. */
export function describeFilters(f: Filters, labels: Meta["labels"]) {
  const y = f.years.length === 5 ? "2020–2024" : [...f.years].sort().join(", ");
  const s = f.severities.length === 3 ? "all severities" : f.severities.map((x) => labels.severity[x].toLowerCase()).join(" + ");
  const parts = [y, s];
  if (f.type !== "all") parts.push(labels.type[f.type]);
  if (f.daynight !== "all") parts.push(labels.daynight[f.daynight].toLowerCase());
  for (const [k, v] of Object.entries(f.attrs ?? {})) if (v && v !== "all") parts.push(k === "month" ? `month ${v}` : `${k}: ${(labels[k] ?? {})[v] ?? v}`);
  return parts.join(" · ");
}
