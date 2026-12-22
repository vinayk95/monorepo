import {
  sockets,
  vehicles as fallbackVehicles,
  distance,
  normalize,
  compatible,
  power,
  isFastFor,
  feeSummary,
  matchesFilters,
  routeProgress,
  planTrip,
  googlePlaceUrl,
  googleNearbyUrl,
  googleRouteUrl,
} from './engine.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[c]));

const cities = {
  Kitchener: [43.4516, -80.4925],
  Waterloo: [43.4643, -80.5204],
  Toronto: [43.6532, -79.3832],
  'Niagara Falls': [43.0896, -79.0849],
  London: [42.9849, -81.2453],
  Ottawa: [45.4215, -75.6972],
};

let catalog = fallbackVehicles;
let catalogMeta = null;
let stationMeta = null;
let stations = [];
let vehicle = catalog[0];
let rangeFactor = 0.8;
let activeRouteCoords = null;
let routeLayer = null;
let stopMarkers = null;
let amenityToken = 0;
let planToken = 0;
let amenitiesCache = null;

const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([43.48, -79.76], 9);
L.control.zoom({ position: 'topright' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
}).addTo(map);
const markers = L.layerGroup().addTo(map);
stopMarkers = L.layerGroup().addTo(map);

async function json(url, options = {}) {
  const r = await fetch(url, { ...options, signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw Error('Data service returned ' + r.status);
  return r.json();
}

function updateAssumptionsSummary() {
  $('assumptionsSummary').textContent = `${$('range').value} km · ${$('reserve').value}%`;
}

function populateMakes(preferredMake, preferredYear, preferredModel) {
  const makes = [...new Set(catalog.map(v => v.make))].sort((a, b) => a.localeCompare(b));
  $('make').innerHTML = makes.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  if (preferredMake && makes.includes(preferredMake)) $('make').value = preferredMake;
  populateYears(preferredYear, preferredModel);
}

function populateYears(preferredYear, preferredModel) {
  const make = $('make').value;
  const years = [...new Set(catalog.filter(v => v.make === make).map(v => v.year))].sort((a, b) => b - a);
  $('year').innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('');
  if (preferredYear && years.includes(preferredYear)) $('year').value = String(preferredYear);
  populateModels(preferredModel);
}

function populateModels(preferredModel) {
  const make = $('make').value;
  const year = Number($('year').value);
  const vs = catalog
    .filter(v => v.make === make && v.year === year)
    .sort((a, b) => a.model.localeCompare(b.model));
  $('model').innerHTML = vs.map(v => `<option value="${esc(v.model)}">${esc(v.model)}</option>`).join('');
  if (preferredModel && vs.some(v => v.model === preferredModel)) $('model').value = preferredModel;
  choose();
}

function choose() {
  const make = $('make').value;
  const year = Number($('year').value);
  const model = $('model').value;
  vehicle = catalog.find(v => v.make === make && v.year === year && v.model === model) || catalog[0];
  $('range').value = Math.round(vehicle.range * rangeFactor);
  updateAssumptionsSummary();
  $('compat').textContent = '✓ ' + vehicle.connectors.map(k => sockets[k]).join(' + ') + ` (${vehicle.range} km rated)`;
  invalidate();
  render();
}

function invalidate() {
  planToken++;
  activeRouteCoords = null;
  $('results').innerHTML = '';
  $('stationsHeading').textContent = 'Stations in view';
  if (routeLayer) {
    map.removeLayer(routeLayer);
    routeLayer = null;
  }
  stopMarkers.clearLayers();
}

$('make').onchange = () => populateYears();
$('year').onchange = () => populateModels();
$('model').onchange = choose;
$('battery').oninput = () => {
  $('batteryOut').value = $('battery').value;
  invalidate();
};
['origin', 'destination', 'range', 'reserve'].forEach(id => {
  $(id).addEventListener('input', () => {
    if (id === 'range') {
      document.querySelectorAll('.preset').forEach(b => b.classList.remove('active'));
    }
    updateAssumptionsSummary();
    invalidate();
  });
});
$('roundTrip').onchange = invalidate;

document.querySelectorAll('.preset').forEach(btn => {
  btn.onclick = () => {
    rangeFactor = Number(btn.dataset.factor);
    document.querySelectorAll('.preset').forEach(b => b.classList.toggle('active', b === btn));
    $('range').value = Math.round(vehicle.range * rangeFactor);
    updateAssumptionsSummary();
    invalidate();
  };
});

document.querySelectorAll('.mobiletabs button').forEach(btn => {
  btn.onclick = () => {
    const view = btn.dataset.view;
    document.body.dataset.mobileView = view;
    document.querySelectorAll('.mobiletabs button').forEach(b => b.classList.toggle('active', b === btn));
    if (view === 'explore') {
      setTimeout(() => map.invalidateSize(), 50);
    }
  };
});

$('compatible').onchange = render;
['fastOnly', 'freeOnly', 'publicOnly'].forEach(id => {
  $(id).onchange = () => {
    invalidate();
    render();
  };
});

document.querySelectorAll('[data-city]').forEach(b => {
  b.onclick = () => {
    map.setView(cities[b.dataset.city], 11);
    render();
  };
});
map.on('moveend', render);

function currentFilters() {
  return {
    compatibleOnly: $('compatible').checked,
    fastOnly: $('fastOnly').checked,
    freeOnly: $('freeOnly').checked,
    publicOnly: $('publicOnly').checked,
  };
}

function visible() {
  const filters = currentFilters();
  return stations.filter(s => matchesFilters(s, vehicle, filters));
}

function feeClass(s) {
  if (s.isFree) return 'free';
  if (s.fee === 'paid' || s.parkingFee === 'paid') return 'paid';
  return '';
}

function powerBadge(s) {
  const kw = power(s, vehicle);
  const ports = s.totalPorts > 0 ? ` · ${s.totalPorts} ${s.totalPorts === 1 ? 'port' : 'ports'}` : '';
  if (kw >= 50) return `<span class="power-badge fast">${kw} kW DC fast${ports}</span>`;
  if (kw > 0) return `<span class="power-badge">${kw} kW L2${ports}</span>`;
  return `<span class="power-badge muted">Power unreported${ports}</span>`;
}

function render() {
  markers.clearLayers();
  const list = visible();
  const bounds = map.getBounds();
  const inBounds = [];

  for (const s of list) {
    const ok = compatible(s, vehicle);
    const fast = ok && isFastFor(s, vehicle);
    if (bounds.contains(s.point)) inBounds.push(s);
    L.circleMarker(s.point, {
      radius: fast ? 6.5 : ok ? 4.5 : 3.5,
      color: fast ? '#d8ed9c' : '#ffffff',
      weight: fast ? 2 : 1,
      fillColor: fast ? '#15533a' : ok ? '#3b9c74' : '#98a29f',
      fillOpacity: fast ? 0.96 : 0.85,
    })
      .addTo(markers)
      .on('click', () => show(s));
  }

  let ordered = [];
  if (activeRouteCoords && activeRouteCoords.length > 1) {
    $('stationsHeading').textContent = 'Stations along route';
    ordered = list
      .map(s => ({ s, prog: routeProgress(s.point, activeRouteCoords) }))
      .filter(x => x.prog && x.prog.offRouteKm <= 10)
      .sort((a, b) => a.prog.alongKm - b.prog.alongKm);
    $('count').textContent = `${ordered.length} within 10 km of route · ${inBounds.length} in map view · ${list.length.toLocaleString()} in Ontario`;
  } else {
    $('stationsHeading').textContent = 'Stations in view';
    const center = [map.getCenter().lat, map.getCenter().lng];
    ordered = inBounds
      .map(s => ({ s, dist: distance(s.point, center), prog: null }))
      .sort((a, b) => {
        const fastDiff = Number(isFastFor(b.s, vehicle)) - Number(isFastFor(a.s, vehicle));
        if (fastDiff !== 0) return fastDiff;
        return a.dist - b.dist;
      });
    const fastCount = inBounds.filter(s => isFastFor(s, vehicle)).length;
    $('count').textContent = `${inBounds.length} in map view (${fastCount} DC fast) · ${list.length.toLocaleString()} in Ontario`;
  }

  $('stations').innerHTML = ordered.slice(0, 16).map(({ s, prog }) => {
    const locationText = [s.address, s.city].filter(Boolean).join(', ') || 'Address not recorded';
    const routeLine = prog
      ? `<span class="route-tag">${Math.round(prog.alongKm)} km along · +${prog.offRouteKm.toFixed(1)} km off route</span>`
      : '';
    const accessPill = s.restricted
      ? '<span class="fee warn">Restricted</span>'
      : (s.workplace ? '<span class="fee warn">Workplace</span>' : (s.publicAccess ? '' : '<span class="fee">Check access</span>'));
    const hoursSnippet = s.hours ? s.hours.slice(0, 48) + (s.hours.length > 48 ? '…' : '') : 'Hours not recorded';
    return `
      <button class="card" data-id="${esc(s.id)}">
        <div class="cardtop">
          ${powerBadge(s)}
          ${routeLine}
        </div>
        <h3>${esc(s.name)}</h3>
        <p class="card-meta">${esc(locationText)}</p>
        <p class="card-meta">${esc(s.connectors.map(k => sockets[k]).join(' · ') || 'Connector not recorded')}${s.network ? ' · ' + esc(s.network) : ''}</p>
        <div class="badges">
          <span class="fee ${feeClass(s)}">${esc(feeSummary(s))}</span>
          ${accessPill}
        </div>
        <div class="cardbottom">
          <span>${esc(hoursSnippet)}</span>
          <span>Details ↗</span>
        </div>
      </button>
    `;
  }).join('') || '<p>No matching stations in this view. Zoom out or relax the filters above.</p>';

  $('stations').querySelectorAll('[data-id]').forEach(b => {
    b.onclick = () => show(stations.find(s => s.id === b.dataset.id));
  });
}

function open(html) {
  $('detailContent').innerHTML = html;
  if (!$('details').open) $('details').showModal();
}

$('details').querySelector('.close').onclick = () => {
  $('details').close();
  amenityToken++;
};

async function loadAmenities(point) {
  if (!amenitiesCache) {
    try {
      amenitiesCache = await json('data/amenities.json');
    } catch {
      const q = `[out:json][timeout:25];(nwr(around:600,${point.join(',')})[amenity~"^(restaurant|cafe|toilets|fast_food)$"];nwr(around:600,${point.join(',')})[highway=rest_area];);out center;`;
      return json('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        body: new URLSearchParams({ data: q }),
      });
    }
  }
  return amenitiesCache;
}

async function show(s) {
  const token = ++amenityToken;
  const breakCategories = [
    ['Coffee', 'coffee'],
    ['Restaurants', 'restaurants'],
    ['Washrooms', 'public washrooms'],
    ['Rest areas', 'rest area'],
  ];
  const breakLinksHtml = breakCategories
    .map(([label, query]) => `<a target="_blank" rel="noopener" href="${googleNearbyUrl(query, s.point)}">${label} ↗</a>`)
    .join('');

  const connectorLines = s.connectors.map(k => {
    const kw = s.powers[k] ? `${s.powers[k]} kW` : 'power unknown';
    const cnt = s.ports?.[k] ? ` (${s.ports[k]} ${s.ports[k] === 1 ? 'port' : 'ports'})` : '';
    return `${sockets[k]} · ${kw}${cnt}`;
  }).join(', ') || 'Unknown';

  const addrLine = [s.address, s.city].filter(Boolean).join(', ') || 'Address not recorded';
  const accessDetail = s.restricted
    ? `${s.accessLabel} (restricted)`
    : (s.workplace ? `${s.accessLabel} (workplace lot)` : s.accessLabel);

  open(`
    <span class="eyebrow">CHARGING STATION</span>
    <h2>${esc(s.name)}</h2>
    <p>${esc(addrLine)}${s.network ? ' · ' + esc(s.network) : ''}</p>
    <p><b>Connectors:</b> ${esc(connectorLines)}</p>
    <p>
      <b>Charging fee:</b> ${esc(s.charge || (s.fee === 'free' ? 'Free (recorded)' : s.fee === 'paid' ? 'Paid (rate not recorded)' : 'Not recorded'))}<br>
      <b>Parking:</b> ${esc(s.parkingCharge || (s.parkingFee === 'free' ? 'Free parking recorded' : s.parkingFee === 'paid' ? 'Paid parking noted' : 'Not recorded'))}<br>
      <b>Access:</b> ${esc(accessDetail)}<br>
      <b>Hours:</b> ${esc(s.hours || 'Not recorded')}<br>
      <b>Live availability:</b> Unknown
    </p>
    <a class="navlink" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${s.point.join(',')}&travelmode=driving">Navigate to station ↗</a>
    <p><a target="_blank" rel="noopener" href="${esc(s.sourceUrl)}">View source record ↗</a><br>Last confirmed: ${esc(s.updated?.slice(0, 10) || 'Unknown')}. Confirm operation and access before travel.</p>
    <h3>Nearby places</h3>
    <p>Open live Google Maps searches, or pick an OSM snapshot place within 600 m (opens in Google Maps).</p>
    <div class="breaklinks">${breakLinksHtml}</div>
    <div id="amenities">Looking up nearby places…</div>
  `);

  try {
    const data = await loadAmenities(s.point);
    if (token !== amenityToken) return;
    const list = (data.elements || [])
      .map(e => ({ ...e, p: e.center || e, tags: e.tags || {} }))
      .filter(e => Number.isFinite(e.p.lat) && Number.isFinite(e.p.lon) && distance(s.point, [e.p.lat, e.p.lon]) <= 0.6)
      .sort((a, b) => distance(s.point, [a.p.lat, a.p.lon]) - distance(s.point, [b.p.lat, b.p.lon]));

    const fallbackName = {
      toilets: 'Washrooms',
      cafe: 'Coffee shop',
      restaurant: 'Restaurant',
      fast_food: 'Fast food',
    };
    $('amenities').innerHTML = list.slice(0, 12).map(e => {
      const label = e.tags.name || fallbackName[e.tags.amenity] || 'Rest area';
      const href = googlePlaceUrl(e.tags.name || '', [e.p.lat, e.p.lon]);
      return `<div class="amenity"><a target="_blank" rel="noopener" href="${href}">${esc(label)} ↗</a> · ${esc(e.tags.amenity || 'rest area')} · ${Math.round(distance(s.point, [e.p.lat, e.p.lon]) * 1000)} m</div>`;
    }).join('') || 'No OSM snapshot places within 600 m. Use the Google Maps buttons above for live listings anywhere in Ontario.';
  } catch {
    if (token === amenityToken) {
      $('amenities').textContent = 'Nearby snapshot places could not be loaded. Use the Google Maps buttons above.';
    }
  }
}

function presetCity(value) {
  const key = Object.keys(cities).find(k => k.toLowerCase() === value.trim().toLowerCase());
  return key ? cities[key] : null;
}

async function geocode(value) {
  const preset = presetCity(value);
  if (preset) return preset;
  const data = await json(
    'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ca&viewbox=-95.2,56.9,-74.3,41.7&bounded=1&q=' +
      encodeURIComponent(value + ', Ontario, Canada')
  );
  if (!data.length) throw Error('Address not found in Ontario. Try a city name or full street address.');
  return [Number(data[0].lat), Number(data[0].lon)];
}

async function route(points, geometry = true) {
  const d = await json(
    'https://router.project-osrm.org/route/v1/driving/' +
      points.map(p => p[1] + ',' + p[0]).join(';') +
      '?overview=' + (geometry ? 'full' : 'false') +
      '&geometries=geojson'
  );
  if (d.code !== 'Ok' || !d.routes?.length) throw Error('No road route was returned.');
  return d.routes[0];
}

async function distanceTable(points) {
  const d = await json(
    'https://router.project-osrm.org/table/v1/driving/' +
      points.map(p => p[1] + ',' + p[0]).join(';') +
      '?annotations=distance'
  );
  if (d.code !== 'Ok' || !Array.isArray(d.distances)) throw Error('No road distance matrix returned.');
  return d.distances;
}

$('planner').onsubmit = async e => {
  e.preventDefault();
  invalidate();
  const token = planToken;
  const selected = vehicle;
  const range = +$('range').value;
  const reserve = +$('reserve').value;
  const startBattery = +$('battery').value;
  const roundTrip = $('roundTrip').checked;

  $('plan').disabled = true;
  $('plan').textContent = 'Planning route…';
  $('results').innerHTML = '<p>Checking roads and compatible charging stops…</p>';

  try {
    const originVal = $('origin').value;
    const destVal = $('destination').value;
    const origin = await geocode(originVal);
    if (!presetCity(originVal) && !presetCity(destVal)) {
      await new Promise(r => setTimeout(r, 1100));
    }
    const destination = await geocode(destVal);

    const plan = await planTrip({
      origin,
      destination,
      vehicle: selected,
      stations,
      filters: currentFilters(),
      startBattery,
      range,
      reserve,
      roundTrip,
      routeFn: route,
      tableFn: distanceTable,
    });

    if (token !== planToken) return;

    activeRouteCoords = plan.route.geometry?.coordinates || null;
    routeLayer = L.geoJSON(plan.route.geometry, {
      style: { color: '#183d32', weight: 5, opacity: 0.85 },
    }).addTo(map);

    plan.stops.forEach((s, i) => {
      const icon = L.divIcon({
        className: '',
        html: `<div class="stop-pin">${i + 1}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      L.marker(s.station.point, { icon, zIndexOffset: 1000 })
        .addTo(stopMarkers)
        .on('click', () => show(s.station));
    });

    map.fitBounds(routeLayer.getBounds(), { padding: [40, 60] });
    render();

    const warningsHtml = plan.warnings
      .map(w => `<div class="warning-box">${esc(w)}</div>`)
      .join('');

    const stopsHtml = plan.stops.map((s, i) => {
      const targetText = s.target < 80
        ? `Charge to ${s.target}% (${s.minTarget}% min + 5% buffer; 80% for extra margin)`
        : `Charge to ${s.target}%`;
      const timeText = s.estMinutes
        ? `~${s.estMinutes} min est. at ${s.kw} kW`
        : 'Charge time unknown (power unreported)';
      const backupLine = s.backup
        ? `<span class="stop-sub">Backup: ${esc(s.backup.station.name)} (${s.backup.km.toFixed(1)} km away${s.backup.kw ? ', ' + s.backup.kw + ' kW' : ''})</span>`
        : '<span class="stop-sub">No backup compatible station within 12 km</span>';
      const segPrefix = roundTrip ? `[${s.segment}] ` : '';
      return `
        <button type="button" class="stop-card" data-stop="${i}">
          <span class="stop-title">${i + 1}. ${segPrefix}${esc(s.station.name)}</span>
          <span class="stop-line">Arrive ~${Math.floor(s.arrival)}% · ${esc(targetText)}</span>
          <span class="stop-line">${esc(timeText)} · ${esc(feeSummary(s.station))}</span>
          <span class="stop-sub">Why: ${esc(s.reason)}</span>
          ${backupLine}
        </button>
      `;
    }).join('');

    const totalChargeMin = plan.stops.reduce((sum, s) => sum + (s.estMinutes || 0), 0);
    const chargeSummary = totalChargeMin > 0 ? ` + ~${totalChargeMin} min est. charging` : '';

    $('results').innerHTML = `
      <div class="result">
        <span class="eyebrow">${roundTrip ? 'ROUND-TRIP ESTIMATE' : 'ROUTE ESTIMATE'}</span>
        <h3>${Math.round(plan.route.distance / 1000)} km · ${plan.stops.length} charging ${plan.stops.length === 1 ? 'stop' : 'stops'}</h3>
        <p>${Math.round(plan.route.duration / 60)} min driving${chargeSummary}</p>
        <p>Estimated arrival battery: <b>${Math.floor(plan.finalBattery)}%</b></p>
        ${warningsHtml}
        ${stopsHtml}
        <a class="navlink" target="_blank" rel="noopener" href="${googleRouteUrl(origin, plan.stops, destination, roundTrip)}">Open full route in Google Maps ↗</a>
        <p class="meta-note">Uses ${range} km effective range and ${reserve}% reserve. Charge times are estimates from NRCan consumption and recorded station kW; actual vehicle charge curves, weather, elevation, and traffic vary.</p>
      </div>
    `;

    $('results').querySelectorAll('[data-stop]').forEach(b => {
      b.onclick = () => show(plan.stops[+b.dataset.stop].station);
    });
  } catch (err) {
    if (token === planToken) {
      $('results').innerHTML = `<div class="result error"><h3>Route not found</h3><p>${esc(err.message)}</p><p>The station map is still available. Adjust the route or filters and try again.</p></div>`;
    }
  } finally {
    $('plan').disabled = false;
    $('plan').textContent = 'Plan route';
  }
};

$('about').onclick = () => {
  const count = catalog.length.toLocaleString();
  const makesCount = new Set(catalog.map(v => v.make)).size;
  const catalogCopy = catalogMeta
    ? `<a href="${esc(catalogMeta.sourceUrl)}" target="_blank" rel="noopener">${esc(catalogMeta.source)}</a> (${count} trims across ${makesCount} makes, updated ${esc(catalogMeta.updated)}). Rated ranges and kWh/100 km come from NRCan; native connector mappings follow North American OEM specs by model and year. Confirm ports on 2025 to 2026 CCS-to-NACS transition models.`
    : 'Fallback Canadian EV catalog.';
  const stationCopy = stationMeta
    ? `<a href="${esc(stationMeta.sourceUrl)}" target="_blank" rel="noopener">${esc(stationMeta.source)}</a> (${stations.length.toLocaleString()} Ontario public stations, latest confirmation ${esc(stationMeta.updated || 'unknown')}). Live stall occupancy is never fabricated.`
    : 'Local station snapshot.';
  open(`
    <h2>Data and methodology</h2>
    <p>Covers Ontario public EV charging stations. No account, tracking, or backend credentials are used.</p>
    <p><b>Stations:</b> ${stationCopy}</p>
    <p><b>Vehicles:</b> ${catalogCopy}</p>
    <p><b>Routing and nearby places:</b> Road routes and batched distance matrices use the OSRM public demo service. Address lookup uses Nominatim. Nearby places combine an OSM corridor snapshot with direct Google Maps searches.</p>
    <p><b>Planner logic:</b> Evaluates reachable stops within 12 km of the route and 20 km extra road detour using a batched OSRM distance matrix, prioritizing DC fast chargers (50+ kW), public access, and lower detour. Charge targets are computed from the exact energy needed for the next leg plus a 5% buffer instead of a fixed 80%, and narrow-margin legs flag when a 10% range drop breaches reserve.</p>
    <p>Addresses and coordinates are sent to OSRM and Nominatim when routing or geocoding. No user history is stored.</p>
  `);
};

populateMakes('Chevrolet', 2023, 'Bolt EV');

const [vehiclesRes, stationsRes] = await Promise.allSettled([
  json('data/vehicles.json'),
  json('data/stations.json'),
]);

if (vehiclesRes.status === 'fulfilled' && Array.isArray(vehiclesRes.value?.vehicles) && vehiclesRes.value.vehicles.length) {
  catalogMeta = vehiclesRes.value;
  catalog = vehiclesRes.value.vehicles;
  const makesCount = new Set(catalog.map(v => v.make)).size;
  $('catalogNote').textContent = `NRCan 2012-2026 catalog (${catalog.length.toLocaleString()} models, ${makesCount} makes) · native connectors`;
  populateMakes('Chevrolet', 2023, 'Bolt EV');
}

if (stationsRes.status === 'fulfilled') {
  const data = stationsRes.value;
  const rawList = data.stations || data.elements || [];
  stationMeta = data.stations ? data : null;
  stations = rawList.map(normalize).filter(Boolean);
  const dcCount = stations.filter(s => s.isFast).length;
  const updated = data.updated || data.osm3s?.timestamp_osm_base?.slice(0, 10) || 'date unavailable';
  $('sourceStatus').innerHTML = `<i></i> ${stations.length.toLocaleString()} ON stations (${dcCount} DC fast)`;
  $('dataNote').textContent = `NRCan/AFDC Ontario snapshot (${updated}) · Verified public records, not live stall occupancy. Confirm station status before travel.`;
  render();
} else {
  $('count').textContent = 'Station data unavailable';
  $('stations').innerHTML = '<p>Could not load station records. Reload to retry.</p>';
}
