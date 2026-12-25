// The Sun, planets and major moons: sizes, real positions and orientations.
//
// Planets, our Moon and Jupiter's four large moons come from astronomy-engine.
// The other moons all keep one face to their planet, so the IAU's published
// rotation of each moon (Archinal et al. 2011) also says where it is on its orbit:
// opposite the direction its prime meridian points. Checked against Io, Europa,
// Ganymede and Callisto this is good to within 3 degrees; orbits are drawn as circles.
import * as Astronomy from 'astronomy-engine'
import { eqToGal, galToScene, LY_PER_AU } from '../targets.js'

export const AU = LY_PER_AU / 1000                 // in kly, the scene's unit
export const KM = AU / 149597870.7
const D = Math.PI / 180

// r km, f flattening, col marker colour, map texture name
export const BODIES = [
  { id: 'Sun', kind: 'sun', r: 695700, col: '#ffd98a', type: 'Star', fact: 'A ball of glowing gas 109 times as wide as Earth, holding 99.8% of the Solar System\u2019s mass.' },
  { id: 'Mercury', kind: 'rock', r: 2439.7, col: '#b9aea2', type: 'Planet', fact: 'The smallest planet, with days near 430 \u00b0C and nights near \u2212180 \u00b0C.' },
  { id: 'Venus', kind: 'cloud', r: 6051.8, col: '#f0d9a0', type: 'Planet', fact: 'Wrapped in thick clouds that trap heat: the surface is about 465 \u00b0C.' },
  { id: 'Earth', kind: 'earth', r: 6378.1, f: 0.00335, col: '#7db8ff', type: 'Planet', fact: 'Home. Every photo in your vault was taken from here.' },
  { id: 'Mars', kind: 'rock', r: 3396.2, f: 0.00589, col: '#e8835a', type: 'Planet', air: [0.85, 0.55, 0.38, 0.35], fact: 'A cold desert with the tallest volcano known, Olympus Mons, about 22 km high.' },
  { id: 'Jupiter', kind: 'gas', r: 71492, f: 0.06487, col: '#e6c39a', type: 'Planet', fact: 'More massive than all the other planets together. The Great Red Spot is wider than Earth.' },
  { id: 'Saturn', kind: 'gas', r: 60268, f: 0.09796, col: '#ecd9a0', type: 'Planet', rings: 2.27, fact: 'Its rings span about 280,000 km yet are mostly tens of metres thick.' },
  { id: 'Uranus', kind: 'gas', r: 25559, f: 0.02293, col: '#a9e2e6', type: 'Planet', rings: 2.0, fact: 'Tipped on its side: its poles take turns facing the Sun for decades.' },
  { id: 'Neptune', kind: 'gas', r: 24764, f: 0.01708, col: '#6f9bff', type: 'Planet', fact: 'The farthest planet, with the fastest winds measured: about 2,000 km/h.' },
  { id: 'Pluto', kind: 'rock', r: 1188.3, col: '#dcc3a4', type: 'Dwarf Planet', air: [0.35, 0.5, 0.8, 0.12], fact: 'A dwarf planet with a heart-shaped plain of nitrogen ice.' },

  { id: 'Moon', of: 'Earth', kind: 'rock', r: 1737.4, a: 384400, col: '#d9d9de', fact: 'It always shows us the same face. Fly round to see the side you can\u2019t photograph.' },
  { id: 'Phobos', of: 'Mars', kind: 'rock', r: 11.1, shape: [13.0, 11.4, 9.1], a: 9376, col: '#a5978a', fact: 'A 22 km lump that circles Mars three times a day.' },
  { id: 'Deimos', of: 'Mars', kind: 'rock', r: 6.2, shape: [7.8, 6.0, 5.1], a: 23463, col: '#b5a898', fact: 'Mars\u2019s smaller moon, only about 12 km across.' },
  { id: 'Io', of: 'Jupiter', kind: 'rock', r: 1821.6, a: 421800, col: '#f0dc7a', fact: 'The most volcanic world known: hundreds of volcanoes, coloured by sulphur.' },
  { id: 'Europa', of: 'Jupiter', kind: 'rock', r: 1560.8, a: 671100, col: '#e2d3bd', fact: 'Cracked ice over a salty ocean that may hold more water than Earth\u2019s.' },
  { id: 'Ganymede', of: 'Jupiter', kind: 'rock', r: 2631.2, a: 1070400, col: '#b9ac9b', fact: 'The largest moon of all, bigger than Mercury.' },
  { id: 'Callisto', of: 'Jupiter', kind: 'rock', r: 2410.3, a: 1882700, col: '#93867a', fact: 'One of the most heavily cratered surfaces known.' },
  { id: 'Mimas', of: 'Saturn', kind: 'rock', r: 198.2, a: 185540, col: '#cfcfcf', fact: 'Its giant crater Herschel is a third as wide as the moon itself.' },
  { id: 'Enceladus', of: 'Saturn', kind: 'rock', r: 252.1, a: 238040, col: '#f2f6fa', fact: 'Bright ice, with jets of ocean water spraying from its south pole.' },
  { id: 'Tethys', of: 'Saturn', kind: 'rock', r: 531.1, a: 294670, col: '#dfdfdf', fact: 'Almost pure water ice, split by a canyon most of the way round.' },
  { id: 'Dione', of: 'Saturn', kind: 'rock', r: 561.4, a: 377420, col: '#d6d4d0', fact: 'Bright ice cliffs streak one of its faces.' },
  { id: 'Rhea', of: 'Saturn', kind: 'rock', r: 763.8, a: 527070, col: '#d0ccc6', fact: 'Saturn\u2019s second-largest moon, a cratered ball of ice and rock.' },
  { id: 'Titan', of: 'Saturn', kind: 'cloud', r: 2574.7, a: 1221870, col: '#e8b060', fact: 'The only moon with a thick atmosphere. Lakes of liquid methane lie under the haze.' },
  { id: 'Iapetus', of: 'Saturn', kind: 'rock', r: 734.5, a: 3560840, col: '#b7aa98', fact: 'Half as dark as coal, half as bright as snow.' },
  { id: 'Miranda', of: 'Uranus', kind: 'rock', r: 235.8, a: 129900, col: '#c9cbcd', fact: 'A patchwork world with cliffs up to about 20 km high.' },
  { id: 'Ariel', of: 'Uranus', kind: 'rock', r: 578.9, a: 190900, col: '#cfd2d4', fact: 'The brightest of Uranus\u2019s moons, crossed by long valleys.' },
  { id: 'Umbriel', of: 'Uranus', kind: 'rock', r: 584.7, a: 266000, col: '#8f9194', fact: 'The darkest of Uranus\u2019s large moons.' },
  { id: 'Titania', of: 'Uranus', kind: 'rock', r: 788.9, a: 436300, col: '#c4bab2', fact: 'The largest moon of Uranus.' },
  { id: 'Oberon', of: 'Uranus', kind: 'rock', r: 761.4, a: 583500, col: '#b5a9a1', fact: 'The outermost of Uranus\u2019s large moons.' },
  { id: 'Triton', of: 'Neptune', kind: 'rock', r: 1353.4, a: 354760, col: '#e6d6d2', fact: 'It orbits backwards, so Neptune probably captured it. Nitrogen geysers erupt from its surface.' },
  { id: 'Charon', of: 'Pluto', kind: 'rock', r: 606, a: 19591, col: '#b3aaa4', fact: 'Half the width of Pluto. The two always face each other.' },
]
for (const b of BODIES) if (b.of) b.type = `Moon of ${b.of}`
export const BODY = new Map(BODIES.map(b => [b.id, b]))

