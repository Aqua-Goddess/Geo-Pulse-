// GeoPulse Command: restricted super-admin oversight for Navigate, Civic and Intelligence.
// Every figure comes from admin-only database functions (supabase/migrations/0007_command.sql); access is enforced there.
// Citizens stay anonymous: no reporter identifiers, IP addresses or auth tokens reach this screen.
import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type { Crash } from "../data/aggregate";
import { fmt, StateMessage } from "../ds/components";
import { Logo } from "../ds/icons";
import { BASEMAP, NO_MAP_MESSAGE, TA_BOUNDS, webglAvailable } from "../map/mapCore";
import { CATEGORIES, CATEGORY_NAME, RESOLUTION_NAME, VERIFICATION_NAME, friendlyError, staff as sb, type Category, type ReportEvent, type Resolution, type Verification } from "../services/backend";
import { ResolutionPill, VerificationPill } from "../navigate/civic";
import { SignIn, LEVEL_NAME } from "../intel/Monitor";

interface Rep { id: string; category: Category; lat: number; lon: number; description: string | null; submitted_at: string; is_test: boolean; reporter_type: string;
  verification: Verification; verification_level: number; required_reviews: number; reviewer_count: number; resolution: Resolution; department: string | null;
  assignee_email: string | null; open_request: boolean; last_update: string; }
interface Staff { user_id: string; email: string; role: "officer" | "reviewer" | "admin"; granted_at: string; last_sign_in_at: string | null; last_activity: string | null;
  completed_reviews: number; assigned: number; pending: number; recent: { at: string; report: string; kind: string; status: string; reason: string }[]; }
interface Audit { at: string; kind: string; actor: string; report: string | null; detail: string; }
const TABS = ["Overview", "Review officers", "Report registry", "Geography", "Verification policy", "Audit"] as const;
const DUTIES = { officer: "Monitor reports, add investigator notes", reviewer: "Verify or nullify reports, record corrective action", admin: "Super administrator: supervise, assign reviews, manage roles and policy" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "None recorded");
const overdue = (r: Rep) => (r.verification === "plausible" || r.verification === "expired_unverified") && Date.now() - new Date(r.submitted_at).getTime() > 24 * 3600e3;
const needsMore = (r: Rep) => r.open_request || r.verification === "conflicting" || (r.verification === "verified" && r.verification_level < r.required_reviews);

