// Connected reporting and the public incident layer (Supabase). Community reports are separate from CBS records.
import { useEffect, useState } from "react";
import type { Map as MLMap } from "maplibre-gl";
import { Icon } from "../ds/icons";
import { StateMessage } from "../ds/components";
import { nearbyStreetNames } from "../map/mapCore";
import { visibleCentre } from "./GoogleView";
import { CATEGORIES, CATEGORY_NAME, INCIDENT_NAME, VERIFICATION_HELP, VERIFICATION_NAME, citizenSession, friendlyError, supabase, type Category, type PublicIncident, type ReportEvent, type ReportRow } from "../services/backend";

export const POLL_MS = 20_000;
export function ago(iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString("en-GB");
}
export const statusClass = (i: Pick<PublicIncident, "verification" | "incident">) =>
  i.verification === "verified" ? (i.incident === "active" ? "verified" : i.incident === "cleared" ? "resolved" : "verified") : i.verification === "plausible" ? "pending" : "rejected";
export function StatusPill({ i }: { i: Pick<PublicIncident, "verification" | "incident"> }) {
  return <span className={`pill ${statusClass(i)}`}>{VERIFICATION_NAME[i.verification]}{i.verification === "verified" ? ` · ${INCIDENT_NAME[i.incident]}` : ""}</span>;
}

/** Sanitised public incidents, polled (anonymous visitors cannot subscribe to private rows). */
export function useIncidents(includeTest: boolean) {
  const [s, setS] = useState<{ state: "off" | "loading" | "ready" | "error"; list: PublicIncident[]; at?: number }>({ state: supabase ? "loading" : "off", list: [] });
  useEffect(() => {
    if (!supabase) return;
    let gone = false;
    const load = async () => {
      const { data, error } = await supabase!.rpc("public_incidents", { p_include_test: includeTest });
      if (gone) return;
      setS((p) => (error ? { ...p, state: p.list.length ? "ready" : "error" } : { state: "ready", list: data as PublicIncident[], at: Date.now() }));
    };
    load(); const t = setInterval(load, POLL_MS);
    const refresh = () => load(); addEventListener("geopulse-report", refresh);
    return () => { gone = true; clearInterval(t); removeEventListener("geopulse-report", refresh); };
  }, [includeTest]);
  return s;
}

export function IncidentSheet({ i, onClose }: { i: PublicIncident; onClose: () => void }) {
  return (
    <div className="sheet-body">
      <div className="sheet-head"><div><span className="label live-tag">Reported to GeoPulse{i.is_test ? " · TEST" : ""}</span><h2>{CATEGORY_NAME[i.category]}</h2><div className="muted">Reported {ago(i.submitted_at)} · updated {ago(i.updated_at)}</div></div>
        <button className="iconbtn" aria-label="Close" onClick={onClose}><Icon.close size={20} /></button></div>
      <StatusPill i={i} />
      <p>{VERIFICATION_HELP[i.verification]}</p>
      {i.is_test && <StateMessage kind="notice" title="Test report">Created for a demonstration. It is not a real road incident.</StateMessage>}
      <p className="muted">A report from a member of the public, not an official crash record, and not counted in the 2020–2024 CBS figures. Location rounded to about 10 m. The map shows only reports received by GeoPulse, not all incidents.</p>
    </div>
  );
}

