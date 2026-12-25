// Turns a flat photo into the ingredients for a 3D nebula: a star-free colour
// layer (with a smooth brightness channel that drives thickness) and a list of
// the stars that were removed, so they can float in front of and behind the gas.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x))

async function decode(blob, longSide) {
  let bmp
  try { bmp = await createImageBitmap(blob) } catch { bmp = null }
  if (!bmp) {
    if (typeof Image === 'undefined') throw new Error('Cannot decode image in worker')
    // Some browsers can only read certain formats through an <img>
    const url = URL.createObjectURL(blob)
    try {
      bmp = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url })
    } finally { URL.revokeObjectURL(url) }
  }
  const w0 = bmp.width, h0 = bmp.height
  const k = Math.min(1, longSide / Math.max(w0, h0))
  const w = Math.max(8, Math.round(w0 * k)), h = Math.max(8, Math.round(h0 * k))
  let c
  if (typeof document === 'undefined') c = new OffscreenCanvas(w, h)
  else { c = document.createElement('canvas'); c.width = w; c.height = h }
  const g = c.getContext('2d', { willReadFrequently: true })
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  return { w, h, px: g.getImageData(0, 0, w, h).data }
}

// Separable sliding min / max / mean on a single-channel image
function pass(src, w, h, r, op) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length)
  const run = (a, b, n, lines, step, stride) => {
    for (let l = 0; l < lines; l++) {
      const o = l * stride
      for (let i = 0; i < n; i++) {
        let v = op === 'min' ? Infinity : op === 'max' ? -Infinity : 0
        const lo = Math.max(0, i - r), hi = Math.min(n - 1, i + r)
        for (let j = lo; j <= hi; j++) {
          const s = a[o + j * step]
          if (op === 'min') { if (s < v) v = s } else if (op === 'max') { if (s > v) v = s } else v += s
        }
        b[o + i * step] = op === 'mean' ? v / (hi - lo + 1) : v
      }
    }
  }
  run(src, tmp, w, h, 1, w)
  run(tmp, out, h, w, w, 1)
  return out
}
// Box blur with a running sum, so large radii stay cheap
function blur(src, w, h, r) {
  let a = src
  for (let k = 0; k < 2; k++) {
    const b = new Float32Array(a.length), c = new Float32Array(a.length)
    for (let y = 0; y < h; y++) {
      let s = 0
      for (let x = -r; x < w; x++) {
        if (x + r < w) s += a[y * w + x + r]
        if (x - r - 1 >= 0) s -= a[y * w + x - r - 1]
        if (x >= 0) b[y * w + x] = s / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1)
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let y = -r; y < h; y++) {
        if (y + r < h) s += b[(y + r) * w + x]
        if (y - r - 1 >= 0) s -= b[(y - r - 1) * w + x]
        if (y >= 0) c[y * w + x] = s / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1)
      }
    }
    a = c
  }
  return a
}
function percentile(arr, p) {
  const s = []
  const step = Math.max(1, Math.floor(arr.length / 8000))
  for (let i = 0; i < arr.length; i += step) s.push(arr[i])
  s.sort((a, b) => a - b)
  return s[Math.floor(clamp(p, 0, 0.9999) * s.length)]
}

