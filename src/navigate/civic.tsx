// GeoPulse Civic: the public accountability view of community reports. Same reports and backend as Navigate's
// reporting; verification and resolution are separate; nearby CBS crashes are context only, never a cause.
import { useEffect, useMemo, useState } from "react";
import type { Crash } from "../data/aggregate";
import { fmt, StateMessage } from "../ds/components";
import {
  CATEGORY_NAME, RESOLUTION_CLASS, RESOLUTION_NAME, VERIFICATION_HELP, VERIFICATION_NAME,
  citizenSession, friendlyError, supabase, type CivicIssue, type Resolution, type TimelineEvent, type Verification,
} from "../services/backend";
import { ago } from "./live";

export const CIVIC_RADIUS_M = 50;
const CIVIC_POLL_MS = 10_000;
const VCLASS: Record<Verification, string> = { plausible: "pending", verified: "verified", nullified: "rejected", expired_unverified: "rejected", conflicting: "disputed" };

/** Exactly located CBS crashes within `m` metres of a point (equirectangular distance; accurate at city scale). */
export function crashesNear(crashes: Crash[], lat: number, lon: number, m = CIVIC_RADIUS_M) {
  const k = Math.cos((lat * Math.PI) / 180);
  return crashes.filter((c) => c.lat !== null && c.lon !== null && Math.hypot((c.lat - lat) * 111_320, (c.lon! - lon) * 111_320 * k) <= m);
}

export function useCivic(includeTest: boolean) {
  const [s, setS] = useState<{ state: "off" | "loading" | "ready" | "error"; list: CivicIssue[]; err?: string }>({ state: supabase ? "loading" : "off", list: [] });
  useEffect(() => {
    if (!supabase) return;
    let gone = false;
    const load = async () => {
      const { data, error } = await supabase!.rpc("civic_issues", { p_include_test: includeTest });
      if (gone) return;
      setS((p) => (error ? { ...p, state: p.list.length ? "ready" : "error", err: friendlyError(error) } : { state: "ready", list: data as CivicIssue[] }));
    };
    load(); const t = setInterval(load, CIVIC_POLL_MS);
    const refresh = () => load(); addEventListener("geopulse-report", refresh); addEventListener("geopulse-civic", refresh);
    return () => { gone = true; clearInterval(t); removeEventListener("geopulse-report", refresh); removeEventListener("geopulse-civic", refresh); };
  }, [includeTest]);
  return s;
}

export const VerificationPill = ({ v }: { v: Verification }) => <span className={`pill ${VCLASS[v]}`}>{VERIFICATION_NAME[v]}</span>;
export const ResolutionPill = ({ r }: { r: Resolution }) => <span className={`pill ${RESOLUTION_CLASS[r]}`}>{RESOLUTION_NAME[r]}</span>;

