"""Export the verified records to Google My Maps CSV + KML (each file < 2,000 rows, the My Maps import limit).
Only records with an exact CBS location get coordinates. The 777 approximate records are written to a separate
table without coordinates, so My Maps never places them (same rule as the app, decision D-23).
Run: ../geopulse/.venv/bin/python pipeline/export_mymaps.py"""
import csv, json
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "exports" / "mymaps"
CHUNK = 1900
SEV = {"1": "Fatal", "2": "Severe", "3": "Light"}
COLOR = {"1": "fffde3cc", "2": "fff1ab6a", "3": "ffcd7023"}  # KML aabbggrr of the app ramp #cce3fd / #6aabf1 / #2370cd

data = json.loads((ROOT / "public/data/v1/records.json").read_text())
meta = json.loads((ROOT / "public/data/v1/meta.json").read_text())
L = meta["labels"]
rows = [dict(zip(data["keys"], r)) for r in data["rows"]]
exact = [r for r in rows if r["lat"] is not None]
approx = [r for r in rows if r["lat"] is None]

def record(r):
    return {
        "Name": f"{SEV[r['severity']]} injury crash {r['year']}",
        "Latitude": r["lat"], "Longitude": r["lon"], "Year": r["year"], "Month": r["month"],
        "Severity": SEV[r["severity"]],
        "Crash type": L["type"].get(r["type"], f"Code {r['type']}"),
        "Location accuracy": "Junction point (crash placed on the junction)" if r["junction"] else "Exact point",
        "CBS junction code": r["junction"] or "", "CBS street code": r["street"] or "",
        "Day or night": L["daynight"].get(r["daynight"], ""), "CBS record ID": r["id"],
        "Source": "CBS public-use file 2020-2024 via data.gov.il; police-reported injury crashes only",
    }

def kml(name, recs):
    styles = "".join(f'<Style id="s{k}"><IconStyle><color>{c}</color><scale>0.8</scale><Icon><href>https://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle></Style>' for k, c in COLOR.items())
    pm = []
    for r in recs:
        d = record(r)
        ext = "".join(f'<Data name="{escape(k)}"><value>{escape(str(v))}</value></Data>' for k, v in d.items() if k not in ("Name", "Latitude", "Longitude"))
        pm.append(f'<Placemark><name>{escape(d["Name"])}</name><styleUrl>#s{r["severity"]}</styleUrl><ExtendedData>{ext}</ExtendedData><Point><coordinates>{r["lon"]},{r["lat"]},0</coordinates></Point></Placemark>')
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>{escape(name)}</name>{styles}{"".join(pm)}</Document></kml>\n'

OUT.mkdir(parents=True, exist_ok=True)
for f in OUT.glob("*"): f.unlink()
groups = [("fatal-severe", "Fatal and severe", [r for r in exact if r["severity"] in "12"]),
          ("light", "Light", [r for r in exact if r["severity"] == "3"])]
files = []
for slug, label, recs in groups:
    recs.sort(key=lambda r: (r["year"], r["id"]))
    parts = [recs[i:i + CHUNK] for i in range(0, len(recs), CHUNK)]
    for i, part in enumerate(parts, 1):
        base = f"geopulse-tel-aviv-{slug}-{i}-of-{len(parts)}"
        title = f"GeoPulse · Tel Aviv-Yafo · {label} injury crashes 2020-2024 · part {i} of {len(parts)}"
        with open(OUT / f"{base}.csv", "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=list(record(part[0]).keys())); w.writeheader(); w.writerows(record(r) for r in part)
        (OUT / f"{base}.kml").write_text(kml(title, part), encoding="utf-8")
        files.append({"base": base, "title": title, "rows": len(part), "severity": label})

with open(OUT / "geopulse-tel-aviv-approximate-locations-not-mapped.csv", "w", newline="", encoding="utf-8") as fh:
    w = csv.writer(fh)
    w.writerow(["CBS record ID", "Year", "Severity", "Location accuracy", "CBS street code", "Note"])
    for r in approx:
        w.writerow([r["id"], r["year"], SEV[r["severity"]], L["quality"].get(r["quality"], r["quality"]), r["street"] or "", "Approximate location: no coordinates, do not import into My Maps"])

manifest = {"built": meta["built"], "exact": len(exact), "approximate": len(approx), "total": len(rows), "files": files}
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))

# self-check: every exact record exported once, no file at the 2,000-row limit, approximate kept out
assert sum(f["rows"] for f in files) == len(exact) and all(f["rows"] < 2000 for f in files)
assert len(exact) + len(approx) == meta["totals"]["crashes"] if "crashes" in meta.get("totals", {}) else True
print(json.dumps({k: v for k, v in manifest.items() if k != "files"}), [(f["base"], f["rows"]) for f in files])
