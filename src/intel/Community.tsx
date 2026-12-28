// Community Observations: a locally simulated moderation workflow for citizen-reported hazards.
// Kept entirely separate from the CBS collision records: reports are never counted as crashes.
import { useState } from "react";
import { MiniMap } from "../ds/charts";
import { StateMessage } from "../ds/components";
import { KEYS, nowIso, REPORT_STATUSES, useLocal, type CommunityReport, type ReportStatus } from "../store/local";
import { useIntel } from "./state";

const cls = (s: ReportStatus) => ({ "Pending review": "pending", Verified: "verified", Rejected: "rejected", Resolved: "resolved" }[s]);

export default function Community() {
  const { crashes } = useIntel();
  const [reports, setReports] = useLocal<CommunityReport[]>(KEYS.reports, []);
  const [tab, setTab] = useState<ReportStatus | "All">("Pending review");
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const shown = reports.filter((r) => tab === "All" || r.status === tab);
  const cur = reports.find((r) => r.id === openId) ?? shown[0];
  const act = (r: CommunityReport, status: ReportStatus) => {
    setReports((p) => p.map((x) => (x.id === r.id ? { ...x, status, officerNotes: note.trim() ? (x.officerNotes ? x.officerNotes + "\n" : "") + note.trim() : x.officerNotes, history: [...x.history, { at: nowIso(), text: `Officer set status to “${status}”${note.trim() ? `: ${note.trim()}` : ""}` }] } : x)));
    setNote("");
  };
  return (
    <div className="screen">
      <div className="screen-head">
        <div><h1>Community observations</h1><p>Hazards reported by the public in GeoPulse Navigate. <span className="local-note">Locally simulated review: reports live in this browser, not a municipal system.</span></p></div>
      </div>
      <StateMessage kind="notice" title="Separate from official records">Citizen reports are unverified observations. They are never merged with, or counted as, CBS collision records.</StateMessage>
      <div className="tabs" role="tablist">
        {(["Pending review", ...REPORT_STATUSES.slice(1), "All"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setOpenId(null); }}>{t} ({t === "All" ? reports.length : reports.filter((r) => r.status === t).length})</button>
        ))}
      </div>
      {!reports.length ? (
        <div style={{ paddingTop: 24, maxWidth: 560 }}><StateMessage kind="empty" title="No observations yet">Submit a hazard from GeoPulse Navigate (“Report a hazard”). It will appear here for review. <a className="btn" href="#/navigate/report">Open the reporting flow</a></StateMessage></div>
      ) : !shown.length ? <div style={{ paddingTop: 24 }}><StateMessage kind="empty" title={`No reports “${tab}”`} /></div> : (
        <div className="split">
          <div className="side list">
            {shown.map((r) => (
              <button key={r.id} className="list-row" aria-current={cur?.id === r.id} onClick={() => setOpenId(r.id)}>
                <span className="t">{r.category}</span><span className={`pill ${cls(r.status)}`}>{r.status}</span>
                <span className="m">{r.nearby || "Location chosen on map"}</span><span className="m">{new Date(r.submitted).toLocaleDateString("en-GB")}</span>
              </button>
            ))}
          </div>
          {cur && (
            <div className="detail">
              <div><div style={{ font: "400 var(--fs-22)/1.2 var(--font-serif)" }}>{cur.category}</div>
                <div style={{ color: "var(--text-3)", fontSize: "var(--fs-12)", marginTop: 4 }}>Submitted {new Date(cur.submitted).toLocaleString("en-GB")} · reference {cur.id} · {cur.lat.toFixed(5)}, {cur.lon.toFixed(5)}</div></div>
              <div className="grid2" style={{ paddingTop: 0 }}>
                <div className="block">
                  <span className="label">Description</span><p style={{ margin: 0, color: "var(--text-1)" }}>{cur.description || "No description given."}</p>
                  <span className="label">Status</span><span className={`pill ${cls(cur.status)}`} style={{ justifySelf: "start" }}>{cur.status}</span>
                  <label style={{ display: "grid", gap: 4 }}><span className="label">Officer note (optional)</span><textarea className="select" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Inspected; referred to maintenance" /></label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button className="btn" disabled={cur.status === "Verified"} onClick={() => act(cur, "Verified")}>Verify</button>
                    <button className="btn" disabled={cur.status === "Resolved"} onClick={() => act(cur, "Resolved")}>Mark resolved</button>
                    <button className="btn ghost" disabled={cur.status === "Rejected"} onClick={() => act(cur, "Rejected")}>Reject</button>
                    {cur.status !== "Pending review" && <button className="btn ghost" onClick={() => act(cur, "Pending review")}>Return to pending</button>}
                  </div>
                  {cur.officerNotes && <><span className="label">Officer notes</span><p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{cur.officerNotes}</p></>}
                </div>
                <div className="block">
                  <span className="label">Location and recorded crashes nearby (context only)</span>
                  <MiniMap crashes={crashes} center={[cur.lon, cur.lat]} radiusM={250} mark={[{ lat: cur.lat, lon: cur.lon }]} width={360} height={240} label="Reported hazard location with CBS crashes within 250 m" />
                  <span className="label">History</span>
                  <table className="dt"><tbody>{[...cur.history].reverse().map((h, i) => <tr key={i}><td className="num" style={{ width: 160 }}>{new Date(h.at).toLocaleString("en-GB")}</td><td>{h.text}</td></tr>)}</tbody></table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