export async function photoToLayers(blob, { longSide = 768, maxStars = 1800, keepStars = false } = {}) {
  const { w, h, px } = await decode(blob, longSide)
  const n = w * h
  const ch = [0, 1, 2].map(c => {
    const a = new Float32Array(n)
    for (let i = 0; i < n; i++) a[i] = px[i * 4 + c] / 255
    return a
  })
  // Remove the sky background, then normalise all channels together
  for (const a of ch) { const lo = percentile(a, 0.12); for (let i = 0; i < n; i++) a[i] = Math.max(0, a[i] - lo) }
  const lum = new Float32Array(n)
  for (let i = 0; i < n; i++) lum[i] = 0.3 * ch[0][i] + 0.59 * ch[1][i] + 0.11 * ch[2][i]

  // Morphological opening wipes out anything smaller than the window: stars
  const r = Math.max(2, Math.round(Math.max(w, h) / 230))
  const neb = keepStars ? ch : ch.map(a => {
    const o = blur(pass(pass(a, w, h, r, 'min'), w, h, r, 'max'), w, h, Math.max(1, r >> 1))
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) out[i] = Math.min(a[i], o[i] + 0.035)
    return out
  })
  const nl = new Float32Array(n)
  for (let i = 0; i < n; i++) nl[i] = 0.3 * neb[0][i] + 0.59 * neb[1][i] + 0.11 * neb[2][i]
  const top = Math.max(0.12, percentile(nl, 0.995))

  // Smooth brightness → thickness / relief
  const soft = blur(nl, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.018)))
  const softTop = Math.max(0.05, percentile(soft, 0.99))

  // Extent, centre, tilt and elongation of the object from brightness moments
  const floor = percentile(soft, 0.35)
  let m = 0, mx = 0, my = 0
  const short = Math.min(w, h) / 2
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = Math.max(0, soft[y * w + x] - floor)
    m += v; mx += v * x; my += v * y
  }
  const cx = m ? mx / m : w / 2, cy = m ? my / m : h / 2
  let xx = 0, yy = 0, xy = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = Math.max(0, soft[y * w + x] - floor), dx = x - cx, dy = cy - y
    xx += v * dx * dx; yy += v * dy * dy; xy += v * dx * dy
  }
  if (m) { xx /= m; yy /= m; xy /= m }
  const tr = xx + yy, disc = Math.sqrt(Math.max(0, (xx - yy) ** 2 / 4 + xy * xy))
  const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc)
  const extent = clamp(2 * Math.sqrt(l1) / short, 0.3, 0.95)
  // radius holding 90% of the light: the rim of a bubble
  const bins = new Float32Array(256), rmax = Math.hypot(w, h)
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    bins[Math.min(255, Math.floor(Math.hypot(x - cx, y - cy) / rmax * 256))] += Math.max(0, nl[y * w + x] - top * 0.08)
  }
  const total = bins.reduce((a, b) => a + b, 0)
  let acc = 0, k = 0
  while (k < 255 && (acc += bins[k]) < total * 0.9) k++
  const rim = clamp((k + 1) / 256 * rmax / short, 0.12, 0.95)
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy) // major axis, radians from +x

  const data = new Uint8Array(n * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, o = ((h - 1 - y) * w + x) * 4 // WebGL rows run bottom-up
    for (let c = 0; c < 3; c++) data[o + c] = clamp(neb[c][i] / top, 0, 1) * 255
    data[o + 3] = Math.sqrt(clamp(soft[i] / softTop, 0, 1)) * 255
  }

  // Stars: local maxima in what the opening removed
  const stars = []
  if (!keepStars) {
    const res = new Float32Array(n)
    for (let i = 0; i < n; i++) res[i] = lum[i] - nl[i]
    const thr = Math.max(0.05, percentile(res, 0.985))
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, v = res[i]
      if (v < thr || v < res[i - 1] || v <= res[i + 1] || v < res[i - w] || v <= res[i + w] ||
        v < res[i - w - 1] || v < res[i - w + 1] || v <= res[i + w - 1] || v <= res[i + w + 1]) continue
      let flux = 0
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) flux += Math.max(0, res[i + dy * w + dx])
      const mxc = Math.max(ch[0][i], ch[1][i], ch[2][i], 0.01)
      stars.push({ x: (x - w / 2) / short, y: (h / 2 - y) / short, f: flux, c: [ch[0][i] / mxc, ch[1][i] / mxc, ch[2][i] / mxc] })
    }
    stars.sort((a, b) => b.f - a.f)
    stars.length = Math.min(stars.length, maxStars)
    const f0 = stars[0]?.f || 1
    for (const s of stars) s.f = Math.sqrt(s.f / f0)
  }
  return {
    w, h, data, stars, extent, rim, angle, ratio: Math.sqrt(l2 / l1),
    centre: [(cx - w / 2) / short, (h / 2 - cy) / short],
    aspect: [w / 2 / short, h / 2 / short],
  }
}