// Pole (RA, dec) and prime meridian of the tidally locked moons
const s = x => Math.sin(x * D), c = x => Math.cos(x * D)
const M1 = d => 169.51 - 0.4357640 * d, M3 = d => 53.47 - 0.0181510 * d
const S3 = T => 177.40 - 36505.5 * T, S4 = T => 300 - 7225.9 * T, S5 = T => 316.45 + 506.2 * T, S6 = T => 345.20 - 1016.3 * T, N7 = T => 177.85 + 52.316 * T
export const LOCKED = {
  Phobos: (d, T) => [317.68 - 0.108 * T + 1.79 * s(M1(d)), 52.90 - 0.061 * T - 1.08 * c(M1(d)), 35.06 + 1128.8445850 * d + 8.864 * T * T - 1.42 * s(M1(d))],
  Deimos: (d, T) => [316.65 - 0.108 * T + 2.98 * s(M3(d)), 53.52 - 0.061 * T - 1.78 * c(M3(d)), 79.41 + 285.1618970 * d - 0.52 * T * T - 2.58 * s(M3(d))],
  Io: d => [268.05, 64.50, 200.39 + 203.4889538 * d],
  Europa: d => [268.08, 64.51, 36.022 + 101.3747235 * d],
  Ganymede: d => [268.20, 64.57, 44.064 + 50.3176081 * d],
  Callisto: d => [268.72, 64.83, 259.51 + 21.5710715 * d],
  Mimas: (d, T) => [40.66 + 13.56 * s(S3(T)), 83.52 - 1.53 * c(S3(T)), 333.46 + 381.9945550 * d - 13.48 * s(S3(T)) - 44.85 * s(S5(T))],
  Enceladus: d => [40.66, 83.52, 6.32 + 262.7318996 * d],
  Tethys: (d, T) => [40.66 + 9.66 * s(S4(T)), 83.52 - 1.09 * c(S4(T)), 8.95 + 190.6979085 * d - 9.60 * s(S4(T)) + 2.23 * s(S5(T))],
  Dione: d => [40.66, 83.52, 357.6 + 131.5349316 * d],
  Rhea: (d, T) => [40.38 + 3.10 * s(S6(T)), 83.55 - 0.35 * c(S6(T)), 235.16 + 79.6900478 * d - 3.08 * s(S6(T))],
  Titan: d => [39.4827, 83.4279, 186.5855 + 22.5769768 * d],
  Iapetus: (d, T) => [318.16 - 3.949 * T, 75.03 - 1.143 * T, 355.2 + 4.5379572 * d],
  Miranda: d => [257.43, -15.08, 30.70 - 254.6906892 * d],
  Ariel: d => [257.43, -15.10, 156.22 - 142.8356681 * d],
  Umbriel: d => [257.43, -15.10, 108.05 - 86.8688923 * d],
  Titania: d => [257.43, -15.10, 77.74 - 41.3514316 * d],
  Oberon: d => [257.43, -15.10, 6.77 - 26.7394932 * d],
  Triton: (d, T) => [299.36 - 32.35 * s(N7(T)) - 6.28 * s(2 * N7(T)), 41.17 + 22.55 * c(N7(T)) + 2.10 * c(2 * N7(T)), 296.53 - 61.2572637 * d + 22.25 * s(N7(T)) + 6.73 * s(2 * N7(T))],
  Charon: d => [132.993, -6.163, 122.695 + 56.3625225 * d],
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l) }
export const eqjToScene = v => galToScene(eqToGal(v))

