import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  sockets,
  vehicles,
  normalize,
  parsePowerKw,
  compatible,
  power,
  isFastFor,
  distance,
  remaining,
  feeSummary,
  matchesFilters,
  estimateChargeMinutes,
  routeProgress,
  planTrip,
  googlePlaceUrl,
  googleNearbyUrl,
  googleRouteUrl,
} from '../engine.mjs';

const rawStations = JSON.parse(fs.readFileSync(new URL('../data/stations.json', import.meta.url)));
const stationList = rawStations.stations || rawStations.elements;
assert.ok(stationList.length >= 2000, 'Expected Ontario AFDC public station snapshot');
const stations = stationList.map(normalize).filter(Boolean);
assert.equal(stations.length, stationList.length);
assert.ok(stations.every(s => s.point.every(Number.isFinite)));

const niagaraStations = stations.filter(s => distance([43.0896, -79.0849], s.point) <= 15);
assert.ok(niagaraStations.filter(s => compatible(s, vehicles[0])).length >= 20, 'Expected Bolt-compatible stations in Niagara');
assert.ok(niagaraStations.filter(s => isFastFor(s, vehicles[0])).length >= 5, 'Expected DC fast stations in Niagara');

const catalog = JSON.parse(fs.readFileSync(new URL('../data/vehicles.json', import.meta.url)));
assert.ok(catalog.vehicles.length >= 1000, 'Expected full NRCan BEV catalog');
assert.ok(catalog.vehicles.every(v =>
  v.make &&
  Number.isInteger(v.year) &&
  v.model &&
  Number.isFinite(v.range) &&
  v.range > 0 &&
  Array.isArray(v.connectors) &&
  v.connectors.length > 0 &&
  v.connectors.every(k => k in sockets)
));

// Unitless, W, kW, and semicolon-separated power parsing
assert.equal(parsePowerKw('7.2'), 7.2);
assert.equal(parsePowerKw('150'), 150);
assert.equal(parsePowerKw('50000 W'), 50);
assert.equal(parsePowerKw('19.2 kW;19.2 kW;62.5 kW'), 62.5);
assert.equal(parsePowerKw('unknown'), null);

const makeOsm = tags => normalize({ type: 'node', id: 1, lat: 43, lon: -80, tags });
assert.equal(compatible(makeOsm({ 'socket:type1': '0' }), vehicles[0]), false);
assert.equal(compatible(makeOsm({ 'socket:type1': 'yes', access: 'private' }), vehicles[0]), false);
assert.equal(compatible(makeOsm({ 'socket:chademo': '1' }), vehicles[0]), false);
assert.equal(compatible(makeOsm({ 'socket:chademo': '1' }), vehicles[1]), true);
assert.equal(compatible(makeOsm({ 'socket:type1_cable': '2' }), vehicles[0]), true);
assert.equal(power(makeOsm({ 'socket:type1_combo': '1', 'socket:type1_combo:output': '50000 W' }), vehicles[0]), 50);
assert.equal(power(makeOsm({ 'socket:type1': '2', 'socket:type1:output': '7.68' }), vehicles[0]), 7.68);
assert.equal(power(makeOsm({ 'socket:type1_cable': '1', 'socket:type1_cable:output': '7.2 kW' }), vehicles[0]), 7.2);
assert.equal(power(makeOsm({ 'socket:type1': '2', 'socket:type1:output': 'unknown' }), vehicles[0]), 0);
assert.equal(remaining(50, 100, 200), 0);
assert.equal(distance([43, -80], [43, -80]), 0);

// Pricing & filters
const freeStation = makeOsm({ 'socket:type1': '2', fee: 'no', 'parking:fee': 'no', access: 'yes' });
const freeWithPaidParking = makeOsm({ 'socket:type1': '2', fee: 'no', 'parking:fee': 'yes', access: 'permissive' });
const paidWithRate = makeOsm({ 'socket:type1': '2', fee: 'yes', charge: '1.50 CAD / hour', access: 'permissive' });
const perSocketRate = makeOsm({ 'socket:type1': '1', 'socket:type1:charge': '1.50 CAD / hour', 'socket:type1_combo': '1', 'socket:type1_combo:charge': '20 CAD / hour', fee: 'yes' });
assert.equal(freeStation.isFree, true);
assert.equal(freeWithPaidParking.isFree, false);
assert.equal(feeSummary(freeStation), 'Free charging');
assert.equal(feeSummary(freeWithPaidParking), 'Free charging · paid parking');
assert.equal(feeSummary(paidWithRate), '1.50 CAD / hour');
assert.equal(feeSummary(perSocketRate), 'J1772: 1.50 CAD / hour · CCS1: 20 CAD / hour');
assert.equal(matchesFilters(freeStation, vehicles[0], { compatibleOnly: true, freeOnly: true, publicOnly: true }), true);
assert.equal(matchesFilters(freeWithPaidParking, vehicles[0], { compatibleOnly: true, freeOnly: true }), false);

// Vehicle catalog connector rules
const tesla = catalog.vehicles.find(v => v.make === 'Tesla' && v.year === 2026);
assert.ok(tesla && tesla.kwhPer100 > 0);
assert.equal(compatible(makeOsm({ 'socket:nacs': 'yes' }), tesla), true);
assert.equal(compatible(makeOsm({ 'socket:tesla_standard': '2' }), tesla), true);
assert.equal(compatible(makeOsm({ 'socket:type1_combo': '1' }), tesla), false);

