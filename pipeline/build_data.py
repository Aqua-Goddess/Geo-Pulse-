"""GeoPulse data pipeline (Stage 1). Reproduce:
    ../geopulse/.venv/bin/python pipeline/build_data.py
Reads the preserved CBS public-use files (../geopulse/data/raw/cbs_puf, fetched via data.gov.il API),
keeps Tel Aviv-Yafo (city code 5000), decodes codes with the CBS codebook 2024 (English labels below),
converts exact ITM coordinates with pyproj (EPSG:2039 -> EPSG:4326) and writes public/data/v1/."""
import csv, hashlib, json, sys
from collections import Counter
from datetime import date
from pathlib import Path
from pyproj import Transformer

APP = Path(__file__).resolve().parents[1]
RAW = APP.parent / "geopulse" / "data" / "raw" / "cbs_puf"
OUT = APP / "public" / "data" / "v1"
YEARS = [2020, 2021, 2022, 2023, 2024]
RESOURCES = {2020: "70a93f04-2ffe-4b02-a062-a818600a5b67", 2021: "6957e7c2-6d68-4332-bbc8-2ee8d5ba6bd6", 2022: "ede3f02a-f9aa-4a6f-9eca-4c11a06f0043",
             2023: "ae0f1679-139f-4e69-a869-a60d5d76518b", 2024: "05d14adb-fe54-49f7-b7ce-f30348e2d959"}
CITY = "5000"

# English labels translated from CBS codebook 2024 (codebook_2024.xlsx); unknown codes become "Code n".
LABELS = {
    "severity": {"1": "Fatal", "2": "Severe", "3": "Light"},
    "type": {"1": "Pedestrian hit", "2": "Front-to-side collision", "3": "Front-to-rear collision", "4": "Side-to-side collision", "5": "Head-on collision",
             "6": "Collision with vehicle stopped (not parked)", "7": "Collision with parked vehicle", "8": "Collision with fixed object", "9": "Ran off road or onto pavement",
             "10": "Rollover", "11": "Skid", "12": "Passenger injured inside vehicle", "13": "Fall from moving vehicle", "14": "Fire", "15": "Other",
             "17": "Rear-to-front collision", "18": "Rear-to-side collision", "19": "Collision with animal", "20": "Hit by vehicle load"},
    "road": {"1": "Urban, at junction", "2": "Urban, not at junction", "3": "Non-urban, at junction", "4": "Non-urban, not at junction"},
    "daynight": {"1": "Day", "5": "Night"},
    "dow": {"1": "Sun", "2": "Mon", "3": "Tue", "4": "Wed", "5": "Thu", "6": "Fri", "7": "Sat"},
    "lighting": {"1": "Normal daylight", "2": "Limited visibility (weather)", "3": "Night, lighting on", "4": "Lighting faulty or off", "5": "Night, no lighting",
                 "6": "Night, unknown", "7": "Night, lit, limited visibility", "8": "Night, faulty lighting, limited visibility", "9": "Night, unlit, limited visibility", "10": "Twilight"},
    "weather": {"1": "Clear", "2": "Rain", "3": "Heatwave", "4": "Fog", "5": "Other", "9": "Unknown"},
    "surface": {"1": "Dry", "2": "Wet", "3": "Fuel on road", "4": "Mud", "5": "Sand or gravel", "6": "Other", "9": "Unknown"},
    "speed": {"0": "Unknown", "1": "Up to 50 km/h", "2": "60 km/h", "3": "70 km/h", "4": "80 km/h", "5": "90 km/h", "6": "100 km/h", "7": "110 km/h"},
    "quality": {"1": "Exact", "2": "Settlement centre", "3": "Road centre", "4": "Kilometre centre", "9": "Not geocoded"},
}
FIELDS = {"severity": "HUMRAT_TEUNA", "type": "SUG_TEUNA", "road": "SUG_DEREH", "daynight": "YOM_LAYLA", "dow": "YOM_BASHAVUA",
          "lighting": "TEURA", "weather": "MEZEG_AVIR", "surface": "PNE_KVISH", "speed": "MEHIRUT_MUTERET", "quality": "STATUS_IGUN"}
val = lambda v: "" if v in (None, "", "None") else str(v)

