// Live monitoring of community reports (Supabase). Staff sign in; permissions are enforced by the database (RLS +
// review_report()), not by hiding buttons. Original submissions are read-only; every decision is a separate dated event.
import { useEffect, useMemo, useState } from "react";
import { distanceToLine } from "../data/aggregate";
import { MiniMap } from "../ds/charts";
import { fmt, StateMessage } from "../ds/components";
import { CATEGORIES, CATEGORY_NAME, DEPARTMENTS, INCIDENT_NAME, RESOLUTION_NAME, type Resolution, VERIFICATION_HELP, VERIFICATION_NAME, friendlyError, staff as sb, type Annotation, type ReportEvent, type ReportRow, type Verification } from "../services/backend";
import { ago, StatusPill } from "../navigate/live";
import { useIntel } from "./state";
import { ResolutionPill } from "../navigate/civic";

type Role = "officer" | "reviewer" | "admin";
const TABS: (Verification | "disputed" | "all")[] = ["plausible", "verified", "conflicting", "nullified", "expired_unverified", "disputed", "all"];
export const LEVEL_NAME = (n: number) => (n >= 3 ? "Triple verification" : n === 2 ? "Double verification" : n === 1 ? "Single verification" : "Awaiting review");
const left = (iso: string) => { const m = Math.round((new Date(iso).getTime() - Date.now()) / 60000); return m <= 0 ? "past 24 h" : m < 60 ? `${m} min left` : `${Math.floor(m / 60)} h ${m % 60} min left`; };

export default function Monitor() {
  const [session, setSession] = useState<{ email: string; role: Role | null } | null | undefined>(undefined);
  useEffect(() => {
    const read = async () => {
      const { data } = await sb!.auth.getSession();
      if (!data.session || data.session.user.is_anonymous) return setSession(null);
      const { data: r } = await sb!.from("user_roles").select("role").eq("user_id", data.session.user.id).maybeSingle();
      setSession({ email: data.session.user.email ?? "", role: (r?.role as Role) ?? null });
    };
    read(); const { data } = sb!.auth.onAuthStateChange(() => { read(); }); return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <div className="screen"><StateMessage kind="loading" /></div>;
  if (!session) return <SignIn />;
  if (!session.role) return <div className="screen"><StateMessage kind="error" title="No GeoPulse role on this account">Signed in as {session.email}, but this account has no officer or reviewer role. A technical administrator assigns roles. <button className="btn ghost" onClick={() => sb!.auth.signOut()}>Sign out</button></StateMessage></div>;
  return <Queue role={session.role} email={session.email} />;
}

export function SignIn() {
  const [email, setEmail] = useState(""); const [pw, setPw] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <div className="screen">
      <div className="screen-head"><div><h1>Community observations</h1><p>Live reports from GeoPulse Navigate. Staff sign-in required.</p></div></div>
      <form className="block signin" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(""); const { error } = await sb!.auth.signInWithPassword({ email, password: pw }); setBusy(false); if (error) setErr(error.message === "Invalid login credentials" ? "Email or password is not correct." : friendlyError(error)); }}>
        <label>Email<input className="select" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Password<input className="select" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
        {err && <p role="alert" className="muted">{err}</p>}
        <button className="btn" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="muted">Demonstration accounts only. No real government officials are connected to this prototype.</p>
      </form>
    </div>
  );
}

