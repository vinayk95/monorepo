"""Refresh real NRCan/AFDC station, OSM amenity, and NRCan vehicle snapshots atomically."""
import argparse
import csv
import io
import json
import os
import pathlib
import urllib.parse
import urllib.request

BASE = pathlib.Path(__file__).resolve().parent.parent / 'data'
NRCAN_DATASET_URL = 'https://open.canada.ca/data/en/dataset/98f1a129-f628-4ce4-b24d-6f16bf24dd64'
NRCAN_BEV_CSV_URL = (
    'https://open.canada.ca/data/dataset/98f1a129-f628-4ce4-b24d-6f16bf24dd64/'
    'resource/026e45b4-eb63-451f-b34f-d9308ea3a3d9/download/'
    'my2012-2026-battery-electric-vehicles.csv'
)
AFDC_SOURCE_URL = 'https://afdc.energy.gov/stations/'
AFDC_API_URL = (
    'https://developer.nlr.gov/api/alt-fuel-stations/v1.json'
    '?country=CA&state=ON&fuel_type=ELEC&status=E&access=public&api_key={api_key}'
)
AMENITIES_QUERY = (
    '[out:json][timeout:90];area[name=Ontario][admin_level=4]->.ontario;'
    'nwr[amenity=charging_station](area.ontario)(42.8,-80.8,44,-78.8)->.chargers;'
    '(nwr(around.chargers:600)[amenity=restaurant];'
    'nwr(around.chargers:600)[amenity=cafe];'
    'nwr(around.chargers:600)[amenity=toilets];'
    'nwr(around.chargers:600)[highway=rest_area];);out center;'
)


def native_connectors(make, model, year):
    """Map Canadian BEV make, model, and year to native North American connectors."""
    m = model.lower()
    if make == 'Tesla':
        return ['nacs', 'tesla_supercharger', 'tesla_standard']
    if make in ('smart', 'smart EQ'):
        return ['type1']
    if make == 'Ford' and m.startswith('focus electric') and year <= 2016:
        return ['type1']
    if make == 'Mitsubishi' and 'i-miev' in m:
        return ['type1', 'chademo']
    if make == 'Kia' and m.startswith('soul ev') and year <= 2019:
        return ['type1', 'chademo']
    if make == 'Nissan' and m.startswith('leaf'):
        if year >= 2026:
            return ['type1', 'nacs', 'tesla_supercharger']
        return ['type1', 'chademo']
    if make == 'Hyundai':
        if (m.startswith('ioniq 5') and 'ioniq 5 n' not in m and year >= 2025) or (
            m.startswith('ioniq 9') and year >= 2026
        ):
            return ['nacs', 'tesla_supercharger', 'tesla_standard']
    if make == 'Kia':
        if (
            (m.startswith('ev6') and year >= 2025)
            or (m.startswith('ev9') and year >= 2026)
            or (m.startswith('ev4') and year >= 2026)
        ):
            return ['nacs', 'tesla_supercharger', 'tesla_standard']
    if make == 'Genesis' and year >= 2026 and (m.startswith('gv60') or 'gv70' in m):
        return ['nacs', 'tesla_supercharger', 'tesla_standard']
    if make == 'Rivian' and year >= 2026:
        return ['nacs', 'tesla_supercharger', 'tesla_standard']
    if make == 'Toyota' and year >= 2026 and (m.startswith('bz') or m.startswith('c-hr')):
        return ['nacs', 'tesla_supercharger', 'tesla_standard']
    if make == 'Subaru' and year >= 2026:
        return ['nacs', 'tesla_supercharger', 'tesla_standard']
    if make == 'Lexus' and year >= 2026:
        return ['nacs', 'tesla_supercharger', 'tesla_standard']
    return ['type1', 'type1_combo']


def normalize_make(raw_make):
    make = raw_make.strip()
    if make == 'smart EQ':
        return 'smart'
    return make


