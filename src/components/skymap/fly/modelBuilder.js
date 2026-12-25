// Builds the detailed close-up models: turns a star-free observatory image and a
// published 3D shape into a cloud of glowing gas points.
//
// Coordinates are arcminutes on the sky at the object's distance:
// +x west, +y north, +z towards Earth. The image fixes x, y, colour and
// brightness; the shape recipe ("geo", see models.js) fixes z.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const lerp = (a, b, t) => a + (b - a) * t
const DEG = Math.PI / 180
const rng = seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }

// ── smooth 3D noise, −1…1 ──
function makeNoise(seed) {
  const r = rng(seed), g = Float32Array.from({ length: 4096 }, () => r() * 2 - 1)
  const at = (x, y, z) => g[((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & 4095]
  const n = (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z)
    let u = x - X, v = y - Y, w = z - Z
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w)
    const a = lerp(lerp(at(X, Y, Z), at(X + 1, Y, Z), u), lerp(at(X, Y + 1, Z), at(X + 1, Y + 1, Z), u), v)
    const b = lerp(lerp(at(X, Y, Z + 1), at(X + 1, Y, Z + 1), u), lerp(at(X, Y + 1, Z + 1), at(X + 1, Y + 1, Z + 1), u), v)
    return lerp(a, b, w)
  }
  const fbm = (x, y, z, o) => { let s = 0, a = 1, t = 0; for (let i = 0; i < o; i++) { s += a * n(x, y, z); t += a; a *= 0.52; x = x * 2.03 + 11.3; y = y * 2.03 + 5.1; z = z * 2.03 + 7.7 } return s / t * 1.6 }
  return { n, fbm }
}

// ── shapes: (x, y, brightness 0–1, side −1…1, random 0–1) → depth z ──
// `side` is smooth across the sky, so connected filaments stay connected.
const SHAPES = {
  // Hollow ellipsoid. axes [a, b, c]: a along position angle `pa`, c starts along
  // the line of sight; `inc` tips the a axis towards Earth.
  shell(g) {
    const [a, b, c] = g.axes, [cx, cy] = g.at || [0, 0], th = g.thick ?? 0.12
    const t = (g.pa || 0) * DEG, i = (g.inc || 0) * DEG
    const A = [-Math.sin(t) * Math.cos(i), Math.cos(t) * Math.cos(i), Math.sin(i)]
    const B = [Math.cos(t), Math.sin(t), 0]
    const C = [Math.sin(t) * Math.sin(i), -Math.cos(t) * Math.sin(i), Math.cos(i)]
    const M = (p, q) => A[p] * A[q] / (a * a) + B[p] * B[q] / (b * b) + C[p] * C[q] / (c * c)
    const zz = M(2, 2), xz = M(0, 2), yz = M(1, 2), xx = M(0, 0), yy = M(1, 1), xy = M(0, 1)
    return (x, y, l, side, r) => {
      x -= cx; y -= cy
      const k = 1 - th * r * r // mostly near the outer wall
      const B1 = xz * x + yz * y, C1 = xx * x * x + yy * y * y + 2 * xy * x * y - k * k
      const D = B1 * B1 - zz * C1
      const mid = -B1 / zz
      // gas just outside the outline hugs the rim
      if (D <= 0) return mid
      const s = Math.sqrt(D) / zz
      const f = g.front ?? 0.5
      const q = side * 0.5 + 0.5
      return mid + s * (q < f ? 1 : -1) * lerp(1, 0.86, Math.abs(r - 0.5))
    }
  },
  // Ring-shaped wall around a wind-blown hole, on a tilted sheet
  // (tilt = degrees out of the plane of the sky; `near` = position angle of the near side)
  ring(g) {
    const [cx, cy] = g.at || [0, 0], s = Math.tan((g.tilt || 0) * DEG), n = (g.near || 0) * DEG
    const nx = -Math.sin(n), ny = Math.cos(n)
    return (x, y, l, side) => {
      x -= cx; y -= cy
      const r = Math.hypot(x, y)
      const u = clamp((r - g.hole) / (g.r - g.hole), -1, 1.6)
      // walls: open at the hole, tallest part-way out, closing at the edge
      const h = g.height * Math.sqrt(Math.max(0, 1 - u * u * 0.72)) * smooth(-1, 0.2, u)
      return (x * nx + y * ny) * s + side * h
    }
  },
  // Concave face of a cloud, lit from the front (a "blister")
  bowl(g) {
    const [cx, cy] = g.at, o = (g.open || 0) * DEG, ox = -Math.sin(o), oy = Math.cos(o)
    return (x, y, l, side) => {
      x -= cx; y -= cy
      const r = Math.hypot(x, y) / g.r, along = (x * ox + y * oy) / g.r // towards the open side
      let z = g.depth * (-1 + 1.25 * r * r * (1 - 0.65 * clamp(along + 0.2, 0, 1)) )
      z = Math.min(z, g.depth * 0.75)
      for (const b of g.bumps || []) { // ridges and embedded clouds
        const dx = x - b.at[0], dy = y - b.at[1], t = (b.pa || 0) * DEG
        const p = (-dx * Math.sin(t) + dy * Math.cos(t)) / b.len, q = (dx * Math.cos(t) + dy * Math.sin(t)) / b.wide
        z += b.up * Math.exp(-p * p - q * q)
      }
      return z + side * g.depth * 0.16 + (l > 0.02 && side > 0.62 ? g.veil || 0 : 0)
    }
  },
  // Irregular cloud faces: no published depth, so relief follows the structure
  cloud(g) { return (x, y, l, side) => side * g.depth },
  // Inner disc and an outer ring crossing it at a steep angle (Helix)
  crossed(g) {
    const plane = (tilt, near) => { const s = Math.tan(tilt * DEG), n = near * DEG; return (x, y) => (-x * Math.sin(n) + y * Math.cos(n)) * s }
    const inner = plane(g.inner.tilt, g.inner.near), outer = plane(g.outer.tilt, g.outer.near)
    return (x, y, l, side) => {
      const r = Math.hypot(x, y)
      const k = smooth(g.inner.r * 0.86, g.inner.r * 1.12, r + side * g.inner.r * 0.16)
      // tenuous gas rises along the disc's axis inside the hole
      const plume = side * g.plume * smooth(g.inner.r, 0, r)
      return lerp(inner(x, y) + side * g.inner.h + plume, clamp(outer(x, y), -g.outer.r, g.outer.r) + side * g.outer.h, k)
    }
  },
}