function Queue({ role, email }: { role: Role; email: string }) {
  const { crashes } = useIntel();
  const [rows, setRows] = useState<ReportRow[] | null>(null); const [events, setEvents] = useState<ReportEvent[]>([]); const [notes, setNotes] = useState<Annotation[]>([]);
  const [err, setErr] = useState(""); const [live, setLive] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]>("plausible"); const [cat, setCat] = useState(""); const [q, setQ] = useState(""); const [showTest, setShowTest] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const load = async () => {
    const [r, e, n] = await Promise.all([sb!.from("report_state").select("*").order("submitted_at", { ascending: false }).limit(500), sb!.from("report_events").select("*").order("id"), sb!.from("annotations").select("*").order("id")]);
    if (r.error) { setErr(friendlyError(r.error)); return; }
    setErr(""); setRows(r.data as ReportRow[]); setEvents((e.data ?? []) as ReportEvent[]); setNotes((n.data ?? []) as Annotation[]);
  };
  useEffect(() => {
    load();
    const ch = sb!.channel("staff-queue")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "reports" }, load)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "report_events" }, load)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "annotations" }, load)
      .subscribe((s) => setLive(s === "SUBSCRIBED"));
    const t = setInterval(load, 60_000); // keeps time-based expiry current between row changes
    return () => { sb!.removeChannel(ch); clearInterval(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (rows ?? []).filter((r) => (tab === "all" || (tab === "disputed" ? r.resolution === "disputed" : r.verification === tab)) && (!cat || r.category === cat) && (showTest || !r.is_test)
    && (!q || r.id.startsWith(q) || (r.description ?? "").toLowerCase().includes(q.toLowerCase()))), [rows, tab, cat, q, showTest]);
  const cur = rows?.find((r) => r.id === openId) ?? shown[0];
  const count = (v: Verification | "disputed") => (rows ?? []).filter((r) => (v === "disputed" ? r.resolution === "disputed" : r.verification === v) && (showTest || !r.is_test)).length;

  return (
    <div className="screen">
      <div className="screen-head">
        <div><h1>Community observations</h1><p>Live reports from GeoPulse Navigate · {live ? <span className="live-tag">● live</span> : "connecting…"} · signed in as {email} ({role})</p></div>
        <div className="btnrow">{role === "admin" && <a className="btn" href="#/command">Open GeoPulse Command</a>}<button className="btn ghost" onClick={() => sb!.auth.signOut()}>Sign out</button></div>
      </div>
      <StateMessage kind="notice" title="Separate from official records">Community reports are observations received by GeoPulse. They are never merged with or counted in the CBS collision figures, and they are not comprehensive.</StateMessage>
      {err && <StateMessage kind="error" title="Could not load reports">{err}</StateMessage>}
      <div className="tabs" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === "all" ? "All" : t === "disputed" ? "Disputed resolutions" : VERIFICATION_NAME[t]}{t !== "all" ? ` (${count(t)})` : ""}</button>)}</div>
      <div className="toolbar">
        <input className="select" placeholder="Search ID or description" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search reports" />
        <select className="select" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{CATEGORIES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
        <label className="check"><input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} /><span>Include TEST reports</span></label>
      </div>
      {!rows ? <StateMessage kind="loading" /> : (
        <div className="split">
          <div>
            <MiniMap crashes={[]} mark={shown.map((r) => ({ lat: r.lat, lon: r.lon }))} label={`${shown.length} reports on the map`} width={320} height={260} />
            <div className="list" aria-label="Review queue">
              {!shown.length && <p className="muted">0 reports in this view.</p>}
              {shown.map((r) => (
                <button key={r.id} className="list-row" aria-current={cur?.id === r.id} onClick={() => setOpenId(r.id)} data-report={r.id}>
                  <span className="t">{CATEGORY_NAME[r.category]}{r.is_test ? " · TEST" : ""}</span><span className="pills"><StatusPill i={r} />{r.resolution && <ResolutionPill r={r.resolution} />}</span>
                  <span className="m">{ago(r.submitted_at)} · {r.id.slice(0, 8)}</span><span className="m">{r.verification === "plausible" ? left(r.expires_at) : ""}</span>
                </button>))}
            </div>
          </div>
          {cur ? <Detail key={cur.id} r={cur} role={role} events={events.filter((e) => e.report_id === cur.id)} notes={notes.filter((n) => n.report_id === cur.id)} crashes={crashes} onChange={load} /> : <div />}
        </div>
      )}
    </div>
  );
}