// body axes in equatorial coordinates: x prime meridian, y 90° east, z north pole
export function axes([ra, dec, w]) {
  const a = ra * D, e = dec * D, W = w * D
  const z = [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)]
  const node = [-Math.sin(a), Math.cos(a), 0], q = cross(z, node)
  const x = node.map((v, i) => v * Math.cos(W) + q[i] * Math.sin(W))
  return { x, y: cross(z, x), z }
}

const HELIO = { Mercury: 1, Venus: 1, Earth: 1, Mars: 1, Jupiter: 1, Saturn: 1, Uranus: 1, Neptune: 1, Pluto: 1 }
const GALILEAN = { Io: 'io', Europa: 'europa', Ganymede: 'ganymede', Callisto: 'callisto' }

// Where everything is and how it is turned. Positions in kly from the Sun, scene axes.
export function solarState(date) {
  const time = Astronomy.MakeTime(date), d = time.tt, T = d / 36525, out = {}
  const put = (id, eq, ax) => { out[id] = { pos: eqjToScene(eq).map(v => v * AU), x: eqjToScene(ax.x), y: eqjToScene(ax.y), z: eqjToScene(ax.z), eq } }
  const spin = id => { const a = Astronomy.RotationAxis(id, time); return axes([a.ra * 15, a.dec, a.spin]) }
  put('Sun', [0, 0, 0], spin('Sun'))
  for (const id in HELIO) { const v = Astronomy.HelioVector(id, time); put(id, [v.x, v.y, v.z], spin(id)) }
  const g = Astronomy.GeoMoon(time), e = out.Earth.eq
  put('Moon', [e[0] + g.x, e[1] + g.y, e[2] + g.z], spin('Moon'))
  const j = Astronomy.JupiterMoons(time)
  for (const id in LOCKED) {
    const ax = axes(LOCKED[id](d, T)), p = out[BODY.get(id).of].eq
    if (GALILEAN[id]) { const m = j[GALILEAN[id]]; put(id, [p[0] + m.x, p[1] + m.y, p[2] + m.z], ax); continue }
    const a = BODY.get(id).a / 149597870.7
    put(id, p.map((v, i) => v - ax.x[i] * a), ax)
  }
  return out
}

