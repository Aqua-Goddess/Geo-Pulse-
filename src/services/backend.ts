// Shared backend (Supabase). Only the URL and the publishable key are in the browser; access is governed by
// Row Level Security in supabase/migrations. Without these settings the app keeps working on historical data only.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
export const supabase: SupabaseClient | null = URL_ && KEY ? createClient(URL_, KEY, { auth: { persistSession: true, storageKey: "geopulse-auth" } }) : null;
// Staff sign-in uses its own session store, so a citizen's anonymous session on the same device is never replaced.
export const staff: SupabaseClient | null = URL_ && KEY ? createClient(URL_, KEY, { auth: { persistSession: true, storageKey: "geopulse-staff-auth" } }) : null;
export const backendReady = !!supabase;

export const CATEGORIES = [
  ["collision", "Road collision"], ["obstruction", "Road obstruction"], ["signals", "Damaged traffic signals"], ["pothole", "Pothole"],
  ["crossing", "Pedestrian crossing hazard"], ["cycling", "Cycling infrastructure hazard"], ["visibility", "Poor visibility"], ["other", "Other road hazard"],
] as const;
export type Category = (typeof CATEGORIES)[number][0];
export const CATEGORY_NAME = Object.fromEntries(CATEGORIES) as Record<Category, string>;

export type Verification = "plausible" | "verified" | "nullified" | "expired_unverified";
export type IncidentStatus = "active" | "cleared" | "unknown";
export const VERIFICATION_NAME: Record<Verification, string> = { plausible: "Plausible · not yet verified", verified: "Verified", nullified: "Nullified", expired_unverified: "Expired · never verified" };
export const VERIFICATION_HELP: Record<Verification, string> = {
  plausible: "Received and passed basic checks. Nobody has confirmed it yet.",
  verified: "An authorised reviewer checked the evidence and accepted it.",
  nullified: "A reviewer found it incorrect or unsupported. A reason was recorded.",
  expired_unverified: "Not reviewed within 24 hours. This does not mean it was false.",
};
export const INCIDENT_NAME: Record<IncidentStatus, string> = { active: "Active", cleared: "Cleared", unknown: "Status unknown" };

export interface PublicIncident { id: string; category: Category; lat: number; lon: number; verification: Verification; incident: IncidentStatus; submitted_at: string; expires_at: string; updated_at: string; is_test: boolean; }
export interface ReportRow extends PublicIncident { description: string | null; location_source: "map_pin" | "gps"; location_accuracy_m: number | null; reporter_id: string; last_event_at: string | null; }
export interface ReportEvent { id: number; report_id: string; kind: "verification" | "incident" | "redaction"; prev_status: string | null; new_status: string; actor_id: string | null; actor_role: string; reason: string; created_at: string; }
export interface Annotation { id: number; report_id: string; author_id: string; note: string; created_at: string; }

/** Anonymous Supabase session for citizens: no email, name or phone is collected. */
export async function citizenSession() {
  if (!supabase) throw new Error("Shared reporting is not connected.");
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session;
  const r = await supabase.auth.signInAnonymously();
  if (r.error) throw new Error(`Could not start an anonymous session: ${r.error.message}`);
  return r.data.session!;
}

export function friendlyError(e: { message?: string; code?: string } | null): string {
  const m = e?.message ?? "Something went wrong";
  if (/fetch|network/i.test(m)) return "The shared service could not be reached. Check the connection and try again.";
  return m;
}
