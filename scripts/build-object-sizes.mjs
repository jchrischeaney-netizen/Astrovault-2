// Builds src/data/skymap/sizes.json: apparent size of each catalogue object,
// as name → [major axis, minor axis] in arcminutes.
//
//   node scripts/build-object-sizes.mjs <OpenNGC database_files dir>
//
// Source: OpenNGC (CC BY-SA 4.0). Objects it has no size for, or that it
// doesn't list, use the hand-entered approximate values in MANUAL.
import fs from 'node:fs'
import path from 'node:path'
import { getAllObjects, CATEGORIES } from '../src/data/celestialObjects.js'

const dir = process.argv[2]
const read = f => {
  const [h, ...l] = fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n')
  const c = h.split(';')
  return l.map(x => Object.fromEntries(x.split(';').map((v, i) => [c[i], v])))
}
const rows = [...read('NGC.csv'), ...read('addendum.csv')]
const byName = new Map(rows.map(r => [r.Name, r]))
const byM = new Map()
for (const r of rows) if (r.M && r.Type !== 'Dup' && !byM.has(+r.M)) byM.set(+r.M, r)
const ALIAS = { M102: 'NGC5866', 'Cr 399': 'Cl399', 'Mel 111': 'Mel111', B33: 'B033' }

// Approximate, hand-entered (arcminutes)
const MANUAL = {
  // whole-nebula sizes where the catalogue lists only the bright core or a cluster
  M8: [90, 40], M16: [35, 28], M17: [46, 37], M20: [28, 28], M24: [90, 60], M40: [2, 1], M42: [85, 60], M43: [20, 15],
  M45: [110, 110], M73: [3, 2], M27: [8, 5.6], M57: [2.5, 2], M97: [3.4, 3.3], M76: [2.7, 1.8], M78: [8, 6],
  B33: [8, 6], B72: [30, 20], B143: [60, 40], B150: [60, 20], 'LDN 1235': [150, 50], 'LDN 1622': [60, 45],
  'Sh2-101': [18, 12], 'Sh2-129': [140, 100], 'Ou 4': [70, 15], 'Sh2-132': [40, 30], 'Sh2-136': [6, 4], 'Sh2-155': [50, 30],
  'Sh2-157': [60, 50], 'Sh2-240': [180, 180], 'Sh2-264': [390, 390], 'Sh2-276': [600, 600], 'Sh2-308': [40, 40],
  'Mel 20': [300, 200], 'Stock 2': [60, 60], 'Kemble 1': [150, 20], 'Abell 426': [60, 40], 'Abell 1656': [100, 80], 'Abell 2151': [60, 40],
  "Markarian's Chain": [90, 40], 'Leo Triplet': [40, 35], LMC: [645, 550], 'Milky Way Core': [900, 600],
  'IC 59': [10, 5], 'IC 63': [10, 3], 'IC 405': [37, 19], 'IC 410': [40, 30], 'IC 417': [13, 10], 'IC 434': [60, 10], 'IC 443': [50, 40],
  'IC 1318': [120, 90], 'IC 1396': [170, 140], 'IC 1795': [40, 20], 'IC 1805': [100, 90], 'IC 1848': [100, 60], 'IC 2118': [180, 60], 'IC 2177': [120, 40],
  'IC 2944': [75, 60], 'IC 4592': [150, 60], 'IC 4604': [270, 180], 'IC 4628': [90, 60], 'IC 5070': [60, 50], 'IC 5146': [12, 12],
  'NGC 281': [35, 30], 'NGC 1333': [6, 3], 'NGC 1499': [160, 40], 'NGC 1977': [20, 10], 'NGC 2024': [30, 30], 'NGC 2070': [40, 25], 'NGC 2174': [40, 30],
  'NGC 2237': [80, 60], 'NGC 2244': [24, 24], 'NGC 2246': [80, 60], 'NGC 2264': [60, 30], 'NGC 2359': [16, 8], 'NGC 3372': [120, 120], 'NGC 6188': [20, 12],
  'NGC 6334': [40, 23], 'NGC 6357': [40, 30], 'NGC 6820': [40, 30], 'NGC 6888': [20, 10], 'NGC 6960': [70, 6], 'NGC 6979': [45, 30], 'NGC 6992': [60, 8], 'NGC 6995': [12, 12],
  'NGC 7000': [120, 100], 'NGC 7023': [18, 18], 'NGC 7129': [7, 7], 'NGC 7293': [25, 25], 'NGC 7320': [4, 4], 'NGC 7380': [25, 25], 'NGC 7635': [15, 8], 'NGC 7822': [60, 30],
}
const out = {}, missing = []
for (const o of getAllObjects()) {
  if (o.category === CATEGORIES.SOLAR_SYSTEM) continue
  if (MANUAL[o.name]) { out[o.name] = MANUAL[o.name]; continue }
  let r = ALIAS[o.name] ? byName.get(ALIAS[o.name]) : o.category === CATEGORIES.MESSIER ? byM.get(+o.name.slice(1))
    : byName.get(o.name.split(' ')[0] + (o.name.split(' ')[1] || '').padStart(4, '0'))
  if (r?.Type === 'Dup') r = byName.get(r.NGC ? `NGC${r.NGC.padStart(4, '0')}` : `IC${r.IC.padStart(4, '0')}`)
  const a = parseFloat(r?.MajAx), b = parseFloat(r?.MinAx)
  if (!(a > 0)) { missing.push(o.name); continue }
  out[o.name] = [a, b > 0 ? b : a]
}
if (missing.length) console.warn('No size for:', missing.join(', '))
fs.writeFileSync('src/data/skymap/sizes.json', JSON.stringify(out))
console.log(Object.keys(out).length, 'sizes')
