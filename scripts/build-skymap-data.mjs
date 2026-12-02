// Builds the compact data files used by the Sky Map page.
//
//   node scripts/build-skymap-data.mjs <OpenNGC dir> <d3-celestial data dir>
//
// Sources:
//  - OpenNGC (CC-BY-SA 4.0) https://github.com/mattiaverga/OpenNGC
//    database_files/NGC.csv and addendum.csv: J2000 positions + constellations
//  - d3-celestial (BSD-3-Clause) https://github.com/ofrohn/d3-celestial
//    data/stars.6.json, constellations.lines.json, starnames.json
//
// Writes src/data/skymap/{objects,stars,constellations}.json

import fs from 'node:fs'
import path from 'node:path'
import { getAllObjects, CATEGORIES } from '../src/data/celestialObjects.js'

const [ongcDir, celDir] = process.argv.slice(2)
if (!ongcDir || !celDir) {
  console.error('usage: node scripts/build-skymap-data.mjs <OpenNGC dir> <d3-celestial data dir>')
  process.exit(1)
}
const outDir = path.resolve('src/data/skymap')
fs.mkdirSync(outDir, { recursive: true })

const r3 = x => Math.round(x * 1000) / 1000
const r2 = x => Math.round(x * 100) / 100

// ── OpenNGC ──
function readCsv(file) {
  const [header, ...lines] = fs.readFileSync(file, 'utf8').trim().split('\n')
  const cols = header.split(';')
  return lines.map(l => Object.fromEntries(l.split(';').map((v, i) => [cols[i], v])))
}
const rows = [...readCsv(path.join(ongcDir, 'NGC.csv')), ...readCsv(path.join(ongcDir, 'addendum.csv'))]
const byName = new Map(rows.map(r => [r.Name, r]))
const byMessier = new Map()
for (const r of rows) if (r.M && r.Type !== 'Dup' && !byMessier.has(+r.M)) byMessier.set(+r.M, r)

const hms = s => { const [h, m, sec] = s.split(':').map(Number); return (h + m / 60 + sec / 3600) * 15 }
const dms = s => { const sign = s.startsWith('-') ? -1 : 1; const [d, m, sec] = s.replace(/^[+-]/, '').split(':').map(Number); return sign * (d + m / 60 + sec / 3600) }

function resolve(row, seen = 0) {
  if (!row || seen > 3) return null
  if (row.Type === 'Dup' || !row.RA) {
    const target = row.NGC ? `NGC${row.NGC.padStart(4, '0')}` : row.IC ? `IC${row.IC.padStart(4, '0')}` : null
    return resolve(byName.get(target), seen + 1)
  }
  return row
}

// Objects outside OpenNGC (J2000 RA hours, Dec degrees, constellation)
const MANUAL = {
  M102: 'NGC5866', // OpenNGC treats M102 as a duplicate of M101; we follow the common NGC 5866 identification
  'Cr 399': 'Cl399', 'Mel 111': 'Mel111', B33: 'B033',
  B72: [17.3917, -23.633, 'Oph'], B143: [19.6783, 10.95, 'Aql'], B150: [20.8467, 60.3, 'Cep'],
  'LDN 1235': [22.2167, 73.4, 'Cep'], 'LDN 1622': [5.9064, 1.767, 'Ori'],
  'Sh2-101': [19.9997, 35.283, 'Cyg'], 'Sh2-129': [21.1967, 59.983, 'Cep'], 'Ou 4': [21.1958, 59.967, 'Cep'],
  'Sh2-132': [22.3111, 56.133, 'Cep'], 'Sh2-136': [21.2747, 68.25, 'Cep'], 'Sh2-155': [22.9467, 62.617, 'Cep'],
  'Sh2-157': [23.2678, 60.033, 'Cas'], 'Sh2-240': [5.65, 27.833, 'Tau'], 'Sh2-264': [5.5833, 9.933, 'Ori'],
  'Sh2-276': [5.4583, -3.967, 'Ori'], 'Sh2-308': [6.9036, -23.917, 'CMa'],
  'Mel 20': [3.3667, 48.6, 'Per'], 'Stock 2': [2.25, 59.267, 'Cas'], 'Kemble 1': [3.95, 63.067, 'Cam'],
  'Abell 426': [3.33, 41.5, 'Per'], 'Abell 1656': [12.9969, 27.967, 'Com'], 'Abell 2151': [16.0833, 17.75, 'Her'],
  "Markarian's Chain": [12.45, 13.083, 'Vir'], 'Leo Triplet': [11.3267, 13.217, 'Leo'],
  LMC: [5.3931, -69.75, 'Dor'], 'Milky Way Core': [17.7611, -29.008, 'Sgr'],
}

