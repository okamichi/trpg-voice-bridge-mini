"""Build the shipped catalog from Irodori-TTS docs/tags.csv (MIT)."""
import argparse
import csv
import json
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("csv", type=Path)
args = parser.parse_args()
tiers = {"1": [], "2": []}
with args.csv.open(encoding="utf-8-sig", newline="") as source:
    for row in csv.DictReader(source):
        if row["tier"] in tiers:
            tiers[row["tier"]].append(row["tag"])
        elif row["tier"] != "3":
            raise ValueError(f"Unknown tier: {row['tier']}")
if not all(tiers.values()):
    raise ValueError("Both frequency tiers must be present")
out = Path(__file__).resolve().parents[1] / "src" / "irodori-v5-tags.json"
out.write_text(json.dumps(tiers, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