export function CivicList({ state, crashes, testMode, onOpen }: { state: ReturnType<typeof useCivic>; crashes: Crash[]; testMode: boolean; onOpen: (i: CivicIssue) => void }) {
  const [show, setShow] = useState<"open" | "resolved">("open");
  if (state.state === "off") return <div className="sheet-body"><StateMessage kind="missing" title="Civic needs the shared service">This build has no backend connected.</StateMessage></div>;
  if (state.state === "loading") return <div className="sheet-body"><StateMessage kind="loading" /></div>;
  if (state.state === "error") return <div className="sheet-body"><StateMessage kind="error" title="Could not load community issues">{state.err}</StateMessage></div>;
  const open = state.list.filter((i) => i.resolution !== "resolved"), done = state.list.filter((i) => i.resolution === "resolved");
  const rows = show === "open" ? open : done;
  return (
    <div className="sheet-body civic">
      <p className="muted">Road issues reported by GeoPulse users, with who has checked them and what has been done. Each status change is a dated entry; the original report never changes.</p>
      {testMode && <StateMessage kind="notice" title="Demonstration mode">TEST issues are included. They are demonstration data, not real road issues.</StateMessage>}
      <div className="seg" role="group" aria-label="Which issues">
        <button aria-pressed={show === "open"} onClick={() => setShow("open")}>Open ({open.length})</button>
        <button aria-pressed={show === "resolved"} onClick={() => setShow("resolved")}>Resolved, last 14 days ({done.length})</button>
      </div>
      {!rows.length ? <p className="muted">{show === "open" ? "No open issues right now." : "Nothing resolved in the last 14 days."} This shows only reports sent to GeoPulse, not every issue on the road.</p> :
        <div className="list">{rows.map((i) => {
          const near = crashesNear(crashes, i.lat, i.lon).length;
          return (
            <button key={i.id} className="list-row civic-row" data-issue={i.id} onClick={() => onOpen(i)}>
              <span className="t">{CATEGORY_NAME[i.category]}{i.is_test ? " · TEST" : ""}{i.mine ? " · yours" : ""}</span>
              <span className="pills"><VerificationPill v={i.verification} /><ResolutionPill r={i.resolution} /></span>
              <span className="m">Reported {ago(i.submitted_at)} · updated {ago(i.last_update)}{i.corroborations ? ` · ${i.corroborations} ${i.corroborations === 1 ? "person sees" : "people see"} this too` : ""}</span>
              <span className="m">{near} recorded injury crash{near === 1 ? "" : "es"} within {CIVIC_RADIUS_M} m, 2020–2024</span>
              <Steps i={i} />
              <span className="m civic-more">View timeline of actions →</span>
            </button>);
        })}</div>}
    </div>
  );
}

// Progress at a glance; the full dated timeline is in the issue detail.
const RANK: Record<Resolution, number> = { open: 0, acknowledged: 1, assigned: 1, in_progress: 2, resolved: 3, disputed: 2 };
function Steps({ i }: { i: CivicIssue }) {
  const r = RANK[i.resolution];
  const steps: [string, boolean][] = [["Reported", true], ["Verified", i.verification === "verified" || r > 0], ["Accepted", r >= 1], ["In progress", r >= 2], ["Resolved", r >= 3 && i.resolution === "resolved"]];
  return <ol className="civic-steps" aria-label="Progress">{steps.map(([n, done]) => <li key={n} className={done ? "done" : ""}>{n}</li>)}</ol>;
}

const STEP_LABEL = (e: TimelineEvent) =>
  e.kind === "submitted" ? "Reported by a GeoPulse user"
  : e.kind === "feedback" ? "Community member confirmed the fix"
  : e.kind === "verification" ? (e.new_status === "expired_unverified" ? "Not reviewed within 24 hours (still open, not judged false)" : `Verification: ${VERIFICATION_NAME[e.new_status as Verification] ?? e.new_status}`)
  : e.kind === "resolution" ? (e.actor_role === "citizen" ? "Community member disputed the resolution" : `Action: ${RESOLUTION_NAME[e.new_status as Resolution] ?? e.new_status}`)
  : `Incident status: ${e.new_status}`;
const WHO: Record<TimelineEvent["actor_role"], string> = { citizen: "Community member", reviewer: "Demonstration reviewer (simulated)", admin: "Demonstration administrator (simulated)", system: "Automatic" };
const RESULT = (e: TimelineEvent) =>
  e.kind === "submitted" ? <VerificationPill v="plausible" />
  : e.kind === "verification" && e.new_status ? <VerificationPill v={e.new_status as Verification} />
  : e.kind === "resolution" && e.new_status ? <ResolutionPill r={e.new_status as Resolution} />
  : e.kind === "feedback" ? <span className="pill resolved">Fix confirmed</span> : null;

