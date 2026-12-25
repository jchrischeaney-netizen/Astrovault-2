import * as Astronomy from 'astronomy-engine'
import { getAllObjects, CATEGORIES } from '../../data/celestialObjects.js'
import { DISTANCES_LY } from '../../data/objectDistances.js'
import POSITIONS from '../../data/skymap/objects.json'

export const LY_PER_AU = 1 / 63241.077
const KM_PER_AU = 149597870.7

const ALL = getAllObjects()
const BY_NAME = new Map(ALL.map(o => [o.name, o]))

// Normalise designations so "m 31", "NGC7000", "ngc 0224" and "Sh 2-101" match.
const norm = s => String(s || '')
  .toLowerCase()
  .replace(/[\s_]+/g, '')
  .replace(/^sh2?-?/, 'sh2-')
  .replace(/^([a-z]+)0+(\d)/, '$1$2')
const BY_NORM = new Map()
for (const o of ALL) {
  BY_NORM.set(norm(o.name), o)
  if (o.common) BY_NORM.set(norm(o.common), o)
}

// Other everyday names people type in
const ALIASES = {
  'western veil nebula': 'NGC 6960', 'western veil': 'NGC 6960', 'west veil nebula': 'NGC 6960',
  'eastern veil': 'NGC 6992', 'east veil nebula': 'NGC 6992', "pickering's triangle": 'NGC 6979',
}
for (const [alias, name] of Object.entries(ALIASES)) if (BY_NAME.has(name) && !BY_NORM.has(norm(alias))) BY_NORM.set(norm(alias), BY_NAME.get(name))

export function findCatalogObject(name) {
  return BY_NAME.get(name) || BY_NORM.get(norm(name)) || null
}

// ── Type styling ──
export const TYPE_GROUPS = [
  { key: 'galaxy', label: 'Galaxies', color: '#ffc857', test: t => /galax|magellanic/i.test(t) },
  { key: 'emission', label: 'Emission nebulae', color: '#ff5d8f', test: t => /emission|star.?forming/i.test(t) },
  { key: 'reflection', label: 'Reflection nebulae', color: '#6fa8ff', test: t => /reflection/i.test(t) },
  { key: 'planetary', label: 'Planetary nebulae', color: '#3ee6c1', test: t => /planetary nebula/i.test(t) },
  { key: 'snr', label: 'Supernova remnants', color: '#ff8c42', test: t => /supernova/i.test(t) },
  { key: 'dark', label: 'Dark nebulae', color: '#b89cf0', test: t => /dark/i.test(t) },
  { key: 'globular', label: 'Globular clusters', color: '#ffb38a', test: t => /globular/i.test(t) },
  { key: 'cluster', label: 'Star clusters & stars', color: '#9fd8ff', test: t => /cluster|asterism|star|double/i.test(t) },
  { key: 'solar', label: 'Solar System', color: '#f4e285', test: () => false },
  { key: 'other', label: 'Other', color: '#d0d8e8', test: () => true },
]
export function typeGroup(type, category) {
  if (category === CATEGORIES.SOLAR_SYSTEM) return TYPE_GROUPS.find(g => g.key === 'solar')
  return TYPE_GROUPS.find(g => g.test(type || '')) || TYPE_GROUPS[TYPE_GROUPS.length - 1]
}

// ── Coordinates ──
const D2R = Math.PI / 180
// ICRS (J2000 equatorial) → galactic rotation matrix
const EQ2GAL = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.4448296300, 0.7469822445],
  [-0.8676661490, -0.1980763734, 0.4559837762],
]
export function eqUnit(raDeg, decDeg) {
  const a = raDeg * D2R, d = decDeg * D2R
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)]
}
export function eqToGal(v) {
  return EQ2GAL.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2])
}
export function galToEq(g) {
  return [0, 1, 2].map(i => EQ2GAL[0][i] * g[0] + EQ2GAL[1][i] * g[1] + EQ2GAL[2][i] * g[2])
}
// Scene frames. Sky: x→RA 0h, y→north celestial pole, z→RA 18h (east on the left
// when viewed from inside). Galaxy: x→galactic centre, y→north galactic pole,
// z→anti-rotation direction (l = 270°).
export const eqToScene = v => [v[0], v[2], -v[1]]
export const galToScene = g => [g[0], g[2], -g[1]]