def main():
    tr = Transformer.from_crs("EPSG:2039", "EPSG:4326", always_xy=True)
    records, national, files = [], {}, {}
    for y in YEARS:
        p = RAW / f"data_{y}.csv"
        files[y] = {"file": p.name, "sha256": hashlib.sha256(p.read_bytes()).hexdigest(), "resource_id": RESOURCES[y]}
        rows = list(csv.DictReader(open(p, encoding="utf-8")))
        ids = [r["pk_teuna_fikt"] for r in rows]
        assert len(ids) == len(set(ids)), f"duplicate ids in {y}"
        assert all(r["SHNAT_TEUNA"] == str(y) for r in rows), f"year field mismatch in {y}"
        national[y] = {"crashes": len(rows), "fatal": sum(r["HUMRAT_TEUNA"] == "1" for r in rows)}
        for r in rows:
            if r["SEMEL_YISHUV"] != CITY:
                continue
            rec = {"id": r["pk_teuna_fikt"], "year": y, "month": int(r["HODESH_TEUNA"])}
            for k, f in FIELDS.items():
                code = val(r[f]); rec[k] = code
            j, s = val(r["ZOMET_IRONI"]), val(r["REHOV1"])
            rec["junction"] = j if j not in ("", "0") else None
            rec["street"] = s if s not in ("", "0") else None
            if rec["quality"] == "1":
                lon, lat = tr.transform(float(r["X"]), float(r["Y"]))
                rec["lat"], rec["lon"] = round(lat, 6), round(lon, 6)
            else:
                rec["lat"] = rec["lon"] = None  # approximate or unknown: never given a map position
            records.append(rec)

    # junction locations: CBS places all exact crashes of one junction code on one coordinate (feasibility test T7)
    jpos = {}
    for r in records:
        if r["junction"] and r["lat"] is not None:
            jpos.setdefault(r["junction"], set()).add((r["lat"], r["lon"]))
    multi = {k: v for k, v in jpos.items() if len(v) > 1}
    published = {2024: {"crashes": 8315, "fatal": 405}, 2023: {"fatal": 338}}
    recon = {}
    for y in YEARS:
        p = published.get(y, {})
        status = "reconciled" if {"crashes", "fatal"} <= set(p) else ("partly reconciled (fatal crashes only)" if p else "not yet reconciled")
        if any(national[y][k] != v for k, v in p.items()): status = "MISMATCH"
        recon[y] = {"calculated": national[y], "published": p, "status": status}
    q = Counter(r["quality"] for r in records)
    sev = Counter(r["severity"] for r in records)
    meta = {
        "dataVersion": "v1", "built": date.today().isoformat(), "city": "Tel Aviv-Yafo", "cityCode": CITY, "years": YEARS,
        "source": {"name": "Road accidents with casualties 2020–2024, public-use file", "publisher": "Central Bureau of Statistics (CBS)",
                   "dataset": "https://data.gov.il/dataset/2023-puf", "fetched": "2026-12-28", "files": files},
        "totals": {"crashes": len(records), "bySeverity": {LABELS["severity"][k]: v for k, v in sorted(sev.items())},
                   "byQuality": {LABELS["quality"].get(k, f"Code {k}"): v for k, v in sorted(q.items())}},
        "junctions": {"withExactPoints": len(jpos), "withMoreThanOneCoordinate": len(multi)},
        "reconciliation": recon,
        "labels": LABELS,
        "notes": {
            "lightInjuryDecline": "Recorded light-injury crashes in Tel Aviv-Yafo fell from 1,124 (2021) to 384 (2024) while fatal and severe crashes did not. The cause is not known.",
            "timeField": "The CBS time field is not used: its coding is not documented.",
            "streets": "Street codes identify whole streets, not road segments; street names are not in the CBS file.",
            "junctionPoints": "Crashes with a junction code are placed by CBS on the junction coordinate, not the exact crash position.",
        },
    }
    OUT.mkdir(parents=True, exist_ok=True)
    keys = ["id", "year", "month", "severity", "type", "road", "daynight", "dow", "lighting", "weather", "surface", "speed", "quality", "junction", "street", "lat", "lon"]
    (OUT / "records.json").write_text(json.dumps({"keys": keys, "rows": [[r[k] for k in keys] for r in records]}, separators=(",", ":")), encoding="utf-8")
    (OUT / "meta.json").write_text(json.dumps(meta, indent=1, ensure_ascii=False), encoding="utf-8")
    return records, meta

if __name__ == "__main__":
    recs, meta = main()
    print("records", len(recs), meta["totals"], meta["junctions"], {y: v["status"] for y, v in meta["reconciliation"].items()})