export function CivicDetail({ issue, crashes, onBack }: { issue: CivicIssue; crashes: Crash[]; onBack: () => void }) {
  const [tl, setTl] = useState<TimelineEvent[] | null>(null);
  const [cur, setCur] = useState(issue);
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false); const [why, setWhy] = useState(""); const [disputing, setDisputing] = useState(false);
  useEffect(() => setCur(issue), [issue]);
  useEffect(() => {
    if (!supabase) return;
    let gone = false;
    const load = async () => {
      const [t, l] = await Promise.all([supabase!.rpc("civic_timeline", { p_report: issue.id }), supabase!.rpc("civic_issues", { p_include_test: issue.is_test })]);
      if (gone) return;
      if (!t.error) setTl(t.data as TimelineEvent[]);
      const me = (l.data as CivicIssue[] | null)?.find((x) => x.id === issue.id); if (me) setCur(me);
    };
    load();
    // Live: the reporter (and staff) receive new events at once through Realtime; everyone else every 10 s.
    const ch = supabase.channel(`civic-${issue.id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "report_events", filter: `report_id=eq.${issue.id}` }, load).subscribe();
    const t = setInterval(load, CIVIC_POLL_MS);
    return () => { gone = true; supabase!.removeChannel(ch); clearInterval(t); };
  }, [issue.id, issue.is_test]);
  const near = useMemo(() => crashesNear(crashes, cur.lat, cur.lon), [crashes, cur.lat, cur.lon]);
  const sev = { f: near.filter((c) => c.severity === "1").length, s: near.filter((c) => c.severity === "2").length, l: near.filter((c) => c.severity === "3").length };
  const act = async (fn: () => PromiseLike<{ error: { message?: string } | null }>, done: string) => {
    setBusy(true); setMsg("");
    try { await citizenSession(); const { error } = await fn(); setMsg(error ? friendlyError(error) : done); if (!error) { setDisputing(false); setWhy(""); dispatchEvent(new Event("geopulse-civic")); } }
    catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const eligible = !cur.mine && cur.resolution !== "resolved";
  const awaiting = [
    cur.corroborations === 0 && cur.resolution !== "resolved" ? "No other community member has confirmed this hazard yet." : "",
    cur.verification === "plausible" || cur.verification === "expired_unverified" ? "Awaiting review by a demonstration reviewer. The issue stays open while it waits." : "",
    cur.verification === "verified" && cur.resolution === "open" ? "Verified. Awaiting acknowledgement by a responsible department." : "",
  ].filter(Boolean);
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <div className="sheet-body civic">
      <button className="btn ghost back" onClick={onBack}>← All issues</button>
      <div className="sheet-head"><div><span className="label live-tag">Reported to GeoPulse{cur.is_test ? " · TEST" : ""}</span><h2>{CATEGORY_NAME[cur.category]}</h2>
        <div className="muted">Reference {cur.id.slice(0, 8)} · reported {ago(cur.submitted_at)} · updated {ago(cur.last_update)}</div></div></div>
      <dl className="status-grid">
        <div><dt>Verification</dt><dd><VerificationPill v={cur.verification} /></dd></div>
        <div><dt>Resolution</dt><dd><ResolutionPill r={cur.resolution} />{cur.confirmed && <span className="pill resolved">Fix confirmed</span>}</dd></div>
        {cur.department && <div className="wide"><dt>Responsible department</dt><dd>{cur.department} <span className="sim">Simulated</span></dd></div>}
      </dl>
      <p className="muted">{VERIFICATION_HELP[cur.verification]}</p>
      {cur.is_test && <StateMessage kind="notice" title="Demonstration issue">Created for a demonstration. It is not a real road issue and was not sent to any authority.</StateMessage>}

      <section className="card" aria-label="Community confirmations">
        <div className="card-row"><span className="big">{cur.corroborations}</span>
          <span>independent community confirmation{cur.corroborations === 1 ? "" : "s"}{cur.last_corroborated ? <><br /><span className="muted">latest {ago(cur.last_corroborated)}</span></> : null}</span></div>
        {eligible && cur.verification !== "nullified" && <button className="btn primary wide" disabled={busy || cur.corroborated_by_me} onClick={() => act(() => supabase!.from("corroborations").insert({ report_id: cur.id }), "Thanks. Your confirmation was added.")}>
          {cur.corroborated_by_me ? "You confirmed this hazard still exists" : "Confirm hazard still exists"}</button>}
        <p className="muted small">Confirmations help reviewers prioritise. They are not official verification, and each person can confirm once.</p>
        {cur.can_respond && cur.resolution === "resolved" && !cur.confirmed && (
          <div className="respond">
            <p><b>Is the problem fixed?</b> {cur.mine ? "As the reporter" : "As someone who confirmed this hazard"}, you can confirm the fix or dispute it if the problem persists.</p>
            {!disputing ? <div className="btnrow">
              <button className="btn" disabled={busy} onClick={() => act(() => supabase!.rpc("citizen_respond", { p_report: cur.id, p_confirm: true, p_reason: null }), "Thanks. Your confirmation was recorded.")}>Yes, it's fixed</button>
              <button className="btn ghost" disabled={busy} onClick={() => setDisputing(true)}>No, dispute it</button></div>
            : <><label className="field-label" htmlFor="why">What is still wrong? (shown to reviewers)</label>
              <textarea id="why" className="select" rows={2} maxLength={280} value={why} onChange={(e) => setWhy(e.target.value)} />
              <button className="btn" disabled={busy || why.trim().length < 3} onClick={() => act(() => supabase!.rpc("citizen_respond", { p_report: cur.id, p_confirm: false, p_reason: why }), "Your dispute was sent to the reviewers.")}>Send dispute</button></>}
          </div>)}
        {msg && <p className="muted" role="status">{msg}</p>}
      </section>

      <section aria-label="Accountability timeline">
        <h3 className="section-title">Accountability timeline</h3>
        {!tl ? <StateMessage kind="loading" /> : <ol className="timeline">{tl.map((e, n) => (
          <li key={n} data-step={e.kind + ":" + (e.new_status ?? "")}>
            <div className="tl-head"><span className="t">{STEP_LABEL(e)}</span>{RESULT(e)}</div>
            <span className="m">{when(e.at)} · {e.department ? `${e.department} (simulated)` : WHO[e.actor_role]}</span>
            {e.note && e.kind !== "submitted" && <span className="note"><span className="k">{e.kind === "resolution" && e.new_status === "resolved" ? "Evidence" : "Reason"}:</span> {e.note}</span>}</li>))}</ol>}
        {tl && awaiting.length > 0 && <StateMessage kind="empty" title="Waiting for the next step">{awaiting.join(" ")}</StateMessage>}
      </section>

      <section className="card" aria-label="Recorded crashes nearby">
        <h3 className="section-title">Recorded injury crashes nearby</h3>
        <div className="card-row"><span className="big">{fmt(near.length)}</span><span>police-recorded injury crash{near.length === 1 ? "" : "es"}<br /><span className="muted">within {CIVIC_RADIUS_M} m · 2020–2024</span></span></div>
        <div className="sev-row"><span><i className="dot f" />{sev.f} fatal</span><span><i className="dot s" />{sev.s} severe</span><span><i className="dot l" />{fmt(sev.l)} light</span></div>
        <p className="disclaimer">Historical crash records provide local context but do not establish that the reported hazard caused these crashes. No recorded crashes does not mean a location is safe.</p>
        <details className="about"><summary>About this data</summary>
          <p>Source: Central Bureau of Statistics public-use file of police-recorded injury road crashes, Tel Aviv-Yafo, 2020–2024, via data.gov.il. Only crashes with an exact location are counted; 777 approximately located crashes are left out.</p>
          <p>Distance is the straight-line distance from the reported point, rounded to about 10 m for display. It is not matched to individual roads, so crashes on a nearby parallel or crossing street can be included. Crashes without injury are not in the data.</p>
        </details>
      </section>
      <p className="muted small">Reports show only what GeoPulse users send. Reviewers and departments in this prototype are simulated institutional participants; nothing is sent to a real authority.</p>
    </div>
  );
}