// ── Solar System positions at the capture date ──
const BODIES = {
  Sun: 'Sun', Moon: 'Moon', Mercury: 'Mercury', Venus: 'Venus', Mars: 'Mars',
  Jupiter: 'Jupiter', Saturn: 'Saturn', Uranus: 'Uranus', Neptune: 'Neptune', Pluto: 'Pluto',
  Titan: 'Saturn', Enceladus: 'Saturn',
}
const JUPITER_MOONS = { Io: 'io', Europa: 'europa', Ganymede: 'ganymede', Callisto: 'callisto' }

function solarPosition(name, dateStr) {
  const date = new Date(String(dateStr).slice(0, 10) + 'T04:00:00Z')
  if (isNaN(date)) return null
  let vec
  if (JUPITER_MOONS[name]) {
    const j = Astronomy.GeoVector('Jupiter', date, true)
    const m = Astronomy.JupiterMoons(date)[JUPITER_MOONS[name]]
    vec = new Astronomy.Vector(j.x + m.x, j.y + m.y, j.z + m.z, j.t)
  } else if (BODIES[name]) {
    vec = Astronomy.GeoVector(BODIES[name], date, true)
  } else {
    return null
  }
  const eq = Astronomy.EquatorFromVector(vec)
  return { ra: eq.ra * 15, dec: eq.dec, au: eq.dist, approx: name === 'Titan' || name === 'Enceladus' }
}

// ── Build the list of the user's targets ──
export function buildTargets(observations) {
  const groups = new Map()
  for (const o of observations) {
    const cat = findCatalogObject(o.object_name)
    const key = cat ? cat.name : o.object_name
    if (!groups.has(key)) groups.set(key, { key, cat, obs: [] })
    groups.get(key).obs.push(o)
  }

  const located = []
  const unlocated = []
  for (const { key, cat, obs } of groups.values()) {
    obs.sort((a, b) => String(b.capture_date).localeCompare(String(a.capture_date)))
    const latest = obs[0]
    const type = cat?.type || latest.object_type || ''
    const category = cat?.category || latest.object_category
    const base = {
      id: key,
      name: key,
      common: cat?.common || null,
      type,
      category,
      group: typeGroup(type, category),
      observations: obs,
      image: obs.find(o => o.image_key)?.image_key || null,
    }
    if (category === CATEGORIES.SOLAR_SYSTEM) {
      const pos = solarPosition(key, latest.capture_date)
      if (!pos) { unlocated.push({ ...base, reason: 'Position not available for this body' }); continue }
      located.push({
        ...base, ra: pos.ra, dec: pos.dec, constellation: null,
        distanceLy: pos.au * LY_PER_AU, au: pos.au, km: pos.au * KM_PER_AU,
        solar: true, approxPosition: pos.approx, positionDate: latest.capture_date,
      })
      continue
    }
    const p = cat && POSITIONS[cat.name]
    const dist = cat && DISTANCES_LY[cat.name]
    if (!p) { unlocated.push({ ...base, reason: 'Not in the built-in catalogue' }); continue }
    located.push({ ...base, ra: p[0], dec: p[1], constellation: p[2], distanceLy: dist || null })
  }
  located.sort((a, b) => (a.distanceLy ?? Infinity) - (b.distanceLy ?? Infinity))
  return { located, unlocated }
}

// Catalogue objects (for the "show all" layer), minus the user's own targets
export function catalogueTargets(excludeNames) {
  const out = []
  for (const o of ALL) {
    if (excludeNames.has(o.name)) continue
    const p = POSITIONS[o.name]
    if (!p) continue
    out.push({
      id: `cat:${o.name}`, name: o.name, common: o.common || null, type: o.type,
      category: o.category, group: typeGroup(o.type, o.category),
      ra: p[0], dec: p[1], constellation: p[2], distanceLy: DISTANCES_LY[o.name] || null,
      observations: [], catalogueOnly: true,
    })
  }
  return out
}
