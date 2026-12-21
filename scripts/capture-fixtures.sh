#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${NHTSA_BASE_URL:-https://vpic.nhtsa.dot.gov/api/vehicles}"
OUT_DIR="$(cd "$(dirname "$0")/.." && pwd)/test/fixtures/nhtsa"
mkdir -p "$OUT_DIR"

fetch() {
  curl --silent --show-error --fail --location --max-time 60 --retry 3 "$1" --output "$2"
  echo "captured $(basename "$2") ($(wc -c <"$2" | tr -d ' ') bytes)"
}

fetch "$BASE_URL/getallmakes?format=XML" "$OUT_DIR/makes.full.xml"
gzip -9 -f "$OUT_DIR/makes.full.xml"

fetch "$BASE_URL/GetVehicleTypesForMakeId/440?format=xml" "$OUT_DIR/vehicle-types.440.many.xml"
fetch "$BASE_URL/GetVehicleTypesForMakeId/474?format=xml" "$OUT_DIR/vehicle-types.474.many.xml"
fetch "$BASE_URL/GetVehicleTypesForMakeId/12858?format=xml" "$OUT_DIR/vehicle-types.12858.single.xml"
fetch "$BASE_URL/GetVehicleTypesForMakeId/99999999?format=xml" "$OUT_DIR/vehicle-types.99999999.empty.xml"

echo "fixtures written to $OUT_DIR"
