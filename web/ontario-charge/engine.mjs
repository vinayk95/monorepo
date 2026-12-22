export const sockets = {
  type1: 'J1772',
  type1_combo: 'CCS1',
  chademo: 'CHAdeMO',
  tesla_supercharger: 'Tesla Supercharger',
  tesla_standard: 'Tesla Destination',
  nacs: 'NACS',
};

export const vehicles = [
  {
    make: 'Chevrolet',
    model: 'Bolt EV',
    year: 2023,
    range: 417,
    kwhPer100: 17.5,
    connectors: ['type1', 'type1_combo'],
    source: 'https://www.chevrolet.ca/en/ownercenter/content/dam/gmownercenter/gmna/GMCC/dynamic/2023/chevrolet/bolt-ev/en/2023-chevrolet-bolt-ev-owners-manual-english.pdf',
  },
  {
    make: 'Nissan',
    model: 'LEAF SV',
    year: 2025,
    range: 240,
    kwhPer100: 18.8,
    connectors: ['type1', 'chademo'],
    source: 'https://open.canada.ca/data/en/dataset/98f1a129-f628-4ce4-b24d-6f16bf24dd64',
  },
  {
    make: 'Nissan',
    model: 'LEAF SV PLUS',
    year: 2025,
    range: 341,
    kwhPer100: 19.3,
    connectors: ['type1', 'chademo'],
    source: 'https://open.canada.ca/data/en/dataset/98f1a129-f628-4ce4-b24d-6f16bf24dd64',
  },
];

export function distance(a, b) {
  const r = Math.PI / 180;
  const dlat = (b[0] - a[0]) * r;
  const dlon = (b[1] - a[1]) * r;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(
    Math.sin(dlat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dlon / 2) ** 2
  )));
}

export function parsePowerKw(raw) {
  if (raw == null || raw === '') return null;
  let best = null;
  for (const part of String(raw).split(';')) {
    const m = part.trim().match(/^(\d+(?:\.\d+)?)\s*(kW|W)?$/i);
    if (!m) continue;
    const val = Number(m[1]) * ((m[2] || 'kw').toLowerCase() === 'w' ? 0.001 : 1);
    if (Number.isFinite(val) && val > 0 && (best === null || val > best)) {
      best = Math.round(val * 100) / 100;
    }
  }
  return best;
}

function countPorts(ports) {
  let total = 0;
  let teslaMax = 0;
  for (const [k, v] of Object.entries(ports || {})) {
    const n = Number(v) || 0;
    if (k === 'nacs' || k === 'tesla_supercharger' || k === 'tesla_standard') {
      teslaMax = Math.max(teslaMax, n);
    } else {
      total += n;
    }
  }
  return total + teslaMax;
}