const leaf2025 = catalog.vehicles.find(v => v.make === 'Nissan' && v.year === 2025 && v.model.startsWith('LEAF'));
const leaf2026 = catalog.vehicles.find(v => v.make === 'Nissan' && v.year === 2026 && v.model.startsWith('LEAF'));
const smartEv = catalog.vehicles.find(v => v.make === 'smart');
assert.ok(leaf2025 && leaf2025.connectors.includes('chademo'));
assert.ok(leaf2026 && leaf2026.connectors.includes('nacs') && leaf2026.connectors.includes('type1'));
assert.ok(smartEv && smartEv.connectors.length === 1 && smartEv.connectors[0] === 'type1');

// Charge time estimate & route progress
assert.ok(estimateChargeMinutes(30, vehicles[0], 100) > 5);
assert.equal(estimateChargeMinutes(30, vehicles[0], 0), null);
const prog = routeProgress([43.3, -79.8], [[-80.5, 43.45], [-79.8, 43.3], [-79.08, 43.09]]);
assert.ok(prog && prog.offRouteKm < 1 && prog.alongKm > 50);

// Pure planTrip() tests using deterministic synthetic road network (1.15x straight-line distance)
const mockRouteFn = async points => {
  const legs = [];
  const coords = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dMeters = distance(a, b) * 1150;
    legs.push({ distance: dMeters, duration: (dMeters / 1000 / 85) * 3600 });
    total += dMeters;
    for (let t = 0; t <= 10; t++) {
      coords.push([a[1] + ((b[1] - a[1]) * t) / 10, a[0] + ((b[0] - a[0]) * t) / 10]);
    }
  }
  return { distance: total, duration: (total / 1000 / 85) * 3600, legs, geometry: { type: 'LineString', coordinates: coords } };
};
let tableCalls = 0;
const mockTableFn = async points => {
  tableCalls++;
  return points.map(a => points.map(b => distance(a, b) * 1150));
};

const kitchener = [43.4516, -80.4925];
const niagara = [43.0896, -79.0849];

// 1. Narrow-margin direct trip (60% battery, Bolt EV 334 km range, 15% reserve)
const directPlan = await planTrip({
  origin: kitchener,
  destination: niagara,
  vehicle: vehicles[0],
  stations,
  startBattery: 60,
  range: 334,
  reserve: 15,
  routeFn: mockRouteFn,
  tableFn: mockTableFn,
});
assert.equal(directPlan.stops.length, 0);
assert.ok(directPlan.warnings.some(w => w.includes('Narrow margin')), 'Expected narrow-margin warning on tight 60% trip');

// 2. One-stop trip (45% battery) uses batched tableFn, picks DC fast charger, sets adaptive charge target < 80%, and provides backup
tableCalls = 0;
const oneStopPlan = await planTrip({
  origin: kitchener,
  destination: niagara,
  vehicle: vehicles[0],
  stations,
  startBattery: 45,
  range: 334,
  reserve: 15,
  routeFn: mockRouteFn,
  tableFn: mockTableFn,
});
assert.equal(oneStopPlan.stops.length, 1);
assert.equal(tableCalls, 1, 'Expected single batched table call per stop');
assert.ok(oneStopPlan.stops[0].kw >= 50, `Expected DC fast charger, got ${oneStopPlan.stops[0].kw} kW`);
assert.ok(oneStopPlan.stops[0].target < 80, `Expected adaptive target < 80%, got ${oneStopPlan.stops[0].target}%`);
assert.ok(oneStopPlan.stops[0].estMinutes > 0, 'Expected charging duration estimate');
assert.ok(oneStopPlan.stops[0].backup, 'Expected backup nearby station');
assert.ok(oneStopPlan.stops[0].reason.includes('DC fast'));

// 3. Round trip (60% battery -> needs charging to return to Kitchener)
const roundPlan = await planTrip({
  origin: kitchener,
  destination: niagara,
  vehicle: vehicles[0],
  stations,
  startBattery: 60,
  range: 334,
  reserve: 15,
  roundTrip: true,
  routeFn: mockRouteFn,
  tableFn: mockTableFn,
});
assert.equal(roundPlan.roundTrip, true);
assert.ok(roundPlan.stops.length >= 1, 'Expected at least 1 charging stop for round trip');
assert.ok(roundPlan.finalBattery >= 14.5, 'Expected return arrival above reserve');

// Google Maps URL builders
assert.equal(
  googlePlaceUrl('Tim Hortons', [43.45, -80.49]),
  'https://www.google.com/maps/search/Tim%20Hortons/@43.45,-80.49,17z'
);
assert.equal(
  googlePlaceUrl('', [43.45, -80.49]),
  'https://www.google.com/maps/search/?api=1&query=43.45,-80.49'
);
assert.equal(
  googleNearbyUrl('coffee', [43.45, -80.49]),
  'https://www.google.com/maps/search/coffee/@43.45,-80.49,16z'
);
assert.equal(
  googleRouteUrl([43.45, -80.49], [{ segment: 'Outbound', station: { point: [43.39, -80.32] } }], [43.09, -79.08]),
  'https://www.google.com/maps/dir/?api=1&origin=43.45%2C-80.49&destination=43.09%2C-79.08&travelmode=driving&waypoints=43.39%2C-80.32'
);

const routeFixture = JSON.parse(fs.readFileSync(new URL('./route-check.json', import.meta.url)));
assert.equal(routeFixture.code, 'Ok');
assert.ok(routeFixture.routes[0].distance > 100000);

console.log('PASS: AFDC/OSM parsing, NRCan catalog, pricing/filters, batched planTrip, adaptive targets, round-trip, and Google links');
console.log(
  `${stations.length} ON stations (${stations.filter(s => s.isFast).length} DC fast); ` +
  `${catalog.vehicles.length} NRCan models; ` +
  `1-stop sample: ${oneStopPlan.stops[0].station.name} (${oneStopPlan.stops[0].kw} kW, target ${oneStopPlan.stops[0].target}%, ~${oneStopPlan.stops[0].estMinutes} min)`
);
