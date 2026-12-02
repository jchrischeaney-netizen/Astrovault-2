// Procedural Milky Way, in thousands of light-years (kly), galactocentric.
// Scene frame: +x from the Sun towards the galactic centre, +y north galactic
// pole. The Sun sits at (-R0, 0, 0). Rotation is clockwise seen from +y
// (azimuth φ = atan2(z, x) increases with rotation), so trailing arms have
// radius growing as φ decreases.
//
// The model follows the commonly used four-arm logarithmic-spiral picture
// (pitch ≈ 12°) with a central bar at ~27° to the Sun–centre line and the
// local Orion Spur. It's an artistic rendering, but the scale, the Sun's
// position and the arm layout are realistic.

export const R0 = 26.7 // Sun–galactic centre distance, kly
const PITCH = 12 * Math.PI / 180
const K = Math.tan(PITCH)
const SAG_AT_SUN = 21.5 // Sagittarius–Carina arm radius at the Sun's azimuth
const ARM_STEP = Math.exp(K * Math.PI / 2)
const BAR_ANGLE = 27 * Math.PI / 180

export const ARMS = [
  { name: 'Scutum–Centaurus Arm', j: -1, color: [0.75, 0.85, 1.0] },
  { name: 'Sagittarius–Carina Arm', j: 0, color: [0.8, 0.88, 1.0] },
  { name: 'Perseus Arm', j: 1, color: [0.78, 0.86, 1.0] },
  { name: 'Norma–Outer Arm', j: 2, color: [0.72, 0.8, 1.0] },
]

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

// azimuth of arm j at radius r
export const armPhi = (j, r) => Math.PI - Math.log(r / (SAG_AT_SUN * Math.pow(ARM_STEP, j))) / K
export const polar = (r, phi) => [r * Math.cos(phi), r * Math.sin(phi)]

export function buildGalaxy(count = 70000) {
  const rand = mulberry32(42)
  const gauss = () => {
    let u = 0, v = 0
    while (u === 0) u = rand()
    while (v === 0) v = rand()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
  const pos = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const size = new Float32Array(count)
  let i = 0
  const put = (x, y, z, c, s) => {
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2]
    size[i] = s
    i++
  }
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
  const warm = [1.0, 0.82, 0.55]
  const gold = [1.0, 0.9, 0.7]
  const pink = [1.0, 0.42, 0.62]
  const white = [0.92, 0.95, 1.0]

  const nBulge = Math.floor(count * 0.16)
  const nArms = Math.floor(count * 0.5)
  const nSpur = Math.floor(count * 0.025)
  const nDisk = count - nBulge - nArms - nSpur

  // Bulge + bar
  const barDir = [-Math.cos(BAR_ANGLE), -Math.sin(BAR_ANGLE)] // near end towards l > 0
  for (let n = 0; n < nBulge; n++) {
    let x, y, z
    if (rand() < 0.55) {
      const a = gauss() * 9, b = gauss() * 3
      x = barDir[0] * a - barDir[1] * b
      z = barDir[1] * a + barDir[0] * b
      y = gauss() * 1.6
    } else {
      const r = Math.abs(gauss()) * 4.5
      const th = rand() * Math.PI * 2, ph = Math.acos(2 * rand() - 1)
      x = r * Math.sin(ph) * Math.cos(th); z = r * Math.sin(ph) * Math.sin(th); y = r * Math.cos(ph) * 0.55
    }
    const d = Math.hypot(x, y, z)
    put(x, y, z, mix(gold, warm, Math.min(1, d / 10)).map(v => v * 0.55), 1.2 + rand() * 1.0)
  }

  // Spiral arms
  for (let n = 0; n < nArms; n++) {
    const arm = ARMS[Math.floor(rand() * ARMS.length)]
    const r = 9 + Math.pow(rand(), 1.35) * 46
    const phi = armPhi(arm.j, r)
    const spread = 0.9 + r * 0.045
    const off = gauss() * spread
    const [cx, cz] = polar(r + off, phi + gauss() * 0.02)
    const y = gauss() * (0.25 + r * 0.006)
    const hii = rand() < 0.07 && Math.abs(off) < spread * 0.6
    const inner = Math.min(1, (r - 6) / 16) // inner arms fade into the bulge glow
    const c = hii ? pink : mix(mix(warm, white, inner), arm.color, rand() * inner)
    put(cx, y, cz, c.map(v => v * (0.45 + 0.55 * inner)), hii ? 2.2 + rand() * 1.5 : 0.9 + rand() * 1.1)
  }

  // Orion Spur: a short local arm segment passing just outside the Sun
  for (let n = 0; n < nSpur; n++) {
    const t = rand() * 2 - 1
    const phi = Math.PI + t * 0.32
    const r = 27.3 * Math.exp(-Math.tan(10 * Math.PI / 180) * (phi - Math.PI)) + gauss() * 1.4
    const [x, z] = polar(r, phi)
    const hii = rand() < 0.06
    put(x, gauss() * 0.35, z, (hii ? pink : white).map(v => v * 0.55), hii ? 1.8 : 0.7 + rand() * 0.8)
  }

  // Diffuse exponential disk
  for (let n = 0; n < nDisk; n++) {
    const r = -11 * Math.log(rand() * rand()) + 2
    if (r > 60) { n--; continue }
    const phi = rand() * Math.PI * 2
    const [x, z] = polar(r, phi)
    const c = mix(warm, white, Math.min(1, r / 30)).map(v => v * (0.35 + 0.65 * Math.min(1, r / 18)))
    put(x, gauss() * 0.7, z, c, 0.7 + rand() * 0.8)
  }

  return { positions: pos, colors: col, sizes: size }
}

export function armLabels() {
  const labels = ARMS.map(a => {
    const r = a.j === -1 ? 18 : a.j === 0 ? 24 : a.j === 1 ? 36 : 47
    const [x, z] = polar(r, armPhi(a.j, r))
    return { name: a.name, pos: [x, 0, z] }
  })
  const [sx, sz] = polar(28.2, Math.PI + 0.22)
  labels.push({ name: 'Orion Spur', pos: [sx, 0, sz] })
  labels.push({ name: 'Galactic Centre', pos: [0, 0, 0] })
  return labels
}