type Draft = { cat: Category | null; lat: number; lon: number; nearby: string; source: "map_pin" | "gps"; acc: number | null } | null;
export function ConnectedReportFlow({ map, testMode }: { map: MLMap | null; testMode: boolean }) {
  const [step, setStep] = useState(0);
  const [stationary, setStationary] = useState(false);
  const [cat, setCat] = useState<Category | null>(null);
  const [loc, setLoc] = useState<Draft>(null);
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [done, setDone] = useState<ReportRow | null>(null);
  const reset = () => { setDone(null); setStep(0); setCat(null); setLoc(null); setDesc(""); setErr(""); };
  const fromMap = () => { const c = visibleCentre(map); if (!c) return; setLoc({ cat, lat: +c.lat.toFixed(6), lon: +c.lng.toFixed(6), nearby: c.google || !map ? "" : nearbyStreetNames(map, c).slice(0, 2).join(" & "), source: "map_pin", acc: null }); setStep(3); };
  const fromGps = () => navigator.geolocation?.getCurrentPosition(
    (p) => { setLoc({ cat, lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6), nearby: "", source: "gps", acc: Math.round(p.coords.accuracy) }); setErr(""); setStep(3); },
    () => setErr("Location permission was not given. Place the cross on the map instead."), { enableHighAccuracy: true, timeout: 10000 });
  const submit = async () => {
    if (!supabase || !cat || !loc) return;
    setBusy(true); setErr("");
    try {
      await citizenSession();
      const { data, error } = await supabase.from("reports").insert({ category: cat, lat: loc.lat, lon: loc.lon, location_source: loc.source, location_accuracy_m: loc.acc, description: desc.trim() || null, is_test: testMode }).select().single();
      if (error) throw error;
      setDone(data as ReportRow); dispatchEvent(new Event("geopulse-report"));
    } catch (e) { setErr(friendlyError(e as Error)); } finally { setBusy(false); }
  };
  if (done) return (
    <div className="sheet-body">
      <h2>Report received</h2>
      <p>Reference <b>{done.id.slice(0, 8)}</b> · <span className="pill pending">Plausible · not yet verified</span>{done.is_test && <> · <b>TEST</b></>}</p>
      <p className="muted">Sent to the shared GeoPulse review queue at {new Date(done.submitted_at).toLocaleTimeString("en-GB")} (server time). If nobody reviews it within 24 hours it will show as expired, which does not mean it was false. You can follow its status in My reports.</p>
      <div style={{ display: "flex", gap: 8 }}><a className="btn wide" href="#/navigate/saved">Follow my reports</a><button className="btn wide" onClick={reset}>Report another</button></div>
    </div>
  );
  return (
    <div className="sheet-body">
      <ol className="steps" aria-label="Steps">{["Safety", "Type", "Location", "Details", "Review"].map((s, i) => <li key={s} aria-current={step === i ? "step" : undefined} className={i < step ? "done" : ""}>{s}</li>)}</ol>
      {testMode && <StateMessage kind="notice" title="Test mode">Reports you send now are marked TEST and are hidden from the public map.</StateMessage>}
      {step === 0 && <>
        <StateMessage kind="notice" title="Not an emergency service">If someone is hurt or in danger, call Police 100 or Magen David Adom 101. GeoPulse reports are reviewed later, not monitored in real time.</StateMessage>
        <label className="check" style={{ gridTemplateColumns: "16px 1fr" }}><input type="checkbox" checked={stationary} onChange={(e) => setStationary(e.target.checked)} /><span>I am stopped somewhere safe, not driving or riding</span></label>
        <button className="btn wide" disabled={!stationary} onClick={() => setStep(1)}>Continue</button>
      </>}
      {step === 1 && <>
        <p>What did you see?</p>
        <div className="hazards">{CATEGORIES.map(([k, n]) => <button key={k} className="chip" aria-pressed={cat === k} onClick={() => setCat(k)}>{n}</button>)}</div>
        {cat === "collision" && <p className="muted">Please don't describe injuries or the people involved.</p>}
        <div style={{ display: "flex", gap: 8 }}><button className="btn ghost" onClick={() => setStep(0)}>Back</button><button className="btn wide" disabled={!cat} onClick={() => setStep(2)}>Continue</button></div>
      </>}
      {step === 2 && <>
        <p>Move the map so the cross sits on the spot, or use your current location.</p>
        <div className="crosshair" aria-hidden />
        <button className="btn wide" onClick={fromMap}><Icon.pin size={16} /> Use the point under the cross</button>
        <button className="btn ghost wide" onClick={fromGps}><Icon.locate size={16} /> Use my current location (asks permission)</button>
        {err && <p className="muted" role="alert">{err}</p>}
        <button className="btn ghost" onClick={() => setStep(1)}>Back</button>
      </>}
      {step === 3 && <>
        <label style={{ display: "grid", gap: 6 }}><span>Add a short description (optional)</span>
          <textarea className="select" maxLength={280} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Fallen tree blocking the cycle lane" /></label>
        <span className="muted">{280 - desc.length} characters left. No names, phone numbers, vehicle plates, injuries or photos of people.</span>
        <div style={{ display: "flex", gap: 8 }}><button className="btn ghost" onClick={() => setStep(2)}>Back</button><button className="btn wide" onClick={() => setStep(4)}>Review</button></div>
      </>}
      {step === 4 && cat && loc && <>
        <table className="dt"><tbody>
          <tr><td>Type</td><td>{CATEGORY_NAME[cat]}{testMode ? " · TEST" : ""}</td></tr>
          <tr><td>Location</td><td>{loc.nearby || (loc.source === "gps" ? `Your location (±${loc.acc} m)` : "Point chosen on map")} · {loc.lat.toFixed(5)}, {loc.lon.toFixed(5)}</td></tr>
          <tr><td>Description</td><td>{desc.trim() || "None"}</td></tr>
          <tr><td>About you</td><td>No name, email or phone. An anonymous ID lets you follow this report on this device.</td></tr>
          <tr><td>Shown publicly</td><td>Type, approximate location (±10 m) and status. Your description is seen only by reviewers.</td></tr>
        </tbody></table>
        {err && <StateMessage kind="error" title="Not sent">{err}</StateMessage>}
        <div style={{ display: "flex", gap: 8 }}><button className="btn ghost" onClick={() => setStep(3)}>Back</button><button className="btn wide" disabled={busy} onClick={submit}>{busy ? "Sending…" : "Submit report"}</button></div>
      </>}
    </div>
  );
}