function Detail({ r, role, events, notes, crashes, onChange }: { r: ReportRow; role: Role; events: ReportEvent[]; notes: Annotation[]; crashes: ReturnType<typeof useIntel>["crashes"]; onChange: () => void }) {
  const [reason, setReason] = useState(""); const [note, setNote] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const nearby = useMemo(() => crashes.filter((c) => c.lat !== null && distanceToLine(c.lat!, c.lon!, [[r.lon, r.lat], [r.lon, r.lat]]) <= 100), [crashes, r]);
  const [uid, setUid] = useState<string | null>(null);
  useEffect(() => { sb!.auth.getSession().then(({ data }) => setUid(data.session?.user.id ?? null)); }, []);
  const mine = [...events].reverse().find((e) => e.kind === "verification" && e.actor_id === uid)?.new_status;
  const level = r.verification_level ?? (r.verification === "verified" ? 1 : 0), need = r.required_reviews ?? 1;
  const review = async (kind: "verification" | "incident", status: string) => {
    setBusy(true); setErr("");
    const { error } = await sb!.rpc("review_report", { p_report: r.id, p_kind: kind, p_new: status, p_reason: reason });
    setBusy(false); if (error) setErr(error.message); else { setReason(""); onChange(); }
  };
  const [action, setAction] = useState(""); const [dept, setDept] = useState<string>(r.department && (DEPARTMENTS as readonly string[]).includes(r.department) ? r.department : DEPARTMENTS[0]);
  const resolve = async (status: Resolution) => {
    setBusy(true); setErr("");
    const { error } = await sb!.rpc("review_report", { p_report: r.id, p_kind: "resolution", p_new: status, p_reason: action, p_department: status === "assigned" ? dept : null });
    setBusy(false); if (error) setErr(error.message); else { setAction(""); onChange(); }
  };
  const res = r.resolution ?? "open";
  const dispute = [...events].reverse().find((e) => e.kind === "resolution" && e.new_status === "disputed");
  const addNote = async () => { setBusy(true); setErr(""); const { error } = await sb!.from("annotations").insert({ report_id: r.id, note }); setBusy(false); if (error) setErr(error.message); else { setNote(""); onChange(); } };
  const history = [
    { at: r.submitted_at, who: "Citizen (anonymous)", text: "Report submitted" },
    ...events.map((e) => ({ at: e.created_at, who: e.actor_role === "system" ? "System (scheduled)" : `${e.actor_role} ${e.actor_id?.slice(0, 8) ?? ""}`, text: `${e.kind === "redaction" ? "Description redacted" : e.kind === "feedback" ? "Reporter confirmed the fix" : `${{ verification: "Verification", incident: "Incident", resolution: "Resolution", review_request: "Further review requested" }[e.kind as "verification"] ?? e.kind}: ${e.prev_status ?? "—"} → ${e.new_status}${e.department ? ` (${e.department})` : ""}`} · ${e.reason}` })),
    ...notes.map((n) => ({ at: n.created_at, who: `Officer ${n.author_id.slice(0, 8)}`, text: `Note: ${n.note}` })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const reviewer = role === "reviewer" || role === "admin";
  return (
    <div className="block detail" aria-label="Report detail">
      <div className="sheet-head"><div><h2>{CATEGORY_NAME[r.category]}{r.is_test ? " · TEST" : ""}</h2><div className="muted">Reference {r.id}</div></div><StatusPill i={r} /></div>
      <p className="muted">{VERIFICATION_HELP[r.verification]}{r.verification === "verified" ? ` Incident: ${INCIDENT_NAME[r.incident]}.` : ""}</p>
      <div className="label">Original submission · read-only</div>
      <table className="dt original"><tbody>
        <tr><td>Submitted</td><td>{new Date(r.submitted_at).toLocaleString("en-GB")} (server time)</td></tr>
        <tr><td>Expires if unreviewed</td><td>{new Date(r.expires_at).toLocaleString("en-GB")}</td></tr>
        <tr><td>Location</td><td>{r.lat.toFixed(5)}, {r.lon.toFixed(5)} · {r.location_source === "gps" ? `device GPS ±${r.location_accuracy_m ?? "?"} m` : "pin placed on map"}</td></tr>
        <tr><td>Description</td><td>{r.description ?? <span className="muted">None, or redacted</span>}</td></tr>
        <tr><td>Reporter</td><td>Anonymous ID {r.reporter_id.slice(0, 8)}</td></tr>
      </tbody></table>
      <div className="label">Historical context (CBS 2020–2024)</div>
      <MiniMap crashes={nearby} center={[r.lon, r.lat]} radiusM={150} mark={[{ lat: r.lat, lon: r.lon }]} label={`${nearby.length} recorded injury crashes within 100 m`} width={300} height={200} />
      <p className="muted">{fmt(nearby.length)} recorded injury crashes within 100 m ({nearby.filter((c) => c.severity !== "3").length} fatal or severe). Context only: past crashes do not confirm this report.</p>

      {reviewer && <div className="review">
        <div className="label">Review decision</div>
        <p className="muted" role="status"><b>{r.verification === "conflicting" ? "Conflicting assessments" : LEVEL_NAME(level)}</b> · {level} of {need} independent verification{need === 1 ? "" : "s"} required for this category.{mine ? ` Your latest assessment: ${mine}. Each reviewer counts once; you can change your own assessment.` : " Each authorised reviewer counts once."}</p>
        <label className="field-label" htmlFor="reason-box">Reason for Verify, Nullify or incident status</label>
        <textarea id="reason-box" className="select" placeholder="Reason (required, recorded with your name and the time)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} aria-label="Reason for decision" />
        <div className="btnrow">
          <button className="btn" disabled={busy || reason.trim().length < 3 || mine === "verified"} onClick={() => review("verification", "verified")}>Verify</button>
          <button className="btn ghost" disabled={busy || reason.trim().length < 3 || mine === "nullified"} onClick={() => review("verification", "nullified")}>Nullify</button>
          <span className="muted">Incident:</span>
          {(["active", "cleared", "unknown"] as const).map((s) => <button key={s} className="btn ghost" disabled={busy || reason.trim().length < 3 || r.incident === s || (s === "active" && r.verification !== "verified")} onClick={() => review("incident", s)}>{INCIDENT_NAME[s]}</button>)}
        </div>
      </div>}
      {reviewer && <div className="resolution-box" aria-label="Corrective action">
        <div className="label">Corrective action</div>
        <p className="muted">Resolution: <ResolutionPill r={res} />{r.department ? ` · ${r.department}` : ""}. Departments are simulated for this prototype; nothing is sent to a real authority.</p>
        {res === "disputed" && <StateMessage kind="notice" title="Resolution disputed by the reporter">{dispute ? `“${dispute.reason}”` : ""} Re-inspect, then mark In progress or Resolved again with new evidence.</StateMessage>}
        {r.verification !== "verified" && <p className="muted">Verify the report before assigning or resolving it. It can be acknowledged now.</p>}
        <label className="field-label" htmlFor="action-box">Action note for Acknowledged, Assign, In progress or Resolved</label>
        <textarea id="action-box" className="select" placeholder="Action note (required; for Resolved, describe the evidence)" value={action} onChange={(e) => setAction(e.target.value)} maxLength={500} aria-label="Action note" />
        <div className="assign-row">
          <label className="field-label" htmlFor="dept-select">Department (simulated), used when assigning</label>
          <select id="dept-select" className="select" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</select>
        </div>
        <div className="btnrow">{(["acknowledged", "assigned", "in_progress", "resolved"] as const).map((s) =>
          <button key={s} className={s === "resolved" ? "btn" : "btn ghost"} disabled={busy || action.trim().length < 3 || (res === s && s !== "resolved") || res === s || (s !== "acknowledged" && r.verification !== "verified") || r.verification === "nullified" || r.verification === "conflicting"} onClick={() => resolve(s)}>{s === "assigned" ? "Assign" : RESOLUTION_NAME[s]}</button>)}</div>
        {action.trim().length < 3 ? <p className="muted" role="status">Write an action note above (at least 3 characters) to enable these buttons.</p>
          : r.verification !== "verified" ? <p className="muted" role="status">Assign, In progress and Resolved need a verified report.</p> : null}
      </div>}
      {!reviewer && <p className="muted">Officers can monitor and add notes. Verification decisions are made by authorised reviewers.</p>}
      <div className="label">Investigator notes</div>
      <textarea className="select" placeholder="Add a note (separate from the report)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} aria-label="Investigator note" />
      <button className="btn ghost" disabled={busy || !note.trim()} onClick={addNote}>Add note</button>
      {err && <StateMessage kind="error" title="Not saved">{err}</StateMessage>}
      <div className="label">Audit history</div>
      <ol className="history">{history.map((h, i) => <li key={i}><span className="muted">{new Date(h.at).toLocaleString("en-GB")} · {h.who}</span><span>{h.text}</span></li>)}</ol>
    </div>
  );
}
