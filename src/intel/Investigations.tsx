// Saved Investigations (PRD module 6). Stored in this browser only.
import { useRef, useState } from "react";
import { bySeverity, recordsAt } from "../data/aggregate";
import { Chip, fmt, StateMessage } from "../ds/components";
import { MiniMap } from "../ds/charts";
import { INV_LABELS, INV_STATUSES, KEYS, nowIso, useLocal, type Investigation, type InvStatus } from "../store/local";
import { describeFilters, useIntel } from "./state";

export default function Investigations({ openId }: { openId?: string }) {
  const { meta, crashes, filtered, filters, select, go } = useIntel();
  const [invs, setInvs] = useLocal<Investigation[]>(KEYS.investigations, []);
  const [q, setQ] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState("");
  const cur = invs.find((i) => i.id === openId) ?? invs[0];
  const update = (id: string, patch: Partial<Investigation>, log?: string) =>
    setInvs((p) => p.map((i) => (i.id === id ? { ...i, ...patch, updated: nowIso(), history: log ? [...i.history, { at: nowIso(), text: log }] : i.history } : i)));
  const shown = invs.filter((i) => (i.title + i.labels.join(" ") + i.notes + i.status).toLowerCase().includes(q.toLowerCase()));
  const download = (name: string, text: string, type: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); URL.revokeObjectURL(a.href); };
  const exportJson = () => download("geopulse-investigations.json", JSON.stringify({ app: "GeoPulse", dataVersion: meta.dataVersion, exported: nowIso(), investigations: invs }, null, 2), "application/json");
  const exportCsv = () => {
    const rows = [["id", "title", "status", "labels", "location", "recorded_crashes_at_save", "fatal", "severe", "light", "notes", "updated"]].concat(invs.map((i) => { const e = i.evidence.at(-1)!; return [i.id, i.title, i.status, i.labels.join("; "), `${i.kind} ${i.key}`, String(e.total), String(e.counts["1"] ?? 0), String(e.counts["2"] ?? 0), String(e.counts["3"] ?? 0), i.notes.replace(/\n/g, " "), i.updated]; }));
    download("geopulse-investigations.csv", rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n"), "text/csv");
  };
  const importJson = async (f: File) => {
    try { const j = JSON.parse(await f.text()); const list: Investigation[] = j.investigations; if (!Array.isArray(list)) throw new Error();
      setInvs((p) => [...list.filter((x) => !p.some((y) => y.id === x.id)), ...p]); setMsg(`Imported ${list.length} investigation(s).`); }
    catch { setMsg("That file is not a GeoPulse investigations export."); }
  };

  return (
    <div className="screen">
      <div className="screen-head">
        <div><h1>Investigations</h1><p><span className="local-note">Stored only in this browser, not on a shared server. Export to keep or share.</span></p></div>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn" onClick={exportJson} disabled={!invs.length}>Export JSON</button>
          <button className="btn" onClick={exportCsv} disabled={!invs.length}>Export CSV</button>
          <button className="btn ghost" onClick={() => file.current?.click()}>Import</button>
          <input ref={file} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
        </div>
      </div>
      {msg && <p role="status" style={{ color: "var(--text-2)" }}>{msg}</p>}
      {!invs.length ? (
        <div style={{ paddingTop: 24, maxWidth: 520 }}><StateMessage kind="empty" title="No saved investigations">Select a junction or crash on the Safety Map and choose “Save investigation”. <button className="btn" onClick={() => go("map")}>Go to Safety Map</button></StateMessage></div>
      ) : (
        <div className="split">
          <div className="side">
            <div style={{ padding: 10 }}><input className="select" placeholder="Search title, label, notes, status" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search investigations" /></div>
            <div className="list">
              {shown.map((i) => (
                <a key={i.id} className="list-row" href={`#/intel/investigations/${i.id}`} aria-current={cur?.id === i.id} style={{ textDecoration: "none" }}>
                  <span className="t">{i.title}</span><span className="pill">{i.status}</span>
                  <span className="m">{i.labels.join(" · ") || "No labels"}</span><span className="m">{new Date(i.updated).toLocaleDateString("en-GB")}</span>
                </a>
              ))}
            </div>
          </div>
          {cur && (() => {
            const now = recordsAt(filtered, cur.kind, cur.key); const e = cur.evidence.at(-1)!;
            return (
              <div className="detail">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                  <input className="select" style={{ font: "400 var(--fs-22)/1.2 var(--font-serif)", height: 40, background: "none", border: 0, padding: 0 }} value={cur.title} aria-label="Investigation title" onChange={(ev) => update(cur.id, { title: ev.target.value })} />
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="btn" onClick={() => select({ kind: cur.kind, key: cur.key, lat: cur.lat, lon: cur.lon, names: e.nearbyNames }, true)}>Reopen on map</button>
                    <button className="btn ghost" onClick={() => { select({ kind: cur.kind, key: cur.key, lat: cur.lat, lon: cur.lon, names: e.nearbyNames }); go("reports"); }}>Report</button>
                  </div>
                </div>
                <div className="grid2" style={{ paddingTop: 0 }}>
                  <div className="block">
                    <label style={{ display: "grid", gap: 4 }}><span className="label">Status</span>
                      <select className="select" value={cur.status} onChange={(ev) => update(cur.id, { status: ev.target.value as InvStatus }, `Status changed to “${ev.target.value}”`)}>{INV_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
                    <div style={{ display: "grid", gap: 4 }}><span className="label">Labels</span><div className="chips">{INV_LABELS.map((l) => <Chip key={l} on={cur.labels.includes(l)} onClick={() => update(cur.id, { labels: cur.labels.includes(l) ? cur.labels.filter((x) => x !== l) : [...cur.labels, l] }, `${cur.labels.includes(l) ? "Removed" : "Added"} label “${l}”`)}>{l}</Chip>)}</div></div>
                    <label style={{ display: "grid", gap: 4 }}><span className="label">Owner (free text)</span><input className="select" value={cur.owner} onChange={(ev) => update(cur.id, { owner: ev.target.value })} placeholder="e.g. team or role, not personal data" /></label>
                    <label style={{ display: "grid", gap: 4 }}><span className="label">Notes · analyst observations</span><textarea className="select" value={cur.notes} onChange={(ev) => update(cur.id, { notes: ev.target.value })} /></label>
                  </div>
                  <div className="block">
                    <span className="label">Evidence snapshots ({cur.evidence.length})</span>
                    {cur.evidence.map((ev, k) => (
                      <div key={k} className="state notice" style={{ gap: 2 }}><b>{new Date(ev.savedAt).toLocaleString("en-GB")} · data {ev.dataVersion}</b>
                        <span>{fmt(ev.total)} recorded crashes · {ev.counts["1"] ?? 0} fatal · {ev.counts["2"] ?? 0} severe · {ev.counts["3"] ?? 0} light</span>
                        <span style={{ color: "var(--text-3)" }}>{describeFilters(ev.filters as never, meta.labels)} · {ev.recordIds.length} record IDs kept</span></div>
                    ))}
                    {e.dataVersion !== meta.dataVersion && <StateMessage kind="notice" title="Data has been updated">Saved on data {e.dataVersion}; current data is {meta.dataVersion}.</StateMessage>}
                    <button className="btn" style={{ justifySelf: "start" }} onClick={() => update(cur.id, { evidence: [...cur.evidence, { savedAt: nowIso(), dataVersion: meta.dataVersion, filters, counts: bySeverity(now), total: now.length, recordIds: now.map((r) => r.id), nearbyNames: e.nearbyNames }] }, `Evidence snapshot added (${now.length} records, ${describeFilters(filters, meta.labels)})`)}>
                      Add snapshot with current filters ({fmt(now.length)} records)</button>
                    <MiniMap crashes={crashes} center={[cur.lon, cur.lat]} radiusM={250} mark={[{ lat: cur.lat, lon: cur.lon }]} width={360} height={220} label="Crashes recorded within 250 m of this location" />
                  </div>
                </div>
                <div className="block"><span className="label">Decision history</span>
                  <table className="dt"><tbody>{[...cur.history].reverse().map((h, k) => <tr key={k}><td style={{ width: 170 }} className="num">{new Date(h.at).toLocaleString("en-GB")}</td><td>{h.text}</td></tr>)}</tbody></table></div>
                <button className="btn ghost" style={{ justifySelf: "start", color: "var(--danger)" }} onClick={() => { if (confirm(`Delete “${cur.title}” from this browser? This cannot be undone.`)) setInvs((p) => p.filter((x) => x.id !== cur.id)); }}>Delete investigation</button>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
