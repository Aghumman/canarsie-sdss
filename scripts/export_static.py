import json
import requests

from pathlib import Path
from datetime import datetime, timezone

BASE_URL = "http://127.0.0.1:5001/api"

BASE_DIR = Path(__file__).resolve().parent.parent

OUTPUT_DIR = BASE_DIR / "docs" / "data"

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

exported_files = []


def export_data(endpoint, filename):

    response = requests.get(
        f"{BASE_URL}/{endpoint}",
        timeout=60
    )

    response.raise_for_status()

    data = response.json()

    output_path = OUTPUT_DIR / filename

    with output_path.open("w", encoding="utf-8") as f:

        json.dump(
            data,
            f,
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False
        )

    exported_files.append(filename)

    print(
        f"Exported: {filename} "
        f"({output_path.stat().st_size / 1024:.2f} KB)"
    )


# 1. Metadata

export_data("interventions", "interventions.json")
export_data("stakeholders", "stakeholders.json")
export_data("criteria", "criteria.json")
export_data("weights", "weights.json")


# 2. Intervention candidates and criteria

for intervention in ["A", "B", "C", "D", "E"]:

    export_data(
        f"candidates?intervention={intervention}",
        f"candidates_{intervention}.geojson"
    )

    export_data(
        f"candidate-criteria?intervention={intervention}",
        f"criteria_{intervention}.json"
    )


# 3. Consensus and integrated clusters

export_data("consensus", "consensus.geojson")
export_data("clusters", "clusters.geojson")


# 4. Contextual layers

for layer in [
    "boundary",
    "flooding",
    "gi",
    "catch_basins",
    "streets",
    "parks"
]:

    export_data(
        f"context/{layer}",
        f"context_{layer}.geojson"
    )


# 5. Export manifest

manifest = {
    "project": "Canarsie Flood Mitigation SDSS",
    "exported_at": datetime.now(timezone.utc).isoformat(),
    "analysis_crs": "EPSG:2263",
    "web_crs": "EPSG:4326",
    "file_count": len(exported_files),
    "files": exported_files
}

with (OUTPUT_DIR / "manifest.json").open(
    "w", encoding="utf-8"
) as f:

    json.dump(manifest, f, indent=2)


print("\n--- EXPORT SUMMARY ---")

print("Data files exported:", len(exported_files))

print("Manifest created: manifest.json")

print("Output directory:", OUTPUT_DIR)
