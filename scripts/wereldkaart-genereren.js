#!/usr/bin/env node
'use strict';
// Maakt services/admin-overlay/admin/views/admin-assets/wereldkaart.json: de
// landcontouren voor de kaart op de pagina Beveiliging, al geprojecteerd en
// vereenvoudigd. Zo laadt de pagina geen kaarttegels of scripts van buiten.
//
// Bronnen (eenmalig ophalen, niet meeleveren):
//   npm pack world-atlas@2.0.2 i18n-iso-countries@7.14.0
//   tar xzf world-atlas-2.0.2.tgz -C wa && tar xzf i18n-iso-countries-7.14.0.tgz -C ic
//   node scripts/wereldkaart-genereren.js wa/package ic/package/codes.json
//
// world-atlas bevat Natural Earth (publiek domein); i18n-iso-countries alleen
// voor de koppeling van numerieke landcodes aan tweeletterige codes (MIT).

const fs = require('node:fs');
const path = require('node:path');

const [atlasDir, codesFile] = process.argv.slice(2);
if (!atlasDir || !codesFile) {
  console.error('Gebruik: node scripts/wereldkaart-genereren.js <map met world-atlas> <codes.json van i18n-iso-countries>');
  process.exit(2);
}
const OUTPUT = path.join(__dirname, '..', 'services', 'admin-overlay', 'admin', 'views', 'admin-assets', 'wereldkaart.json');
const WIDTH = 1000;

const VIEWS = [
  { key: 'wereld', label: 'Wereld', source: 'countries-110m.json', bbox: [-180, -58, 180, 80], minStep: 1.1 },
  { key: 'europa', label: 'Europa', source: 'countries-50m.json', bbox: [-12, 35, 40, 64], minStep: 1.4 },
  { key: 'nederland', label: 'Nederland', source: 'countries-10m.json', bbox: [2.8, 50.3, 7.6, 53.7], minStep: 1 },
];

const merc = lat => Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360));

function decode(topology) {
  const { scale, translate } = topology.transform;
  const arcs = topology.arcs.map(arc => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * scale[0] + translate[0], y * scale[1] + translate[1]]; });
  });
  const ring = indexes => {
    const points = [];
    for (const index of indexes) {
      const arc = index < 0 ? arcs[~index].slice().reverse() : arcs[index];
      points.push(...(points.length ? arc.slice(1) : arc));
    }
    return points;
  };
  return topology.objects.countries.geometries.map(geometry => {
    const polygons = geometry.type === 'Polygon' ? [geometry.arcs] : geometry.type === 'MultiPolygon' ? geometry.arcs : [];
    return { id: geometry.id, name: geometry.properties?.name || '', polygons: polygons.map(polygon => polygon.map(ring)) };
  });
}

function projector([lonMin, latMin, lonMax, latMax]) {
  const yMax = merc(latMax), yMin = merc(latMin);
  const height = Math.round(WIDTH * (yMax - yMin) / ((lonMax - lonMin) * Math.PI / 180));
  return {
    height,
    project: ([lon, lat]) => [(lon - lonMin) / (lonMax - lonMin) * WIDTH, (yMax - merc(lat)) / (yMax - yMin) * height],
  };
}

function pathFor(countries, view) {
  const { height, project } = projector(view.bbox);
  const margin = 20;
  const clamp = (value, max) => Math.max(-margin, Math.min(max + margin, value));
  const parts = [];
  for (const country of countries) {
    for (const polygon of country.polygons) {
      for (const original of polygon) {
        // Een ring over de datumgrens (Rusland, Fiji) aan één kant houden,
        // anders loopt er een streep over de hele kaart.
        const crosses = original.some(p => p[0] > 170) && original.some(p => p[0] < -170);
        const ring = crosses ? original.map(([lon, lat]) => [lon < 0 ? lon + 360 : lon, lat]) : original;
        const projected = ring.map(project);
        const xs = projected.map(p => p[0]), ys = projected.map(p => p[1]);
        if (Math.max(...xs) < 0 || Math.min(...xs) > WIDTH || Math.max(...ys) < 0 || Math.min(...ys) > height) continue;
        const kept = [];
        for (const [x0, y0] of projected) {
          const point = [Math.round(clamp(x0, WIDTH) * 10) / 10, Math.round(clamp(y0, height) * 10) / 10];
          const last = kept[kept.length - 1];
          if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < view.minStep) continue;
          kept.push(point);
        }
        if (kept.length < 3) continue;
        parts.push('M' + kept.map(p => `${p[0]} ${p[1]}`).join('L') + 'Z');
      }
    }
  }
  return { height, d: parts.join('') };
}

// Zwaartepunt van de grootste ring (in graden; goed genoeg voor een stip per land).
function centroid(country) {
  let best = null, bestArea = 0;
  for (const polygon of country.polygons) {
    const ring = polygon[0];
    let area = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
      const cross = x0 * y1 - x1 * y0;
      area += cross; cx += (x0 + x1) * cross; cy += (y0 + y1) * cross;
    }
    if (Math.abs(area) > bestArea) { bestArea = Math.abs(area); best = [cx / (3 * area), cy / (3 * area)]; }
  }
  return best ? best.map(value => Math.round(value * 100) / 100) : null;
}

const codes = JSON.parse(fs.readFileSync(codesFile, 'utf8'));
const alpha2 = new Map(codes.map(([a2, , numeric]) => [String(numeric).padStart(3, '0'), a2]));

const out = { bron: 'Natural Earth via world-atlas 2.0.2 (publiek domein); Mercator, vereenvoudigd door scripts/wereldkaart-genereren.js', breedte: WIDTH, views: {}, landen: {} };
for (const view of VIEWS) {
  const countries = decode(JSON.parse(fs.readFileSync(path.join(atlasDir, view.source), 'utf8')));
  const { height, d } = pathFor(countries, view);
  out.views[view.key] = { label: view.label, bbox: view.bbox, hoogte: height, d };
  if (view.key === 'europa') {
    for (const country of decode(JSON.parse(fs.readFileSync(path.join(atlasDir, 'countries-50m.json'), 'utf8')))) {
      const code = alpha2.get(String(country.id || '').padStart(3, '0'));
      const point = code ? centroid(country) : null;
      if (code && point) out.landen[code] = point;
    }
  }
}
// Frankrijk en Noorwegen hebben in Natural Earth geen numerieke code.
const named = { France: 'FR', Norway: 'NO', Kosovo: 'XK' };
for (const country of decode(JSON.parse(fs.readFileSync(path.join(atlasDir, 'countries-50m.json'), 'utf8')))) {
  const code = named[country.name];
  if (code && !out.landen[code]) out.landen[code] = centroid(country);
}
fs.writeFileSync(OUTPUT, JSON.stringify(out) + '\n');
console.log(`Geschreven: ${path.relative(process.cwd(), OUTPUT)} (${Math.round(fs.statSync(OUTPUT).size / 1024)} kB)`);
