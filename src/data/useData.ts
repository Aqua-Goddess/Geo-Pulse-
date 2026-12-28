import { useEffect, useState } from "react";
import { decode, type Crash } from "./aggregate";

export interface Meta {
  dataVersion: string; built: string; city: string; years: number[];
  source: { name: string; publisher: string; dataset: string; fetched: string };
  totals: { crashes: number; bySeverity: Record<string, number>; byQuality: Record<string, number> };
  reconciliation: Record<string, { status: string }>;
  labels: Record<string, Record<string, string>>;
  notes: Record<string, string>;
}

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; crashes: Crash[]; meta: Meta };

/** Loads the versioned static files produced by pipeline/build_data.py. Nothing is shown until both files load. */
export function useData(): State {
  const [s, set] = useState<State>({ status: "loading" });
  useEffect(() => {
    const base = `${import.meta.env.BASE_URL}data/v1/`;
    Promise.all([fetch(base + "records.json"), fetch(base + "meta.json")])
      .then(async ([r, m]) => {
        if (!r.ok || !m.ok) throw new Error(`Data files could not be loaded (${r.status}/${m.status}).`);
        const [raw, meta] = await Promise.all([r.json(), m.json()]);
        const crashes = decode(raw);
        if (crashes.length !== meta.totals.crashes) throw new Error("Record count does not match the data manifest.");
        set({ status: "ready", crashes, meta });
      })
      .catch((e) => set({ status: "error", message: e.message }));
  }, []);
  return s;
}