def parse_vehicles_csv(text, updated='2026-09-29'):
    reader = csv.DictReader(io.StringIO(text.lstrip('\ufeff')))
    vehicles = []
    for row in reader:
        try:
            year = int(row['Model year'].strip())
            rng = int(round(float(row['Range (km)'].strip())))
        except (KeyError, ValueError):
            continue
        make = normalize_make(row['Make'])
        model = ' '.join(row['Model'].strip().split())
        if not make or not model or rng <= 0:
            continue
        entry = {
            'make': make,
            'year': year,
            'model': model,
            'range': rng,
            'connectors': native_connectors(make, model, year),
        }
        try:
            kwh = round(float(row['Combined (kWh/100 km)'].strip()), 1)
            if kwh > 0:
                entry['kwhPer100'] = kwh
        except (KeyError, ValueError):
            pass
        vehicles.append(entry)
    vehicles.sort(key=lambda v: (v['make'].lower(), -v['year'], v['model'].lower()))
    return {
        'source': 'Natural Resources Canada (NRCan) Fuel Consumption Ratings, Battery-Electric Vehicles 2012-2026',
        'sourceUrl': NRCAN_DATASET_URL,
        'updated': updated,
        'vehicles': vehicles,
    }


def parse_afdc_stations(raw_data):
    stations = []
    latest_date = ''
    for s in raw_data.get('fuel_stations') or []:
        lat = s.get('latitude')
        lon = s.get('longitude')
        if lat is None or lon is None:
            continue
        units = s.get('ev_charging_units') or []
        powers = {}
        ports = {}
        for u in units:
            lvl = u.get('charging_level')
            for ck, info in (u.get('connectors') or {}).items():
                cnt = info.get('port_count') or 0
                kw = info.get('power_kw')
                if cnt <= 0:
                    continue
                if ck == 'TESLA':
                    keys = ['tesla_supercharger', 'nacs'] if lvl == 'dc_fast' else ['tesla_standard', 'nacs']
                elif ck == 'J1772':
                    keys = ['type1']
                elif ck == 'J1772COMBO':
                    keys = ['type1_combo']
                elif ck == 'CHADEMO':
                    keys = ['chademo']
                else:
                    continue
                for k in keys:
                    ports[k] = ports.get(k, 0) + cnt
                    if kw and kw > 0:
                        powers[k] = round(max(powers.get(k, 0), float(kw)), 1)

        if not ports:
            for ck in s.get('ev_connector_types') or []:
                if ck == 'J1772':
                    ports['type1'] = s.get('ev_level2_evse_num') or 1
                elif ck == 'J1772COMBO':
                    ports['type1_combo'] = s.get('ev_dc_fast_num') or 1
                elif ck == 'CHADEMO':
                    ports['chademo'] = s.get('ev_dc_fast_num') or 1
                elif ck == 'TESLA':
                    k = 'tesla_supercharger' if (s.get('ev_dc_fast_num') or 0) > 0 else 'tesla_standard'
                    cnt = s.get('ev_dc_fast_num') or s.get('ev_level2_evse_num') or 1
                    ports[k] = cnt
                    ports['nacs'] = cnt

        updated = (s.get('date_last_confirmed') or (s.get('updated_at') or '')[:10])[:10]
        if updated > latest_date:
            latest_date = updated

        record = {
            'id': f"afdc/{s['id']}",
            'p': [round(float(lat), 6), round(float(lon), 6)],
            'n': (s.get('station_name') or s.get('ev_network') or 'Charging station').strip(),
            'net': (s.get('ev_network') or '').strip(),
            'addr': (s.get('street_address') or '').strip(),
            'city': (s.get('city') or '').strip(),
            'hrs': ' '.join((s.get('access_days_time') or '').split()),
            'acc': (s.get('groups_with_access_code') or 'Public').strip(),
            'c': sorted(ports.keys()),
            'kw': powers,
            'pts': ports,
            'upd': updated,
        }
        if s.get('restricted_access'):
            record['res'] = True
        if s.get('ev_workplace_charging'):
            record['wp'] = True
        if s.get('ev_pricing'):
            record['fee'] = ' '.join(str(s['ev_pricing']).split())
        stations.append(record)

    return {
        'source': 'NRCan / AFDC Alternative Fuel Stations (Ontario Public EV)',
        'sourceUrl': AFDC_SOURCE_URL,
        'updated': latest_date,
        'stations': stations,
    }