function shapeOf(geo) {
  const parts = (Array.isArray(geo) ? geo : [geo]).map(g => ({ g, z: SHAPES[g.form](g) }))
  if (parts.length === 1) return parts[0].z
  // several components: the first whose outline (`within` arcmin of `at`) holds the point
  return (x, y, l, side, r) => {
    for (const { g, z } of parts) {
      if (!g.within) return z(x, y, l, side, r)
      const d = Math.hypot(x - g.at[0], y - g.at[1]) / g.within
      // shared out at random near the edge, so no seam shows
      const p = (g.share || 1) * (1 - smooth(0.55, 1, d))
      if (r < p) return z(x, y, l, side, r / p)
    }
    return parts.at(-1).z(x, y, l, side, r)
  }
}

// Two passes of a box blur
function blur(src, w, h, R) {
  let a = src
  for (let pass = 0; pass < 2; pass++) for (const [len, lines, dx, dy] of [[w, h, 1, w], [h, w, w, 1]]) {
    const b = new Float32Array(a.length)
    for (let j = 0; j < lines; j++) {
      let s = 0
      const o = j * dy, at = i => a[o + clamp(i, 0, len - 1) * dx]
      for (let i = -R; i <= R; i++) s += at(i)
      for (let i = 0; i < len; i++) { b[o + i * dx] = s / (2 * R + 1); s += at(i + R + 1) - at(i - R) }
    }
    a = b
  }
  return a
}

// Visit pixels along a Z-order curve so evenly spaced samples are spread evenly
function mortonOrder(w, h) {
  const n = Math.ceil(Math.log2(Math.max(w, h))), out = new Uint32Array(w * h)
  let k = 0
  const walk = (x, y, s) => {
    if (x >= w || y >= h) return
    if (s === 1) { out[k++] = y * w + x; return }
    s >>= 1
    walk(x, y, s); walk(x + s, y, s); walk(x, y + s, s); walk(x + s, y + s, s)
  }
  walk(0, 0, 1 << n)
  return out
}

