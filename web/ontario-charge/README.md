# Current, Ontario EV planner

Buildless static web application for planning EV charging stops across Ontario. No account or backend credentials are required.

## Layout

- `index.html`, `style.css`, `app.js`, `engine.mjs`: static web app entry point, UI, and pure routing/filtering engine
- `data/`: NRCan/AFDC Ontario public station snapshot (`stations.json`), NRCan 2012 to 2026 BEV catalog (`vehicles.json`), and OSM nearby-place snapshot (`amenities.json`)
- `vendor/`: bundled Leaflet script and stylesheet
- `scripts/RefreshData.py`: manual NRCan/AFDC, NRCan BEV, and Overpass snapshot refresher
- `tests/`: Node test suite (`test_engine.mjs`) and saved OSRM route fixture (`route-check.json`)

## Preview

Run a local static server from this project directory:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open http://127.0.0.1:8765. Any static HTTPS host can serve the root web assets, `data/`, and `vendor/`.

## Capabilities

- **Ontario public station coverage**: 4,384 NRCan/AFDC public stations across Ontario (666 DC fast chargers at 50+ kW, 3,885 with recorded kW output, street addresses, operating hours, port counts, network names, pricing, and workplace/restricted flags).
- **Full Canadian EV catalog**: 1,250 Natural Resources Canada (NRCan) 2012 to 2026 BEV trims across 35 makes with official rated range and combined `kWh/100 km`, plus dynamic Make, Year, and Model selectors.
- **Adaptive trip planning (`planTrip` in `engine.mjs`)**:
  - Evaluates candidate stops with a single batched OSRM distance-matrix request per step instead of sequential per-candidate routing calls.
  - Prioritizes DC fast chargers (50+ kW), lower road detour, and unrestricted public access.
  - Calculates adaptive charging targets (minimum charge needed for the next leg plus 5% buffer) and estimated charging time when station kW and vehicle consumption are recorded.
  - Flags narrow-margin legs when a 10% drop in effective range drops arrival battery below reserve.
  - Supports Ontario driving-condition presets (Mild 80%, Highway 70%, Winter 60%), round-trip planning, nearest backup charger per stop, stop selection explanations, and one-click multi-stop Google Maps handoff.
- **Map and station explorer**: Canvas-rendered Leaflet map separating DC fast, Level 2, restricted/other, and numbered planned-stop markers; filters for compatible connectors, DC fast (50+ kW), free charging (excluding paid parking), and public access; route-ordered station list when a route is active; Google Maps nearby place and category links; mobile Planner / Map view toggle.

## Data and limitations

- NRCan / AFDC Alternative Fuel Stations (Ontario public EV): https://afdc.energy.gov/stations/
- NRCan Fuel Consumption Ratings (Battery-Electric Vehicles 2012 to 2026): https://open.canada.ca/data/en/dataset/98f1a129-f628-4ce4-b24d-6f16bf24dd64
- OpenStreetMap contributors / ODbL (map tiles, Nominatim, corridor amenities): https://www.openstreetmap.org/copyright
- OSRM: https://project-osrm.org/docs/v5.24.0/api/

Station records are a downloaded snapshot, not live stall occupancy. Vehicle ranges and `kWh/100 km` come from NRCan; because NRCan does not publish plug types, native connectors are mapped by North American OEM specifications by make, model, and year. Drivers on 2025 to 2026 CCS-to-NACS transition models should verify their port.

Estimated charging durations derive from NRCan combined energy consumption and recorded station kW with a conservative DC taper assumption. Actual charge curves, battery temperature, elevation, wind, and live traffic are not modeled.

## Verification

Run the test suite and syntax checks from this directory:

```sh
node tests/test_engine.mjs
node --check app.js
node --check engine.mjs
python3 -B -m py_compile scripts/RefreshData.py
```

Refresh snapshots manually with `python3 scripts/RefreshData.py` (or `--stations-only`, `--vehicles-only`, `--amenities-only`). Failed or partial responses preserve the previous files.