def write_json_atomic(path, payload):
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(payload, separators=(',', ':')))
    tmp.replace(path)


def refresh_stations(stations_json=None):
    if stations_json:
        raw = json.loads(pathlib.Path(stations_json).read_text(encoding='utf-8'))
    else:
        api_key = os.environ.get('NREL_API_KEY', 'DEMO_KEY')
        req = urllib.request.Request(
            AFDC_API_URL.format(api_key=urllib.parse.quote(api_key)),
            headers={'User-Agent': 'OntarioChargePreview/1.0'},
        )
        with urllib.request.urlopen(req, timeout=120) as response:
            raw = json.load(response)
    payload = parse_afdc_stations(raw)
    if len(payload['stations']) < 500:
        raise RuntimeError('Incomplete AFDC response; preserving previous stations snapshot')
    write_json_atomic(BASE / 'stations.json', payload)
    print('stations.json', len(payload['stations']), 'source records')


def refresh_amenities():
    req = urllib.request.Request(
        'https://overpass-api.de/api/interpreter',
        data=urllib.parse.urlencode({'data': AMENITIES_QUERY}).encode(),
        headers={'User-Agent': 'OntarioChargePreview/1.0'},
    )
    with urllib.request.urlopen(req, timeout=120) as response:
        data = json.load(response)
    if not data.get('elements') or data.get('remark'):
        raise RuntimeError('Incomplete Overpass response; preserving previous amenities snapshot')
    for element in data['elements']:
        for key in ('user', 'uid', 'changeset'):
            element.pop(key, None)
    write_json_atomic(BASE / 'amenities.json', data)
    print('amenities.json', len(data['elements']), 'source records')


def refresh_vehicles(csv_path=None):
    if csv_path:
        text = pathlib.Path(csv_path).read_text(encoding='utf-8-sig')
    else:
        req = urllib.request.Request(NRCAN_BEV_CSV_URL, headers={'User-Agent': 'OntarioChargePreview/1.0'})
        with urllib.request.urlopen(req, timeout=120) as response:
            text = response.read().decode('utf-8-sig')
    payload = parse_vehicles_csv(text)
    if len(payload['vehicles']) < 100:
        raise RuntimeError('Incomplete NRCan CSV; preserving previous vehicles snapshot')
    write_json_atomic(BASE / 'vehicles.json', payload)
    print('vehicles.json', len(payload['vehicles']), 'source records')


def main():
    parser = argparse.ArgumentParser(description='Refresh Ontario Charge station, amenity, and vehicle snapshots.')
    parser.add_argument('--stations-only', action='store_true', help='Only rebuild data/stations.json')
    parser.add_argument('--stations-json', help='Local AFDC JSON path to parse instead of downloading')
    parser.add_argument('--vehicles-only', action='store_true', help='Only rebuild data/vehicles.json')
    parser.add_argument('--vehicles-csv', help='Local NRCan BEV CSV path to parse instead of downloading')
    parser.add_argument('--amenities-only', action='store_true', help='Only refresh data/amenities.json')
    args = parser.parse_args()
    if args.stations_only:
        refresh_stations(args.stations_json)
    elif args.vehicles_only:
        refresh_vehicles(args.vehicles_csv)
    elif args.amenities_only:
        refresh_amenities()
    else:
        refresh_stations(args.stations_json)
        refresh_vehicles(args.vehicles_csv)
        refresh_amenities()


if __name__ == '__main__':
    main()
