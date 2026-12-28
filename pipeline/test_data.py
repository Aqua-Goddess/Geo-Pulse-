"""Reconciliation tests: the app's data must match the verified project records. Run after build_data.py:
    ../geopulse/.venv/bin/python pipeline/test_data.py"""
import json
from collections import Counter
from pathlib import Path
D = Path(__file__).resolve().parents[1] / "public" / "data" / "v1"
recs = json.loads((D / "records.json").read_text()); meta = json.loads((D / "meta.json").read_text())
K = recs["keys"]; rows = [dict(zip(K, r)) for r in recs["rows"]]
checks = {
    "Tel Aviv crashes 2020-2024 = 4,947 (audit)": len(rows) == 4947,
    "fatal / severe / light = 82 / 960 / 3,905": Counter(r["severity"] for r in rows) == Counter({"3": 3905, "2": 960, "1": 82}),
    "location quality exact / road centre / settlement = 4,170 / 757 / 20": Counter(r["quality"] for r in rows) == Counter({"1": 4170, "3": 757, "2": 20}),
    "only exact records have coordinates": all((r["lat"] is not None) == (r["quality"] == "1") for r in rows),
    "all coordinates inside Tel Aviv box": all(32.02 <= r["lat"] <= 32.15 and 34.73 <= r["lon"] <= 34.86 for r in rows if r["lat"] is not None),
    "each junction code has one coordinate (T7)": meta["junctions"]["withMoreThanOneCoordinate"] == 0,
    "2024 national totals reconcile with CBS (8,315; 405)": meta["reconciliation"]["2024"]["status"] == "reconciled",
    "light-injury series 2021 = 1,124 and 2024 = 384": sum(r["year"] == 2021 and r["severity"] == "3" for r in rows) == 1124 and sum(r["year"] == 2024 and r["severity"] == "3" for r in rows) == 384,
    "unique record ids": len({r["id"] for r in rows}) == len(rows),
}
for k, v in checks.items(): print("PASS" if v else "FAIL", k)
assert all(checks.values()), "data reconciliation failed"