// Stand-in when an observation has no photo the browser can read
export function syntheticLayers(group, seed = 1) {
  const S = 256, n = S * S, data = new Uint8Array(n * 4)
  let s = seed * 9301 + 7
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
  const P = Array.from({ length: 64 * 64 }, rnd)
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi
    const q = (a, b) => P[((b & 63) << 6) | (a & 63)], sm = t => t * t * (3 - 2 * t), U = sm(u), V = sm(v)
    return (q(xi, yi) * (1 - U) + q(xi + 1, yi) * U) * (1 - V) + (q(xi, yi + 1) * (1 - U) + q(xi + 1, yi + 1) * U) * V
  }
  const fbm = (x, y) => noise(x, y) * 0.5 + noise(x * 2.1, y * 2.1) * 0.27 + noise(x * 4.3, y * 4.3) * 0.15 + noise(x * 9, y * 9) * 0.08
  const PAL = {
    emission: [[1, 0.25, 0.32], [0.55, 0.45, 0.75]], reflection: [[0.3, 0.5, 1], [0.6, 0.75, 1]], planetary: [[0.2, 0.9, 0.8], [1, 0.4, 0.3]],
    snr: [[1, 0.4, 0.25], [0.3, 0.7, 1]], dark: [[0.32, 0.18, 0.13], [0.5, 0.25, 0.25]], galaxy: [[1, 0.85, 0.65], [0.55, 0.65, 1]],
    globular: [[1, 0.85, 0.65], [1, 0.9, 0.8]], cluster: [[0.25, 0.35, 0.6], [0.3, 0.4, 0.7]],
  }
  const [A, B] = PAL[group] || PAL.emission
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const X = x / S * 2 - 1, Y = y / S * 2 - 1, r = Math.hypot(X, Y)
    const f = fbm(x / 26 + 5, y / 26 + 9), f2 = fbm(x / 15 + 40, y / 15)
    let v
    if (group === 'planetary' || group === 'snr') v = Math.exp(-(((r - 0.5) / 0.12) ** 2)) * (0.4 + f) + Math.exp(-((r / 0.4) ** 2)) * 0.2
    else if (group === 'galaxy') {
      const th = Math.atan2(Y * 1.6, X), R = Math.hypot(X, Y * 1.6)
      v = Math.exp(-((R / 0.12) ** 2)) + Math.exp(-R * 3.2) * (0.6 + 0.6 * Math.cos(2 * th + 7 * Math.log(R + 0.05))) * (0.5 + f)
    } else if (group === 'globular') v = Math.exp(-r * 6)
    else if (group === 'cluster') v = Math.exp(-r * r * 6) * f * 0.25
    else v = Math.max(0, f * 2.1 - 0.55 - r * 0.75)
    v = clamp(v, 0, 1)
    const o = (y * S + x) * 4, k = clamp(f2 * 1.6 - 0.35, 0, 1)
    for (let c = 0; c < 3; c++) data[o + c] = v * (A[c] * (1 - k) + B[c] * k) * 255
    data[o + 3] = Math.sqrt(v) * 255
  }
  const stars = Array.from({ length: group === 'cluster' ? 220 : 60 }, () => {
    const a = rnd() * 6.283, R = group === 'cluster' ? Math.sqrt(-2 * Math.log(rnd() + 1e-6)) * 0.3 : rnd()
    return { x: Math.cos(a) * R, y: Math.sin(a) * R, f: 0.15 + 0.85 * rnd() ** 4, c: [0.8 + 0.2 * rnd(), 0.88, 1] }
  })
  return { w: S, h: S, data, stars, extent: 0.7, rim: 0.6, angle: 0, ratio: 0.62, centre: [0, 0], aspect: [1, 1], synthetic: true }
}