// Points along each orbit, relative to what it circles, bunched up near the body
// itself so that the line passes through it exactly. Behind the body first.
export function orbitPath(id, state, date, n = 96) {
  const b = BODY.get(id), pts = []
  const at = k => { const q = k / n; return Math.sign(q) * Math.abs(q) ** 2.2 * Math.PI }
  if (!b.of || id === 'Moon' || GALILEAN[id]) {
    // osculating ellipse from position and velocity
    let r, v, mu
    if (!b.of) { const h = Astronomy.HelioState(id, date); r = [h.x, h.y, h.z]; v = [h.vx, h.vy, h.vz]; mu = 2.9591220828559e-4 } else {
      const h = id === 'Moon' ? Astronomy.GeoMoonState(date) : Astronomy.JupiterMoons(date)[GALILEAN[id]]
      r = [h.x, h.y, h.z]; v = [h.vx, h.vy, h.vz]; mu = id === 'Moon' ? 8.997011e-10 : 2.825345909524226e-7
    }
    const R = Math.hypot(...r), h = cross(r, v), rv = dot(r, v), a = 1 / (2 / R - dot(v, v) / mu)
    const ev = cross(v, h).map((x, i) => x / mu - r[i] / R), e = Math.hypot(...ev)
    const P = e > 1e-6 ? unit(ev) : unit(r), Q = unit(cross(h, P)), E0 = Math.atan2(rv / Math.sqrt(mu * a), 1 - R / a), k = Math.sqrt(1 - e * e)
    const xy = E => P.map((p, i) => a * ((Math.cos(E) - e) * p + k * Math.sin(E) * Q[i]))
    const base = xy(E0)
    for (let i = -n; i <= n; i++) { const p = xy(E0 + at(i)); pts.push(eqjToScene(p.map((v, m) => v + (r[m] - base[m]) * (1 - Math.abs(i) / n))).map(v => v * AU)) }
    return pts
  }
  // circular, in the plane of its own equator; Uranus's and Neptune's go the other way round their IAU pole
  const S = state[id], back = b.of === 'Uranus' || b.of === 'Neptune' ? -1 : 1
  for (let i = -n; i <= n; i++) { const t = at(i) * back; pts.push(S.x.map((x, m) => -(x * Math.cos(t) + S.y[m] * Math.sin(t)) * b.a * KM)) }
  return pts
}