function normalizeAfdc(e) {
  if (!Array.isArray(e.p) || !Number.isFinite(e.p[0]) || !Number.isFinite(e.p[1])) return null;
  const connectors = (e.c || []).filter(k => k in sockets);
  const powers = {};
  for (const k of connectors) {
    const kw = Number(e.kw?.[k]);
    powers[k] = Number.isFinite(kw) && kw > 0 ? kw : null;
  }
  const ports = e.pts || {};
  const rawFee = (e.fee || '').trim();
  const parkingFee = /parking fee|paid parking|pay parking/i.test(rawFee) ? 'paid' : 'unknown';
  const isExplicitFree = /^free\b/i.test(rawFee) && !/parking fee|for public|session|per hour|per kwh|\$/i.test(rawFee);
  const fee = isExplicitFree ? 'free' : (rawFee ? 'paid' : 'unknown');
  const charge = isExplicitFree ? null : (rawFee || null);
  const restricted = Boolean(e.res);
  const workplace = Boolean(e.wp);
  const accessText = `${e.acc || ''} ${e.hrs || ''} ${rawFee}`;
  const restrictedHint = /call ahead|card key|guest|tenant|customer|permit|employee|resident/i.test(accessText);
  const maxKw = Math.max(0, ...Object.values(powers).map(v => v || 0));
  const numericId = String(e.id || '').replace(/^afdc\//, '');
  return {
    id: e.id,
    source: 'afdc',
    sourceUrl: numericId ? `https://afdc.energy.gov/stations#/station/${numericId}` : 'https://afdc.energy.gov/stations/',
    point: [e.p[0], e.p[1]],
    name: e.n || e.net || 'Charging station',
    network: e.net || '',
    address: e.addr || '',
    city: e.city || '',
    hours: e.hrs || '',
    accessLabel: e.acc || 'Public',
    tags: {
      'addr:street': e.addr || '',
      'addr:city': e.city || '',
      access: restricted ? 'restricted' : (workplace ? 'workplace' : 'yes'),
      opening_hours: e.hrs || '',
    },
    connectors,
    powers,
    ports,
    totalPorts: countPorts(ports),
    maxKw,
    isFast: maxKw >= 50,
    updated: e.upd || '',
    allowed: !restricted,
    publicAccess: !restricted && !workplace && !restrictedHint,
    workplace,
    restricted,
    fee,
    charge,
    parkingFee,
    parkingCharge: null,
    isFree: fee === 'free' && parkingFee !== 'paid',
  };
}

export function normalize(e) {
  if (!e) return null;
  if (Array.isArray(e.p) && typeof e.id === 'string' && e.id.startsWith('afdc/')) {
    return normalizeAfdc(e);
  }
  const t = e.tags || {};
  const p = e.center || e;
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return null;

  const isPresent = val => /^(yes|[1-9]\d*)$/.test(val || '');
  const connectors = Object.keys(sockets).filter(k => isPresent(t['socket:' + k]));
  if (isPresent(t['socket:type1_cable']) && !connectors.includes('type1')) {
    connectors.push('type1');
  }

  const stationFallbackKw = parsePowerKw(t['charging_station:output']) || parsePowerKw(t.output) || parsePowerKw(t.power);
  const powers = {};
  const ports = {};
  for (const k of connectors) {
    let kw = parsePowerKw(t['socket:' + k + ':output']);
    if (kw === null && k === 'type1') kw = parsePowerKw(t['socket:type1_cable:output']);
    if (kw === null && stationFallbackKw !== null && connectors.length === 1) kw = stationFallbackKw;
    powers[k] = kw;
    const rawCount = t['socket:' + k] || (k === 'type1' ? t['socket:type1_cable'] : '');
    if (/^[1-9]\d*$/.test(rawCount || '')) ports[k] = Number(rawCount);
  }

  const rawFee = (t.fee || '').trim();
  const socketCharges = Object.keys(sockets)
    .filter(k => t['socket:' + k + ':charge'])
    .map(k => `${sockets[k]}: ${t['socket:' + k + ':charge']}`);
  const charge = t.charge || (socketCharges.length ? socketCharges.join(' · ') : (rawFee && !/^(yes|no)$/i.test(rawFee) ? rawFee : null));
  const fee = rawFee.toLowerCase() === 'no' && !charge
    ? 'free'
    : (rawFee.toLowerCase() === 'yes' || Boolean(charge) ? 'paid' : 'unknown');
  const parkingCharge = t['parking:charge'] || null;
  const parkingFee = t['parking:fee'] === 'yes' || Boolean(parkingCharge)
    ? 'paid'
    : (t['parking:fee'] === 'no' ? 'free' : 'unknown');
  const restricted = ['private', 'no', 'customers', 'permit'].includes(t.access) || Boolean(t['disused:amenity']);
  const maxKw = Math.max(0, ...Object.values(powers).map(v => v || 0));

  return {
    id: e.type + '/' + e.id,
    source: 'osm',
    sourceUrl: `https://www.openstreetmap.org/${e.type}/${e.id}`,
    point: [p.lat, p.lon],
    name: t.name || t.operator || t.network || 'Unnamed charging station',
    network: t.network || t.operator || '',
    address: t['addr:street'] || '',
    city: t['addr:city'] || '',
    hours: t.opening_hours || '',
    accessLabel: t.access || 'Unconfirmed',
    tags: t,
    connectors,
    powers,
    ports,
    totalPorts: countPorts(ports),
    maxKw,
    isFast: maxKw >= 50,
    updated: e.timestamp || '',
    allowed: !restricted,
    publicAccess: ['yes', 'permissive'].includes(t.access) && !restricted,
    workplace: false,
    restricted,
    fee,
    charge,
    parkingFee,
    parkingCharge,
    isFree: fee === 'free' && parkingFee !== 'paid',
  };
}

export function compatible(s, v) {
  return s.allowed && s.connectors.some(k => v.connectors.includes(k));
}

export function power(s, v) {
  return Math.max(0, ...v.connectors.map(k => s.powers[k] || 0));
}

export function isFastFor(s, v) {
  return power(s, v) >= 50;
}

export function remaining(battery, km, range) {
  return battery - (100 * km) / range;
}

export function feeSummary(s) {
  const paidParking = s.parkingFee === 'paid' && !/parking/i.test(s.charge || '') ? ' · paid parking' : '';
  if (s.charge) return s.charge + paidParking;
  if (s.fee === 'free') return 'Free charging' + paidParking;
  if (s.fee === 'paid') return (s.parkingFee === 'paid' ? 'Paid' : 'Paid · rate unreported') + paidParking;
  return 'Fee unreported' + paidParking;
}

export function matchesFilters(s, v, { compatibleOnly = true, freeOnly = false, publicOnly = false, fastOnly = false } = {}) {
  if (compatibleOnly && !compatible(s, v)) return false;
  if (freeOnly && !s.isFree) return false;
  if (publicOnly && !s.publicAccess) return false;
  if (fastOnly && !isFastFor(s, v)) return false;
  return true;
}

export function estimateChargeMinutes(deltaPct, vehicle, kw) {
  if (!Number.isFinite(deltaPct) || deltaPct <= 0 || !Number.isFinite(kw) || kw <= 0) return null;
  if (!Number.isFinite(vehicle?.kwhPer100) || vehicle.kwhPer100 <= 0) return null;
  const energyKm = (deltaPct / 100) * vehicle.range;
  const kwhNeeded = ((energyKm * vehicle.kwhPer100) / 100) * 0.9;
  const effectiveKw = kw >= 50 ? Math.min(kw, 150) * 0.78 : Math.min(kw, 11.5);
  return Math.max(1, Math.round((kwhNeeded / effectiveKw) * 60));
}

export function routeProgress(point, coords) {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const stride = Math.max(1, Math.floor(coords.length / 250));
  let cumKm = 0;
  let prev = [coords[0][1], coords[0][0]];
  let bestOff = distance(point, prev);
  let bestAlong = 0;
  for (let i = stride; i < coords.length; i += stride) {
    const curr = [coords[i][1], coords[i][0]];
    cumKm += distance(prev, curr);
    const d = distance(point, curr);
    if (d < bestOff) {
      bestOff = d;
      bestAlong = cumKm;
    }
    prev = curr;
  }
  const last = [coords[coords.length - 1][1], coords[coords.length - 1][0]];
  if (last[0] !== prev[0] || last[1] !== prev[1]) {
    cumKm += distance(prev, last);
    const d = distance(point, last);
    if (d < bestOff) {
      bestOff = d;
      bestAlong = cumKm;
    }
  }
  return { alongKm: bestAlong, offRouteKm: bestOff, totalKm: cumKm };
}

function findBackup(stopStation, vehicle, stations, filters, usedIds) {
  let best = null;
  for (const s of stations) {
    if (s.id === stopStation.id || usedIds.has(s.id)) continue;
    if (!matchesFilters(s, vehicle, { ...filters, compatibleOnly: true })) continue;
    const km = distance(stopStation.point, s.point);
    if (km > 12) continue;
    const kw = power(s, vehicle);
    const score = (kw >= 50 ? 20 : 0) - km + Math.min(kw, 150) * 0.05;
    if (!best || score > best.score) best = { station: s, km, kw, score };
  }
  return best ? { station: best.station, km: best.km, kw: best.kw } : null;
}

function buildStopReason(station, vehicle, detour) {
  const parts = [];
  const kw = power(station, vehicle);
  if (kw >= 50) parts.push(`${kw} kW DC fast`);
  else if (kw > 0) parts.push(`${kw} kW Level 2`);
  else parts.push('power unreported');
  parts.push(`+${detour.toFixed(1)} km detour`);
  if (station.totalPorts > 0) parts.push(`${station.totalPorts} ${station.totalPorts === 1 ? 'port' : 'ports'}`);
  if (station.publicAccess) parts.push('public access');
  else if (station.workplace) parts.push('workplace lot');
  else parts.push('confirm access');
  return parts.join(' · ');
}

function sampleLine(geometry) {
  const coords = geometry?.coordinates || [];
  if (!coords.length) return [];
  const stride = Math.max(1, Math.floor(coords.length / 80));
  const out = [];
  for (let i = 0; i < coords.length; i += stride) {
    out.push([coords[i][1], coords[i][0]]);
  }
  const last = coords[coords.length - 1];
  out.push([last[1], last[0]]);
  return out;
}

async function scoreCandidates({ pos, target, directKm, directLine, candidates, vehicle, battery, range, reserve, routeFn, tableFn }) {
  if (!candidates.length) return null;
  let metrics = null;
  if (tableFn) {
    try {
      const pts = [pos, ...candidates.map(c => c.point), target];
      const matrix = await tableFn(pts);
      const endIdx = pts.length - 1;
      if (Array.isArray(matrix) && matrix.length === pts.length) {
        metrics = candidates.map((station, i) => {
          const toStationM = matrix[0]?.[i + 1];
          const toTargetM = matrix[i + 1]?.[endIdx];
          if (!Number.isFinite(toStationM) || !Number.isFinite(toTargetM)) return null;
          return {
            station,
            km: toStationM / 1000,
            viaKm: (toStationM + toTargetM) / 1000,
          };
        });
      }
    } catch {
      metrics = null;
    }
  }
  if (!metrics) {
    metrics = await Promise.all(candidates.map(async station => {
      try {
        const via = await routeFn([pos, station.point, target], false);
        return {
          station,
          km: via.legs[0].distance / 1000,
          viaKm: via.distance / 1000,
        };
      } catch {
        return null;
      }
    }));
  }

  let best = null;
  for (const m of metrics) {
    if (!m) continue;
    const arrival = remaining(battery, m.km, range);
    const detour = Math.max(0, m.viaKm - directKm);
    if (arrival < reserve || detour > 20) continue;
    const kw = power(m.station, vehicle);
    const fastBonus = kw >= 50 ? 45 + Math.min(kw, 250) * 0.15 : Math.min(kw, 22) * 0.2;
    const accessBonus = m.station.publicAccess ? 8 : (m.station.workplace ? -8 : -4);
    const portBonus = Math.min(m.station.totalPorts || 0, 8) * 1.2;
    const score = m.km * 0.85 - detour * 4 + fastBonus + accessBonus + portBonus;
    if (!best || score > best.score) {
      best = { station: m.station, km: m.km, arrival, detour, score };
    }
  }
  return best;
}

export async function planTrip({
  origin,
  destination,
  vehicle,
  stations,
  filters = {},
  startBattery,
  range,
  reserve,
  roundTrip = false,
  routeFn,
  tableFn = null,
}) {
  if (distance(origin, destination) < 0.3) {
    throw Error('Choose different origin and destination locations.');
  }
  const routeFilters = {
    compatibleOnly: true,
    freeOnly: Boolean(filters.freeOnly),
    publicOnly: Boolean(filters.publicOnly),
    fastOnly: Boolean(filters.fastOnly),
  };
  const segments = roundTrip
    ? [{ from: origin, to: destination, label: 'Outbound' }, { from: destination, to: origin, label: 'Return' }]
    : [{ from: origin, to: destination, label: 'Outbound' }];

  const stops = [];
  const used = new Set();
  let battery = startBattery;

  for (const seg of segments) {
    let pos = seg.from;
    for (let step = 0; step < 6; step++) {
      const direct = await routeFn([pos, seg.to], true);
      const directKm = direct.distance / 1000;
      const arrivalDirect = remaining(battery, directKm, range);
      if (arrivalDirect >= reserve) {
        battery = arrivalDirect;
        break;
      }
      const line = sampleLine(direct.geometry);
      const maxReachKm = (range * (battery - reserve)) / 100;
      const candidates = stations
        .filter(s => {
          if (!matchesFilters(s, vehicle, routeFilters) || used.has(s.id)) return false;
          const dFromPos = distance(pos, s.point);
          if (dFromPos <= 1 || dFromPos >= maxReachKm) return false;
          if (distance(s.point, seg.to) >= distance(pos, seg.to)) return false;
          return Math.min(...line.map(p => distance(p, s.point))) < 12;
        })
        .sort((a, b) => {
          const fastDiff = Number(isFastFor(b, vehicle)) - Number(isFastFor(a, vehicle));
          if (fastDiff !== 0) return fastDiff;
          return distance(a.point, seg.to) - distance(b.point, seg.to);
        })
        .slice(0, 14);

      const best = await scoreCandidates({
        pos,
        target: seg.to,
        directKm,
        directLine: line,
        candidates,
        vehicle,
        battery,
        range,
        reserve,
        routeFn,
        tableFn,
      });
      if (!best) {
        throw Error(
          'No compatible charging stop matched your active filters within your battery reserve and a 20 km road detour. Increase starting charge, relax Free/Fast filters, or adjust range.'
        );
      }
      stops.push({ ...best, segment: seg.label });
      used.add(best.station.id);
      pos = best.station.point;
      battery = 80;
      if (step === 5) {
        throw Error('This trip needs more stops than the planner evaluates per leg. Try a shorter leg.');
      }
    }
  }

  const waypoints = roundTrip
    ? [
        origin,
        ...stops.filter(s => s.segment === 'Outbound').map(s => s.station.point),
        destination,
        ...stops.filter(s => s.segment === 'Return').map(s => s.station.point),
        origin,
      ]
    : [origin, ...stops.map(s => s.station.point), destination];

  const finalRoute = await routeFn(waypoints, true);
  const legDistancesKm = finalRoute.legs.map(l => l.distance / 1000);

  // Backward pass to compute adaptive charge targets (minimum needed + 5% buffer, capped at 80% unless leg requires more)
  const stopLegIndex = [];
  let cursor = 0;
  for (const s of stops) {
    if (s.segment === 'Outbound') {
      stopLegIndex.push(cursor);
      cursor++;
    }
  }
  const destLegBoundary = cursor; // leg index arriving at destination
  if (roundTrip) cursor++; // skip arrival leg into destination
  for (const s of stops) {
    if (s.segment === 'Return') {
      stopLegIndex.push(cursor);
      cursor++;
    }
  }

  // Forward simulation using adaptive targets
  const warnings = [];
  let simBattery = startBattery;
  const enrichedStops = [];

  // Precompute required departure battery at each stop from end to start
  const requiredDepart = new Array(stops.length).fill(80);
  const minNeeded = new Array(stops.length).fill(80);
  if (stops.length > 0) {
    // Distance from each stop to either next stop or final destination
    for (let i = stops.length - 1; i >= 0; i--) {
      let kmToNextStopOrEnd = 0;
      const myLegAfter = stopLegIndex[i] + 1;
      const nextStopLeg = i + 1 < stops.length ? stopLegIndex[i + 1] : legDistancesKm.length - 1;
      for (let li = myLegAfter; li <= nextStopLeg; li++) {
        kmToNextStopOrEnd += legDistancesKm[li] || 0;
      }
      const nextArrivalFloor = reserve;
      const exactNeed = Math.ceil(nextArrivalFloor + (100 * kmToNextStopOrEnd) / range);
      minNeeded[i] = Math.min(95, Math.max(reserve, exactNeed));
      requiredDepart[i] = exactNeed >= 80 ? Math.min(95, exactNeed) : Math.min(80, exactNeed + 5);
    }
  }

  let legIdx = 0;
  let stopIdx = 0;
  const totalLegs = legDistancesKm.length;
  while (legIdx < totalLegs) {
    const legKm = legDistancesKm[legIdx];
    const arrival = remaining(simBattery, legKm, range);
    const arrival10PctDrop = remaining(simBattery, legKm, range * 0.9);
    if (arrival10PctDrop < reserve) {
      warnings.push(
        `Narrow margin on leg ${legIdx + 1} (${Math.round(legKm)} km): a 10% range drop from wind, highway speed, or cold lowers arrival from ${Math.floor(arrival)}% to ${Math.floor(arrival10PctDrop)}%, below your ${reserve}% reserve.`
      );
    }
    simBattery = arrival;
    if (stopIdx < stops.length && stopLegIndex[stopIdx] === legIdx) {
      const s = stops[stopIdx];
      const minTarget = Math.max(Math.ceil(arrival), minNeeded[stopIdx]);
      const target = Math.max(Math.ceil(arrival), requiredDepart[stopIdx]);
      const kw = power(s.station, vehicle);
      const estMinutes = estimateChargeMinutes(target - arrival, vehicle, kw);
      const backup = findBackup(s.station, vehicle, stations, routeFilters, used);
      enrichedStops.push({
        station: s.station,
        segment: s.segment,
        legKm,
        arrival,
        detour: s.detour,
        minTarget,
        target,
        kw,
        estMinutes,
        reason: buildStopReason(s.station, vehicle, s.detour),
        backup,
      });
      simBattery = target;
      stopIdx++;
    }
    legIdx++;
  }

  const destCompatCount = stations.filter(s =>
    distance(destination, s.point) <= 15 && matchesFilters(s, vehicle, routeFilters)
  ).length;
  const destAnyCount = stations.filter(s => distance(destination, s.point) <= 15).length;
  if (destCompatCount === 0 && destAnyCount > 0) {
    warnings.push(
      `${destAnyCount} stations exist within 15 km of your destination, but none match your active vehicle or filter settings.`
    );
  } else if (destAnyCount === 0) {
    warnings.push('No stations are recorded within 15 km of your destination in this snapshot.');
  }

  return {
    route: finalRoute,
    stops: enrichedStops,
    finalBattery: simBattery,
    roundTrip,
    warnings,
    destinationCoverage: { matching: destCompatCount, total: destAnyCount },
    waypoints,
  };
}

export function googlePlaceUrl(name, point) {
  const [lat, lon] = point;
  if (name) {
    return `https://www.google.com/maps/search/${encodeURIComponent(name)}/@${lat},${lon},17z`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
}

export function googleNearbyUrl(category, point) {
  const [lat, lon] = point;
  return `https://www.google.com/maps/search/${encodeURIComponent(category)}/@${lat},${lon},16z`;
}

export function googleRouteUrl(origin, stops, destination, roundTrip = false) {
  const coords = pt => pt.join(',');
  const end = roundTrip ? origin : destination;
  const wp = roundTrip
    ? [
        ...stops.filter(s => s.segment === 'Outbound').map(s => coords(s.station.point)),
        coords(destination),
        ...stops.filter(s => s.segment === 'Return').map(s => coords(s.station.point)),
      ]
    : stops.map(s => coords(s.station.point));
  const params = new URLSearchParams({
    api: '1',
    origin: coords(origin),
    destination: coords(end),
    travelmode: 'driving',
  });
  if (wp.length) {
    params.set('waypoints', wp.join('|'));
  }
  return 'https://www.google.com/maps/dir/?' + params.toString();
}
