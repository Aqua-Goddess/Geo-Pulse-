// Browser-only persistence for the prototype (PRD AR-9, FR-INV-4). Nothing leaves this device.
// Both experiences share the same origin, so citizen reports made in Navigate appear in the Intelligence review queue.
import { useCallback, useEffect, useState } from "react";

const NS = "geopulse:v1:";
const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(NS + k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };

export function useLocal<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => read(key, initial));
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === NS + key) setV(read(key, initial)); };
    const onLocal = (e: Event) => { if ((e as CustomEvent).detail === key) setV(read(key, initial)); };
    addEventListener("storage", on); addEventListener("geopulse-store", onLocal);
    return () => { removeEventListener("storage", on); removeEventListener("geopulse-store", onLocal); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = useCallback((next: T | ((p: T) => T)) => {
    setV((prev) => {
      const val = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      try { localStorage.setItem(NS + key, JSON.stringify(val)); } catch { /* storage full or blocked: state still updates in memory */ }
      queueMicrotask(() => dispatchEvent(new CustomEvent("geopulse-store", { detail: key })));
      return val;
    });
  }, [key]);
  return [v, set] as const;
}

export const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
export const nowIso = () => new Date().toISOString();

// ---------- shared record types ----------
export type InvStatus = "New" | "Reviewing" | "For site visit" | "Referred to engineer" | "Closed – no action" | "Closed – action planned";
export const INV_STATUSES: InvStatus[] = ["New", "Reviewing", "For site visit", "Referred to engineer", "Closed – no action", "Closed – action planned"];
export const INV_LABELS = ["Pedestrian concern", "Junction layout", "Lighting", "Speed environment", "Data quality query", "Follow up with police"];
export interface Investigation {
  id: string; kind: "junction" | "crash"; key: string; title: string; lat: number; lon: number;
  status: InvStatus; labels: string[]; notes: string; owner: string;
  evidence: { savedAt: string; dataVersion: string; filters: unknown; counts: Record<string, number>; total: number; recordIds: string[]; nearbyNames: string[] }[];
  history: { at: string; text: string }[]; created: string; updated: string;
}

export type HazardCategory = "Pothole" | "Damaged traffic signal" | "Poor road visibility" | "Obstructed pedestrian crossing" | "Damaged road infrastructure" | "Other road hazard";
export const HAZARDS: HazardCategory[] = ["Pothole", "Damaged traffic signal", "Poor road visibility", "Obstructed pedestrian crossing", "Damaged road infrastructure", "Other road hazard"];
export type ReportStatus = "Pending review" | "Verified" | "Rejected" | "Resolved";
export const REPORT_STATUSES: ReportStatus[] = ["Pending review", "Verified", "Rejected", "Resolved"];
/** A citizen observation. No name, contact or device location is stored: only the point the citizen chose on the map. */
export interface CommunityReport {
  id: string; lat: number; lon: number; category: HazardCategory; description: string; nearby: string;
  submitted: string; status: ReportStatus; officerNotes: string; history: { at: string; text: string }[];
}
export interface SavedPlace { id: string; name: string; lat: number; lon: number; kind: "junction" | "place"; key?: string; saved: string; }

export const KEYS = { investigations: "investigations", reports: "community-reports", saved: "navigate-saved", compare: "intel-compare" } as const;