export function buildGas({ px, w, h, span, geo, relief = 0.06, scale = 1, count, seed, reach, offset = [0, 0] }) {
  const n = w * h, a = span / w, r = rng(seed), { fbm } = makeNoise(seed)
  // linear light, and sampling weight: more points where it's brighter
  const lin = new Float32Array(256)
  for (let i = 0; i < 256; i++) lin[i] = Math.max(0, (i / 255 - 0.02) / 0.98) ** 2
  const W = new Float32Array(n), V = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) {
    const m = Math.max(lin[px[i * 4]], lin[px[i * 4 + 1]], lin[px[i * 4 + 2]])
    V[i] = m
    if (m > 0.0006) { W[i] = m ** 0.42; sum += W[i] }
  }
  const soft = blur(V, w, h, Math.max(3, Math.round(w / 130)))
  const z = shapeOf(geo), pos = new Float32Array(count * 3), tint = new Float32Array(count * 4)
  const order = mortonOrder(w, h), step = sum / count
  const f0 = 3.2 / (span * scale), gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(6.2832 * r())
  let acc = -step * r(), k = 0
  for (const i of order) {
    if (!W[i]) continue
    acc += W[i]
    while (acc > 0 && k < count) {
      acc -= step
      const X = (i % w) + r(), Y = Math.floor(i / w) + r()
      const x = (X - w / 2) * a + offset[0], y = (h / 2 - Y) * a + offset[1]
      const L = Math.max(lin[px[i * 4]], lin[px[i * 4 + 1]], lin[px[i * 4 + 2]])
      // a handful of interleaved sheets, each a smooth surface: wisps, not fog
      // Threads and ridges stay on one sheet, so they remain single strands from any side
      const ridge = clamp((L / (soft[i] + 1e-4) - 1.02) * 2.6, 0, 0.94), strand = r() < ridge
      const layer = strand ? 0 : 1 + Math.floor(r() * 4)
      const ca = Math.cos(layer * 1.3), sa = Math.sin(layer * 1.3), u = (x * ca - y * sa) * f0, v = (x * sa + y * ca) * f0
      const side = clamp(fbm(u, v, layer * 3.7 + 0.5, 2) * 1.3, -1, 1)
      const fine = fbm(x * f0 * 5 + 40, y * f0 * 5, layer * 5.1 + 9, 4)
      let d = z(x, y, L, side, strand ? 0.12 + 0.1 * r() : r())
      d += (strand ? fine * 0.55 * relief + gauss() * relief * 0.05 : fine * relief + gauss() * relief * 0.3) * span * scale
      // keep the view from Earth sharp at the arrival distance
      d = Math.min(d, reach * 0.7)
      const pw = (reach - d) / reach
      pos[k * 3] = x * pw; pos[k * 3 + 1] = y * pw; pos[k * 3 + 2] = d
      const area = step / W[i]                       // pixels this point stands for
      const s = clamp((strand ? 0.66 : 0.95) * Math.sqrt(area), 0.62, 11)  // its radius (σ) in pixels
      const amp = area / (6.2832 * s * s)
      tint[k * 4] = lin[px[i * 4]] * amp; tint[k * 4 + 1] = lin[px[i * 4 + 1]] * amp; tint[k * 4 + 2] = lin[px[i * 4 + 2]] * amp
      tint[k * 4 + 3] = (strand ? -1 : 1) * s * a * pw // sign marks a thread
      k++
    }
  }
  return { pos: pos.subarray(0, k * 3).slice(), tint: tint.subarray(0, k * 4).slice(), n: k }
}

// ── Globular cluster: a King-like sphere of individual stars ──
// core and half-light radii in arcmin; colours and brightnesses follow an old
// cluster's red giants, blue horizontal branch and turn-off stars.
export function buildGlobular({ core, tidal, count, seed, blue = 0.5 }) {
  const r = rng(seed), pos = new Float32Array(count * 3), tint = new Float32Array(count * 4)
  // cumulative star count for density (1 + r²/core²)^-1.5, cut at the tidal radius
  const N = 512, cum = new Float32Array(N + 1), edge = (1 + (tidal / core) ** 2) ** -1.5
  const rad = i => core * (Math.exp(i / N * Math.log(1 + tidal / core)) - 1)
  for (let i = 1; i <= N; i++) {
    const q = rad(i - 0.5)
    cum[i] = cum[i - 1] + Math.max(0, (1 + (q / core) ** 2) ** -1.5 - edge) * q * q * (rad(i) - rad(i - 1))
  }
  for (let k = 0; k < count; k++) {
    const t = r() * cum[N]
    let lo = 0, hi = N
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < t) lo = m; else hi = m }
    const q = lerp(rad(lo), rad(hi), (t - cum[lo]) / (cum[hi] - cum[lo] || 1))
    const y = r() * 2 - 1, a = r() * 6.2832, c = Math.sqrt(1 - y * y)
    pos.set([q * c * Math.cos(a), q * y, q * c * Math.sin(a)], k * 3)
    const u = r()
    let col, m
    if (u < 0.022) { const g = r() ** 2.2; m = lerp(0.42, 1, g); col = [1, lerp(0.80, 0.58, g), lerp(0.56, 0.30, g)] }        // red giants
    else if (u < 0.036) { m = 0.42; col = r() < blue ? [0.66, 0.79, 1] : [1, 0.90, 0.74] }                              // horizontal branch
    else { m = 0.06 + 0.24 * r() ** 3; col = [1, 0.93, 0.82] }                                                          // turn-off and fainter
    tint.set([...col, m], k * 4)
  }
  return { pos, tint, n: count }
}

// Image → pixels (worker or page)
export async function readPixels(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`model image ${res.status}`)
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  const w = bmp.width, h = bmp.height
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(bmp, 0, 0)
  bmp.close?.()
  return { px: g.getImageData(0, 0, w, h).data, w, h }
}

export async function buildModel(job) {
  if (job.kind === 'globular') return buildGlobular(job)
  return buildGas({ ...job, ...(await readPixels(job.url)) })
}