const objects = {}
const missing = []
for (const o of getAllObjects()) {
  if (o.category === CATEGORIES.SOLAR_SYSTEM) continue
  const manual = MANUAL[o.name]
  if (Array.isArray(manual)) { objects[o.name] = [r3(manual[0] * 15), r3(manual[1]), manual[2]]; continue }
  let row
  if (manual) row = byName.get(manual)
  else if (o.category === CATEGORIES.MESSIER) row = byMessier.get(+o.name.slice(1))
  else {
    const [cat, num] = o.name.split(' ')
    row = byName.get(`${cat}${num.padStart(4, '0')}`)
  }
  row = resolve(row)
  if (!row) { missing.push(o.name); continue }
  objects[o.name] = [r3(hms(row.RA)), r3(dms(row.Dec)), row.Const]
}
if (missing.length) { console.error('Missing positions:', missing); process.exit(1) }
fs.writeFileSync(path.join(outDir, 'objects.json'), JSON.stringify(objects))

// ── Stars: flat [ra, dec, mag, bv, ...] ──
const ra360 = lon => (lon < 0 ? lon + 360 : lon)
const stars = JSON.parse(fs.readFileSync(path.join(celDir, 'stars.6.json'), 'utf8')).features
const names = JSON.parse(fs.readFileSync(path.join(celDir, 'starnames.json'), 'utf8'))
const flat = []
const named = []
for (const f of stars.sort((a, b) => a.properties.mag - b.properties.mag)) {
  const [lon, lat] = f.geometry.coordinates
  const { mag, bv } = f.properties
  flat.push(r2(ra360(lon)), r2(lat), r2(mag), r2(parseFloat(bv) || 0.6))
  const n = names[f.id]?.name
  if (n && mag < 1.6) named.push([n, r2(ra360(lon)), r2(lat)])
}
fs.writeFileSync(path.join(outDir, 'stars.json'), JSON.stringify({ stars: flat, named }))

// ── Constellation lines + label positions ──
const lines = JSON.parse(fs.readFileSync(path.join(celDir, 'constellations.lines.json'), 'utf8')).features
const cons = lines.map(f => {
  const polys = f.geometry.coordinates.map(line => line.flatMap(([lon, lat]) => [r2(ra360(lon)), r2(lat)]))
  // label at the normalised mean of the vertex unit vectors
  let x = 0, y = 0, z = 0
  for (const line of f.geometry.coordinates) for (const [lon, lat] of line) {
    const a = lon * Math.PI / 180, d = lat * Math.PI / 180
    x += Math.cos(d) * Math.cos(a); y += Math.cos(d) * Math.sin(a); z += Math.sin(d)
  }
  const ra = ra360(Math.atan2(y, x) * 180 / Math.PI)
  const dec = Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI
  return { id: f.id, l: [r2(ra), r2(dec)], p: polys }
})
fs.writeFileSync(path.join(outDir, 'constellations.json'), JSON.stringify(cons))

console.log(`objects: ${Object.keys(objects).length}, stars: ${flat.length / 4}, named: ${named.length}, constellations: ${cons.length}`)