/** The citizen's own reports with live status (Realtime, limited by RLS to their rows). */
export function MyReports() {
  const [rows, setRows] = useState<ReportRow[] | null>(null);
  const [events, setEvents] = useState<ReportEvent[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!supabase) return;
    let gone = false;
    const load = async () => {
      const { data: s } = await supabase!.auth.getSession();
      if (!s.session) { setRows([]); return; }
      const [r, e] = await Promise.all([
        supabase!.from("report_state").select("*").eq("reporter_id", s.session.user.id).order("submitted_at", { ascending: false }),
        supabase!.from("report_events").select("*").order("id"),
      ]);
      if (gone) return;
      if (r.error) setErr(friendlyError(r.error)); else { setRows(r.data as ReportRow[]); setEvents((e.data ?? []) as ReportEvent[]); }
    };
    load();
    const ch = supabase.channel("my-reports").on("postgres_changes", { event: "INSERT", schema: "public", table: "report_events" }, load).subscribe();
    const t = setInterval(load, 60_000); // expiry is time-based and produces no row change until the scheduled job runs
    return () => { gone = true; supabase!.removeChannel(ch); clearInterval(t); };
  }, []);
  if (!supabase) return null;
  if (err) return <StateMessage kind="error" title="Could not load your reports">{err}</StateMessage>;
  if (!rows) return <StateMessage kind="loading" />;
  return (
    <>
      <div className="label" style={{ marginTop: 10 }}>My reports ({rows.length})</div>
      {!rows.length ? <p className="muted">Reports you send from this device appear here with their review status.</p> :
        <div className="list">{rows.map((r) => {
          const last = events.filter((e) => e.report_id === r.id && e.kind !== "redaction" && e.kind !== "review_request").at(-1); // internal review requests are not shown to citizens
          return (
            <div key={r.id} className="list-row my-report" style={{ cursor: "default" }} data-report={r.id}>
              <span className="t">{CATEGORY_NAME[r.category]}{r.is_test ? " · TEST" : ""}</span><StatusPill i={r} />
              <span className="m">Sent {ago(r.submitted_at)}{last ? ` · ${last.actor_role === "system" ? "Automatic" : "Reviewer"}: ${last.reason}` : ""}</span>
            </div>);
        })}</div>}
      <p className="muted">Live from the shared GeoPulse service. Your original report is never changed; reviews are added as separate, dated entries.</p>
    </>
  );
}