/** Road and area by OpenStreetMap reverse lookup, one request a second, cached on this device. Unknown when not established. */
type Geo = { road: string | null; area: string | null };
const GEO_KEY = "geopulse:v1:command-geo";
function usePlaces(reps: Rep[]) {
  const [cache, setCache] = useState<Record<string, Geo>>(() => { try { return JSON.parse(localStorage.getItem(GEO_KEY) ?? "{}"); } catch { return {}; } });
  const queue = useRef(new Set<string>());
  useEffect(() => {
    let gone = false;
    const todo = reps.map((r) => `${r.lat.toFixed(4)},${r.lon.toFixed(4)}`).filter((k) => !(k in cache) && !queue.current.has(k));
    todo.forEach((k) => queue.current.add(k));
    (async () => {
      for (const k of todo) {
        if (gone) return;
        const [lat, lon] = k.split(",");
        let g: Geo = { road: null, area: null };
        try {
          const j = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=en&lat=${lat}&lon=${lon}`)).json();
          const a = j.address ?? {};
          g = { road: a.road ?? a.pedestrian ?? a.footway ?? a.cycleway ?? null, area: a.suburb ?? a.neighbourhood ?? a.quarter ?? a.city_district ?? null };
        } catch { /* leave Unknown */ }
        setCache((c) => { const n = { ...c, [k]: g }; localStorage.setItem(GEO_KEY, JSON.stringify(n)); return n; });
        await new Promise((r) => setTimeout(r, 1100)); // Nominatim usage policy: at most one request per second
      }
    })();
    return () => { gone = true; };
  }, [reps]); // eslint-disable-line react-hooks/exhaustive-deps
  return (r: Rep): Geo | undefined => cache[`${r.lat.toFixed(4)},${r.lon.toFixed(4)}`];
}

export default function CommandApp({ crashes }: { crashes: Crash[] }) {
  const [s, setS] = useState<{ email: string; role: string | null } | null | undefined>(undefined);
  useEffect(() => {
    if (!sb) { setS(null); return; }
    const check = async () => {
      const { data } = await sb!.auth.getSession();
      if (!data.session) return setS(null);
      const { data: r } = await sb!.from("user_roles").select("role").eq("user_id", data.session.user.id).maybeSingle();
      setS({ email: data.session.user.email ?? "", role: r?.role ?? null });
    };
    check(); const { data: sub } = sb.auth.onAuthStateChange(() => check());
    return () => sub.subscription.unsubscribe();
  }, []);
  return (
    <div className="command">
      <header className="cmd-head"><a href="#/" aria-label="GeoPulse home"><Logo /></a><div><h1>GeoPulse Command</h1><p>Operational governance and oversight · super administrators only</p></div>
        {s?.email && <div className="who">{s.email} · {s.role === "admin" ? "Super admin" : s.role ?? "no role"} <button className="btn ghost" onClick={() => sb!.auth.signOut()}>Sign out</button></div>}</header>
      {!sb ? <StateMessage kind="missing" title="Command needs the shared service">This build has no backend connected.</StateMessage>
        : s === undefined ? <StateMessage kind="loading" />
        : s === null ? <SignIn />
        : s.role !== "admin" ? <StateMessage kind="error" title="Restricted to super administrators">Signed in as {s.email}. GeoPulse Command is available only to the super administrator role; the database refuses its data to other accounts.</StateMessage>
        : <Command crashes={crashes} />}
    </div>
  );
}

function Command({ crashes }: { crashes: Crash[] }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [reps, setReps] = useState<Rep[] | null>(null); const [staff, setStaff] = useState<Staff[]>([]); const [audit, setAudit] = useState<Audit[]>([]);
  const [policy, setPolicy] = useState<Record<string, number>>({}); const [err, setErr] = useState("");
  const load = async () => {
    const [r, st, a, p] = await Promise.all([sb!.rpc("command_reports", { p_include_test: true }), sb!.rpc("command_roster"), sb!.rpc("command_audit", { p_limit: 800 }), sb!.from("verification_policy").select("*")]);
    if (r.error) { setErr(friendlyError(r.error)); return; }
    setErr(""); setReps(r.data as Rep[]); setStaff((st.data ?? []) as Staff[]); setAudit((a.data ?? []) as Audit[]);
    setPolicy(Object.fromEntries(((p.data ?? []) as { category: string; required: number }[]).map((x) => [x.category, x.required])));
  };
  useEffect(() => {
    load();
    const ch = sb!.channel("command").on("postgres_changes", { event: "INSERT", schema: "public", table: "report_events" }, load).on("postgres_changes", { event: "INSERT", schema: "public", table: "reports" }, load).subscribe();
    const t = setInterval(load, 30_000);
    return () => { sb!.removeChannel(ch); clearInterval(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const place = usePlaces(reps ?? []);
  if (err) return <StateMessage kind="error" title="Could not load Command data">{err}</StateMessage>;
  if (!reps) return <StateMessage kind="loading" />;
  return (
    <>
      <div className="tabs" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === "Overview" && <Overview reps={reps} />}
      {tab === "Review officers" && <Roster staff={staff} audit={audit} onChange={load} />}
      {tab === "Report registry" && <Registry reps={reps} place={place} staff={staff} onChange={load} />}
      {tab === "Geography" && <Geography reps={reps} place={place} crashes={crashes} />}
      {tab === "Verification policy" && <Policy policy={policy} onChange={load} />}
      {tab === "Audit" && <AuditView audit={audit} />}
    </>
  );
}

function Overview({ reps }: { reps: Rep[] }) {
  const rows: [string, (r: Rep) => boolean, string][] = [
    ["Submitted reports", () => true, "All reports received"],
    ["Pending verification", (r) => r.verification === "plausible", "Not yet assessed by a reviewer"],
    ["Verified", (r) => r.verification === "verified", "At least one independent verification"],
    ["Nullified", (r) => r.verification === "nullified", "Rejected with a documented reason"],
    ["Conflicting assessments", (r) => r.verification === "conflicting", "Reviewers disagree"],
    ["Overdue reviews", overdue, "Unassessed for more than 24 hours"],
    ["Unresolved issues", (r) => r.resolution !== "resolved" && r.verification !== "nullified", "Not yet resolved"],
    ["Resolved", (r) => r.resolution === "resolved", "Resolution recorded"],
    ["Disputed", (r) => r.resolution === "disputed", "Resolution disputed by the community"],
    ["Need additional review", needsMore, "Requested, conflicting, or below the policy's required count"],
  ];
  const pub = reps.filter((r) => !r.is_test), demo = reps.filter((r) => r.is_test);
  return (
    <section aria-label="Operational overview">
      <p className="muted">Counts from the shared database. Public reports and demonstration (TEST) reports are counted separately and never mixed.</p>
      <table className="dt cmd-table"><thead><tr><th>Measure</th><th className="num">Public reports</th><th className="num">Demonstration reports</th><th>Definition</th></tr></thead>
        <tbody>{rows.map(([n, f, d]) => <tr key={n}><td>{n}</td><td className="num">{fmt(pub.filter(f).length)}</td><td className="num">{fmt(demo.filter(f).length)}</td><td className="muted">{d}</td></tr>)}</tbody></table>
    </section>
  );
}

function Roster({ staff, audit, onChange }: { staff: Staff[]; audit: Audit[]; onChange: () => void }) {
  const [sel, setSel] = useState<string | null>(null); const cur = staff.find((x) => x.user_id === sel) ?? null;
  const [email, setEmail] = useState(""); const [role, setRole] = useState<string>("reviewer"); const [why, setWhy] = useState(""); const [msg, setMsg] = useState("");
  const save = async () => { setMsg(""); const { error } = await sb!.rpc("set_staff_role", { p_email: email.trim(), p_role: role === "none" ? null : role, p_reason: why }); setMsg(error ? error.message : "Role updated and logged."); if (!error) { setWhy(""); onChange(); } };
  return (
    <section aria-label="Review officer roster" className="cmd-split">
      <div>
        <p className="muted">Sign-ins come from Supabase Authentication; activity is the latest recorded review action or note. Neither means someone is online now.</p>
        <table className="dt cmd-table"><thead><tr><th>Staff</th><th>Role and responsibilities</th><th>Last recorded sign-in</th><th>Last recorded activity</th><th className="num">Assigned</th><th className="num">Pending</th><th className="num">Reviews completed</th></tr></thead>
          <tbody>{staff.map((x) => <tr key={x.user_id} className={sel === x.user_id ? "sel" : ""} onClick={() => setSel(x.user_id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setSel(x.user_id)} data-staff={x.email}>
            <td>{x.email}<div className="muted">ID {x.user_id.slice(0, 8)}</div></td><td>{x.role === "admin" ? "Super admin" : x.role[0].toUpperCase() + x.role.slice(1)}<div className="muted">{DUTIES[x.role]}</div></td>
            <td>{when(x.last_sign_in_at)}</td><td>{when(x.last_activity)}</td><td className="num">{x.assigned}</td><td className="num">{x.pending}</td><td className="num">{x.completed_reviews}</td></tr>)}</tbody></table>
        <div className="card role-form" aria-label="Manage roles">
          <h3 className="section-title">Manage authorised roles</h3>
          <p className="muted small">Accounts are created in Supabase Authentication; here you grant or remove their GeoPulse role. Every change is logged with your reason.</p>
          <label className="field-label" htmlFor="role-email">Staff email</label><input id="role-email" className="select" value={email} onChange={(e) => setEmail(e.target.value)} />
          <label className="field-label" htmlFor="role-role">Role</label>
          <select id="role-role" className="select" value={role} onChange={(e) => setRole(e.target.value)}><option value="officer">Officer</option><option value="reviewer">Reviewer</option><option value="admin">Super admin</option><option value="none">Remove role</option></select>
          <label className="field-label" htmlFor="role-why">Reason</label><input id="role-why" className="select" value={why} onChange={(e) => setWhy(e.target.value)} />
          <button className="btn primary" disabled={!email.trim() || why.trim().length < 3} onClick={save}>Save role</button>{msg && <p className="muted" role="status">{msg}</p>}
        </div>
      </div>
      <div className="card" aria-label="Staff activity">
        {!cur ? <p className="muted">Select a staff member to see their recent decisions and activity timeline.</p> : <>
          <h3 className="section-title">{cur.email}</h3>
          <div className="label">Recent decisions</div>
          {!cur.recent.length ? <p className="muted">No recorded decisions yet.</p> : <ol className="history">{cur.recent.map((d, i) => <li key={i}><span className="muted">{when(d.at)} · report {d.report}</span><span>{d.kind}: {d.status} · {d.reason}</span></li>)}</ol>}
          <div className="label">Activity timeline</div>
          <ol className="history">{audit.filter((a) => a.actor === cur.email).slice(0, 30).map((a, i) => <li key={i}><span className="muted">{when(a.at)} · {a.kind}{a.report ? ` · ${a.report}` : ""}</span><span>{a.detail}</span></li>)}</ol>
        </>}
      </div>
    </section>
  );
}

function Registry({ reps, place, staff, onChange }: { reps: Rep[]; place: (r: Rep) => Geo | undefined; staff: Staff[]; onChange: () => void }) {
  const [q, setQ] = useState(""); const [cat, setCat] = useState(""); const [ver, setVer] = useState(""); const [res, setRes] = useState(""); const [data, setData] = useState("public");
  const [sel, setSel] = useState<string | null>(null);
  const shown = reps.filter((r) => (data === "all" || (data === "demo") === r.is_test) && (!cat || r.category === cat) && (!ver || r.verification === ver) && (!res || r.resolution === res)
    && (!q || r.id.startsWith(q) || (r.description ?? "").toLowerCase().includes(q.toLowerCase()) || (place(r)?.road ?? "").toLowerCase().includes(q.toLowerCase())));
  const cur = reps.find((r) => r.id === sel) ?? null;
  return (
    <section aria-label="Civilian report registry" className={cur ? "cmd-split" : ""}>
      <div>
        <div className="toolbar">
          <input className="select" placeholder="Search reference, road or text" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the registry" />
          <select className="select" value={data} onChange={(e) => setData(e.target.value)} aria-label="Data set"><option value="public">Public reports</option><option value="demo">Demonstration (TEST)</option><option value="all">Both</option></select>
          <select className="select" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{CATEGORIES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
          <select className="select" value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Verification"><option value="">Any verification</option>{Object.entries(VERIFICATION_NAME).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
          <select className="select" value={res} onChange={(e) => setRes(e.target.value)} aria-label="Resolution"><option value="">Any resolution</option>{Object.entries(RESOLUTION_NAME).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
        </div>
        <p className="muted small">{shown.length} reports. Select a row for its history and to request further review. Road and area from OpenStreetMap reverse lookup; "Unknown" where it could not be established. Reporters are anonymous; no identifiers are shown.</p>
        <div className="table-scroll"><table className="dt cmd-table"><thead><tr><th>Ref</th><th>Category</th><th>Location</th><th>Road</th><th>Area</th><th>Submitted</th><th>Reporter</th><th>Verification</th><th className="num">Reviewers</th><th>Resolution</th><th>Assigned</th><th>Last update</th></tr></thead>
          <tbody>{shown.map((r) => { const g = place(r); return <tr key={r.id} className={sel === r.id ? "sel" : ""} onClick={() => setSel(r.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setSel(r.id)} data-ref={r.id.slice(0, 8)}>
            <td className="id">{r.id.slice(0, 8)}{r.is_test ? " · TEST" : ""}</td><td>{CATEGORY_NAME[r.category]}</td><td className="num">{r.lat.toFixed(4)}, {r.lon.toFixed(4)}</td>
            <td>{g ? g.road ?? "Unknown" : "Looking up…"}</td><td>{g ? g.area ?? "Unassigned" : "…"}</td><td>{when(r.submitted_at)}</td><td>{r.reporter_type}</td>
            <td><VerificationPill v={r.verification} /><div className="muted">{r.verification === "conflicting" ? "Reviewers disagree" : `${LEVEL_NAME(r.verification_level)} · needs ${r.required_reviews}`}</div></td>
            <td className="num">{r.reviewer_count}</td><td><ResolutionPill r={r.resolution} /></td><td>{r.department ?? r.assignee_email ?? "Unassigned"}</td><td>{when(r.last_update)}</td></tr>; })}</tbody></table></div>
      </div>
      {cur && <ReportPanel key={cur.id} r={cur} staff={staff} onChange={onChange} onClose={() => setSel(null)} />}
    </section>
  );
}

function ReportPanel({ r, staff, onChange, onClose }: { r: Rep; staff: Staff[]; onChange: () => void; onClose: () => void }) {
  const [ev, setEv] = useState<ReportEvent[] | null>(null); const [who, setWho] = useState(""); const [why, setWhy] = useState(""); const [msg, setMsg] = useState("");
  useEffect(() => { sb!.from("report_events").select("*").eq("report_id", r.id).order("id").then(({ data }) => setEv((data ?? []) as ReportEvent[])); }, [r.id, r.last_update]);
  const reviewers = staff.filter((x) => x.role === "reviewer" || x.role === "admin");
  const ask = async () => { setMsg(""); const { error } = await sb!.rpc("request_review", { p_report: r.id, p_reviewer_email: who || null, p_reason: why }); setMsg(error ? error.message : "Further review requested and logged."); if (!error) { setWhy(""); onChange(); } };
  return (
    <div className="card" aria-label="Report history">
      <div className="sheet-head"><h3 className="section-title">{CATEGORY_NAME[r.category]}{r.is_test ? " · TEST" : ""} · {r.id.slice(0, 8)}</h3><button className="btn ghost" onClick={onClose}>Close</button></div>
      <div className="label">Original report · read-only</div>
      <p>{r.description ?? <span className="muted">No description, or redacted.</span>}</p>
      <p className="muted small">Submitted {when(r.submitted_at)} by {r.reporter_type.toLowerCase()}. Original reports and past events cannot be edited by anyone in the app, including the super administrator.</p>
      <div className="pills"><VerificationPill v={r.verification} /><ResolutionPill r={r.resolution} /></div>
      <div className="label">History</div>
      {!ev ? <StateMessage kind="loading" /> : <ol className="history">{ev.map((e) => <li key={e.id}><span className="muted">{when(e.created_at)} · {e.actor_role}{e.actor_id && e.actor_role !== "citizen" ? ` ${staff.find((x) => x.user_id === e.actor_id)?.email ?? e.actor_id.slice(0, 8)}` : ""}</span>
        <span>{e.kind === "review_request" ? "Further review requested" : `${e.kind}: ${e.prev_status ?? "—"} → ${e.new_status}`}{e.department ? ` · ${e.department}` : ""} · {e.reason}</span></li>)}</ol>}
      <div className="label">Request further review</div>
      <select className="select" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Reviewer to ask"><option value="">Any authorised reviewer</option>{reviewers.map((x) => <option key={x.user_id} value={x.email}>{x.email}</option>)}</select>
      <input className="select" placeholder="Reason (required)" value={why} onChange={(e) => setWhy(e.target.value)} aria-label="Reason for the request" />
      <button className="btn" disabled={why.trim().length < 3} onClick={ask}>Request review</button>{msg && <p className="muted" role="status">{msg}</p>}
      <p className="muted small">Verification and corrective action are recorded in <a href="#/intel/community">Intelligence</a>.</p>
    </div>
  );
}

function Geography({ reps, place, crashes }: { reps: Rep[]; place: (r: Rep) => Geo | undefined; crashes: Crash[] }) {
  const el = useRef<HTMLDivElement>(null); const map = useRef<maplibregl.Map | null>(null);
  const [data, setData] = useState("public"); const [box, setBox] = useState<[[number, number], [number, number]] | null>(null); const [group, setGroup] = useState<{ by: string; v: string } | null>(null);
  const [noMap, setNoMap] = useState(false);
  const base = reps.filter((r) => data === "all" || (data === "demo") === r.is_test);
  useEffect(() => {
    if (!webglAvailable()) { setNoMap(true); return; }
    const m = new maplibregl.Map({ container: el.current!, style: BASEMAP, bounds: TA_BOUNDS, attributionControl: { compact: true } });
    map.current = m;
    m.on("load", () => { m.addSource("reps", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "reps", type: "circle", source: "reps", paint: { "circle-radius": 6, "circle-color": ["case", ["get", "open"], "#c2812f", "#474c3f"], "circle-stroke-color": "#0b0c0a", "circle-stroke-width": 1.5 } }); m.fire("gp-ready"); });
    return () => { m.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    const m = map.current; if (!m) return;
    const set = () => (m.getSource("reps") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: base.map((r) => ({ type: "Feature", properties: { open: r.resolution !== "resolved" }, geometry: { type: "Point", coordinates: [r.lon, r.lat] } })) });
    if (m.getSource("reps")) set(); else m.once("gp-ready", set);
  }, [base]);
  const inBox = (r: Rep) => !box || (r.lon >= box[0][0] && r.lon <= box[1][0] && r.lat >= box[0][1] && r.lat <= box[1][1]);
  const keyOf = (r: Rep, by: string) => (by === "Month" ? r.submitted_at.slice(0, 7) : !place(r) ? "Looking up…" : by === "Road" ? place(r)!.road ?? "Unknown" : place(r)!.area ?? "Unassigned");
  const groups = (by: string) => { const g = new Map<string, Rep[]>(); base.filter(inBox).forEach((r) => { const k = keyOf(r, by); g.set(k, [...(g.get(k) ?? []), r]); }); return [...g.entries()].sort((a, b) => b[1].length - a[1].length); };
  const sel = base.filter(inBox).filter((r) => !group || keyOf(r, group.by) === group.v);
  return (
    <section aria-label="Geographic monitoring">
      <div className="toolbar">
        <select className="select" value={data} onChange={(e) => setData(e.target.value)} aria-label="Data set"><option value="public">Public reports</option><option value="demo">Demonstration (TEST)</option><option value="all">Both</option></select>
        <button className="btn" disabled={noMap} onClick={() => { const b = map.current?.getBounds(); if (b) setBox([[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]]); }}>Use the map view as the area</button>
        {box && <button className="btn ghost" onClick={() => setBox(null)}>Clear area</button>}
        {group && <button className="btn ghost" onClick={() => setGroup(null)}>Clear {group.by.toLowerCase()} filter</button>}
      </div>
      <div className="cmd-geo">
        <div className="cmd-map">{noMap && <StateMessage kind="error" title="Map unavailable">{NO_MAP_MESSAGE}</StateMessage>}<div ref={el} className="cmd-map-canvas" role="region" aria-label="Map of community reports" /></div>
        <div className="cmd-groups">{["Road", "Area", "Month"].map((by) => <div key={by}><div className="label">By {by.toLowerCase()}</div>
          <table className="dt cmd-table"><tbody>{groups(by).slice(0, 8).map(([k, rs]) => <tr key={k} className={group?.by === by && group.v === k ? "sel" : ""} onClick={() => setGroup({ by, v: k })} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setGroup({ by, v: k })}>
            <td>{k}</td><td className="num">{rs.length}</td><td className="muted">{rs.filter((r) => r.resolution !== "resolved").length} open · {rs.filter((r) => r.verification === "verified").length} verified</td></tr>)}</tbody></table></div>)}</div>
      </div>
      <div className="label">{sel.length} reports in this selection{box ? " · map area" : ""}{group ? ` · ${group.by}: ${group.v}` : ""}</div>
      <table className="dt cmd-table"><thead><tr><th>Ref</th><th>Category</th><th>Road</th><th>Verification</th><th>Resolution</th><th>Outstanding action</th></tr></thead>
        <tbody>{sel.map((r) => <tr key={r.id}><td className="id">{r.id.slice(0, 8)}</td><td>{CATEGORY_NAME[r.category]}</td><td>{!place(r) ? "Looking up…" : place(r)!.road ?? "Unknown"}</td><td><VerificationPill v={r.verification} /></td><td><ResolutionPill r={r.resolution} /></td>
          <td className="muted">{r.verification === "plausible" || r.verification === "expired_unverified" ? "Awaiting verification" : r.verification === "conflicting" ? "Reconcile conflicting assessments" : r.resolution === "resolved" ? "None" : r.resolution === "disputed" ? "Review the dispute" : r.verification === "verified" ? "Corrective action" : "None"}</td></tr>)}</tbody></table>
      <p className="muted small">Community reports only. The {fmt(crashes.length)} historical CBS crash records are kept separate and are not counted here.</p>
    </section>
  );
}

function Policy({ policy, onChange }: { policy: Record<string, number>; onChange: () => void }) {
  const [cat, setCat] = useState<string>("collision"); const [n, setN] = useState(1); const [why, setWhy] = useState(""); const [msg, setMsg] = useState("");
  useEffect(() => setN(policy[cat] ?? 1), [cat, policy]);
  const save = async () => { setMsg(""); const { error } = await sb!.rpc("set_verification_policy", { p_category: cat, p_required: n, p_reason: why }); setMsg(error ? error.message : "Policy saved and logged."); if (!error) { setWhy(""); onChange(); } };
  return (
    <section aria-label="Verification policy" className="cmd-split">
      <table className="dt cmd-table"><thead><tr><th>Category</th><th className="num">Independent verifications required</th></tr></thead>
        <tbody>{CATEGORIES.map(([k, name]) => <tr key={k}><td>{name}</td><td className="num">{policy[k] ?? 1}</td></tr>)}</tbody></table>
      <div className="card">
        <h3 className="section-title">Change a requirement</h3>
        <p className="muted small">Routine categories need one reviewer. Raise a category to two or three only where it is warranted; reports below the requirement appear as needing additional review. Each reviewer counts once.</p>
        <label className="field-label" htmlFor="pol-cat">Category</label><select id="pol-cat" className="select" value={cat} onChange={(e) => setCat(e.target.value)}>{CATEGORIES.map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>
        <label className="field-label" htmlFor="pol-n">Required verifications</label><select id="pol-n" className="select" value={n} onChange={(e) => setN(+e.target.value)}><option value={1}>1 · single</option><option value={2}>2 · double</option><option value={3}>3 · triple</option></select>
        <label className="field-label" htmlFor="pol-why">Reason</label><input id="pol-why" className="select" value={why} onChange={(e) => setWhy(e.target.value)} />
        <button className="btn primary" disabled={why.trim().length < 3} onClick={save}>Save policy</button>{msg && <p className="muted" role="status">{msg}</p>}
      </div>
    </section>
  );
}

function AuditView({ audit }: { audit: Audit[] }) {
  const [q, setQ] = useState(""); const [kind, setKind] = useState("");
  const kinds = useMemo(() => [...new Set(audit.map((a) => a.kind))].sort(), [audit]);
  const shown = audit.filter((a) => (!kind || a.kind === kind) && (!q || `${a.actor} ${a.report ?? ""} ${a.detail}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <section aria-label="Audit history">
      <div className="toolbar"><input className="select" placeholder="Search actor, report or detail" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the audit" />
        <select className="select" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Event type"><option value="">All events</option>{kinds.map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
      <p className="muted small">{shown.length} events, newest first. Append-only: neither original reports nor past events can be changed here. Citizens appear only as anonymous. Staff sign-ins appear where Supabase records them.</p>
      <div className="table-scroll"><table className="dt cmd-table"><thead><tr><th>When</th><th>Event</th><th>By</th><th>Report</th><th>Detail</th></tr></thead>
        <tbody>{shown.slice(0, 400).map((a, i) => <tr key={i}><td>{when(a.at)}</td><td>{a.kind}</td><td>{a.actor}</td><td className="id">{a.report ?? "—"}</td><td>{a.detail}</td></tr>)}</tbody></table></div>
    </section>
  );
}
