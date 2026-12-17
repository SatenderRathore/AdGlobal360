#!/usr/bin/env bash
# Captures real NHTSA vPIC responses into test/fixtures so unit tests run against
# genuine payloads without touching the network. Re-run to detect upstream drift:
#   npm run fixtures:capture && git diff --stat test/fixtures
set -euo pipefail

BASE_URL="${NHTSA_BASE_URL:-https://vpic.nhtsa.dot.gov/api/vehicles}"
OUT_DIR="$(cd "$(dirname "$0")/.." && pwd)/test/fixtures/nhtsa"
mkdir -p "$OUT_DIR"

fetch() { # <url> <output-file>
  curl --silent --show-error --fail --location --max-time 60 --retry 3 "$1" --output "$2"
  echo "captured $(basename "$2") ($(wc -c <"$2" | tr -d ' ') bytes)"
}

# Full makes list (~1.2 MB), stored gzipped (~10x smaller in git).
fetch "$BASE_URL/getallmakes?format=XML" "$OUT_DIR/makes.full.xml"
gzip -9 -f "$OUT_DIR/makes.full.xml"

# Vehicle types: several real shapes the parser must handle.
fetch "$BASE_URL/GetVehicleTypesForMakeId/440?format=xml" "$OUT_DIR/vehicle-types.440.many.xml"           # 2 types
fetch "$BASE_URL/GetVehicleTypesForMakeId/474?format=xml" "$OUT_DIR/vehicle-types.474.many.xml"           # several types
fetch "$BASE_URL/GetVehicleTypesForMakeId/12858?format=xml" "$OUT_DIR/vehicle-types.12858.single.xml"     # 1 type (array-collapse trap)
fetch "$BASE_URL/GetVehicleTypesForMakeId/99999999?format=xml" "$OUT_DIR/vehicle-types.99999999.empty.xml" # 0 types, <Results />

echo "fixtures written to $OUT_DIR"
