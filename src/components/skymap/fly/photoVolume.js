// Turns a flat photo into the ingredients for a 3D nebula: a star-free colour
// layer (with a smooth brightness channel that drives thickness) and a list of
// the stars that were removed, so they can float in front of and behind the gas.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

async function decode(blob) {
  try { return await createImageBitmap(blob) } catch { /* try an <img> instead */ }
  if (typeof Image === 'undefined') throw new Error('Cannot decode image in worker')
  const url = URL.createObjectURL(blob)
  try {
    return await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url })
  } finally { URL.revokeObjectURL(url) }
}
// Pixels of a region [x0, y0, x1, y1] (fractions of the photo)
function pixels(bmp, longSide, [x0, y0, x1, y1] = [0, 0, 1, 1]) {
  const sw = (x1 - x0) * bmp.width, sh = (y1 - y0) * bmp.height
  const k = longSide / Math.max(sw, sh)
  const w = Math.max(8, Math.round(sw * k)), h = Math.max(8, Math.round(sh * k))
  let c
  if (typeof document === 'undefined') c = new OffscreenCanvas(w, h)
  else { c = document.createElement('canvas'); c.width = w; c.height = h }
  const g = c.getContext('2d', { willReadFrequently: true })
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, x0 * bmp.width, y0 * bmp.height, sw, sh, 0, 0, w, h)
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

const FIND_SIZE = 900
export async function photoToLayers(blob, { longSide = 768, maxStars = 1800, hint = {} } = {}) {
  const bmp = await decode(blob)
  try {
    const small = pixels(bmp, Math.min(FIND_SIZE, Math.max(bmp.width, bmp.height)))
    const found = locate(small.px, small.w, small.h, hint)
    const cut = pixels(bmp, longSide, found.box)
    return layersFromPixels(cut.px, cut.w, cut.h, { maxStars, found, hint })
  } finally { bmp.close?.() }
}

// Smart telescopes stamp a caption along the bottom of their 9:16 exports
const CAPTION = 0.085
const captioned = (w, h) => h / w > 1.7 && h / w < 1.85
const SEESTAR_FIELD = 72 // arcminutes across the short side of such a frame

// Finds the photographed object: the most prominent extended (non-stellar) patch,
// preferring the middle of the frame and the shape the catalogue leads us to expect.
export function locate(px, w, h, hint = {}) {
  const cap = captioned(w, h)
  const H = cap ? Math.floor(h * (1 - CAPTION)) : h
  const whole = { box: [0, 0, 1, H / h], blob: null, faint: false }
  const compact = ['galaxy', 'planetary', 'globular'].includes(hint.group)
  if (hint.group === 'cluster' || (!compact && hint.size?.[0] >= 50)) return whole
  const n = w * H, lum = new Float32Array(n)
  for (let i = 0; i < n; i++) lum[i] = Math.min(0.8, (0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2]) / 255)
  const small = Math.max(w, H) / 900
  const open = pass(pass(lum, w, H, Math.max(1, Math.round(2 * small)), 'min'), w, H, Math.max(1, Math.round(2 * small)), 'max')
  const e = blur(open, w, H, Math.max(1, Math.round(2 * small)))
  // background: broad blur of the darker pixels
  const cut = percentile(e, 0.6), low = new Float32Array(n)
  for (let i = 0; i < n; i++) low[i] = Math.min(e[i], cut)
  const bg = blur(low, w, H, Math.round(w * 0.22))
  for (let i = 0; i < n; i++) e[i] -= bg[i]
  const med = percentile(e, 0.5), noise = Math.max(0.0025, med - percentile(e, 0.16))
  const mask = new Uint8Array(n), thr = med + 4 * noise
  for (let i = 0; i < n; i++) mask[i] = e[i] > thr ? 1 : 0
  // join fragments (filaments) before labelling
  const join = pass(Float32Array.from(mask), w, H, Math.round(w * 0.012), 'max')
  const seen = new Uint8Array(n), stack = new Int32Array(n)
  const expect = cap && hint.size ? hint.size[0] / SEESTAR_FIELD * w / 2 : 0
  const expectRatio = hint.size ? hint.size[1] / hint.size[0] : 0
  let best = null
  for (let s = 0; s < n; s++) {
    if (seen[s] || !mask[s]) continue
    let top = 0, f = 0, area = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0
    const xs = [], ys = []
    stack[top++] = s; seen[s] = 1
    while (top) {
      const i = stack[--top], x = i % w, y = (i - x) / w
      if (mask[i]) {
        const v = e[i] - med
        f += v; area++; sx += v * x; sy += v * y; xx += v * x * x; yy += v * y * y; xy += v * x * y
        xs.push(x); ys.push(y)
      }
      if (x > 0 && !seen[i - 1] && join[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1 }
      if (x < w - 1 && !seen[i + 1] && join[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1 }
      if (y > 0 && !seen[i - w] && join[i - w]) { seen[i - w] = 1; stack[top++] = i - w }
      if (y < H - 1 && !seen[i + w] && join[i + w]) { seen[i + w] = 1; stack[top++] = i + w }
    }
    if (area < 14 * small * small) continue
    const cx = sx / f, cy = sy / f
    const a = xx / f - cx * cx, b = yy / f - cy * cy, c = xy / f - cx * cy
    const q = Math.sqrt((a - b) ** 2 / 4 + c * c)
    const major = 2 * Math.sqrt(Math.max(1, (a + b) / 2 + q)), minor = 2 * Math.sqrt(Math.max(0.5, (a + b) / 2 - q))
    const off = Math.hypot((cx - w / 2) / w, (cy - H / 2) / H)
    let score = f * Math.exp(-((off / 0.3) ** 2))
    if (expect) score *= Math.exp(-(Math.log(major / expect) ** 2) / 1.6)
    if (hint.group === 'galaxy' && expectRatio) score *= Math.exp(-Math.abs(minor / major - expectRatio) * 2.5)
    if (!best || score > best.score) {
      xs.sort((p, r) => p - r); ys.sort((p, r) => p - r)
      const at = (arr, p) => arr[Math.floor(p * (arr.length - 1))]
      best = { score, cx, cy, major, minor, angle: 0.5 * Math.atan2(-2 * c, a - b), x0: at(xs, 0.01), x1: at(xs, 0.99), y0: at(ys, 0.01), y1: at(ys, 0.99), peak: f / area / noise, area }
    }
  }
  if (!best || best.major < 0.008 * w) return { ...whole, faint: true }
  const mx = (best.x0 + best.x1) / 2, my = (best.y0 + best.y1) / 2
  const half = Math.max(best.x1 - best.x0, best.y1 - best.y0) / 2
  const R = half * (half < w * 0.12 ? 2.1 : 1.6) + w * 0.012
  if (R > w * 0.42) return whole
  const box = [clamp(mx - R, 0, w) / w, clamp(my - R, 0, H) / h, clamp(mx + R, 0, w) / w, clamp(my + R, 0, H) / h]
  const bw = (box[2] - box[0]) * w, bh = (box[3] - box[1]) * h
  return {
    box, faint: best.peak < 5,
    // the object's ellipse, in fractions of the crop's width
    blob: { x: (best.cx - box[0] * w) / bw, y: (best.cy - box[1] * h) / bh, major: best.major / bw, minor: best.minor / bw, angle: best.angle, reach: half / bw },
  }
}

// Bright stars have halos far wider than the opening window. A star is a peak that
// falls away on (nearly) every side; a filament or a cloud doesn't.
function eraseStars(ch, lum, w, h, skip, found) {
  const b = blur(lum, w, h, 1), out = ch.map(a => Float32Array.from(a))
  const Rmax = Math.max(6, Math.round(Math.max(w, h) * (skip ? 0.08 : 0.045))), N = 20
  const dirs = Array.from({ length: N }, (_, i) => [Math.cos(i / N * 6.2832), Math.sin(i / N * 6.2832)])
  const ring = (a, x, y, r) => dirs.map(([c, s]) => a[clamp(Math.round(y + s * r), 0, h - 1) * w + clamp(Math.round(x + c * r), 0, w - 1)]).sort((p, q) => p - q)
  const peaks = []
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, v = b[i]
    if (v < (skip ? 0.09 : 0.24) || v < b[i - 1] || v < b[i + 1] || v < b[i - w] || v < b[i + w] || v < b[i - 2] || v < b[i + 2] || v < b[i - 2 * w] || v < b[i + 2 * w]) continue
    if (skip && skip[i] < 0.95) continue
    peaks.push([v, x, y])
  }
  peaks.sort((p, q) => q[0] - p[0])
  for (const [v, x, y] of peaks.slice(0, 400)) {
    if (b[y * w + x] < v * 0.8) continue
    const around = ring(b, x, y, Rmax)[N >> 1] // what the star sits on
    if (v - around < (skip ? 0.07 : 0.2)) continue
    let R = 0
    for (let r = 2; r <= Rmax * 0.55; r++) {
      if (ring(b, x, y, r)[Math.floor(N * 0.8)] < around + (v - around) * 0.4) { R = r; break }
    }
    if (!R) continue
    const rad = Math.min(R * 2.5 + 1, Rmax), k = Math.ceil(rad)
    if (v > 0.3) found.push({ x, y, R, v, rad })
    const edge = dirs.map(([c, q]) => {
      const X = clamp(Math.round(x + c * rad), 0, w - 1), Y = clamp(Math.round(y + q * rad), 0, h - 1)
      return [c * rad, q * rad, out[0][Y * w + X], out[1][Y * w + X], out[2][Y * w + X]]
    })
    for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) {
      const X = x + dx, Y = y + dy, d = Math.hypot(dx, dy)
      if (d > rad || X < 0 || Y < 0 || X >= w || Y >= h) continue
      // carry the surroundings smoothly across the gap
      let sw = 0, r0 = 0, r1 = 0, r2 = 0
      for (const e of edge) { const q = 1 / ((e[0] - dx) ** 2 + (e[1] - dy) ** 2 + 1); sw += q; r0 += q * e[2]; r1 += q * e[3]; r2 += q * e[4] }
      const i = Y * w + X, m = 1 - smoothstep(0.75, 1, d / rad), f = [r0 / sw, r1 / sw, r2 / sw]
      for (let c = 0; c < 3; c++) out[c][i] = out[c][i] * (1 - m) + Math.min(out[c][i], f[c]) * m
      b[i] = Math.min(b[i], b[i] * (1 - m) + (0.3 * f[0] + 0.59 * f[1] + 0.11 * f[2]) * m)
    }
  }
  return out
}

export function layersFromPixels(px, w, h, { maxStars = 1800, found = {}, hint = {} } = {}) {
  const n = w * h, blob = found.blob
  const ch = [0, 1, 2].map(c => {
    const a = new Float32Array(n)
    for (let i = 0; i < n; i++) a[i] = px[i * 4 + c] / 255
    return a
  })
  // 0 inside the object → 1 at its outer edge, for cropped objects
  let ell = null
  if (blob) {
    ell = new Float32Array(n)
    const ca = Math.cos(blob.angle), sa = Math.sin(blob.angle)
    const A = Math.max(blob.reach, blob.major) * w, B = clamp(blob.minor / blob.major * 1.25, hint.group === 'galaxy' ? 0.14 : 0.3, 1) * A
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = x - blob.x * w, dy = blob.y * h - y
      ell[y * w + x] = Math.hypot((dx * ca + dy * sa) / A, (-dx * sa + dy * ca) / B)
    }
  }
  // Remove the sky background, channel by channel
  for (const a of ch) {
    let lo
    if (ell) { const o = []; for (let i = 0; i < n; i += 3) if (ell[i] > 1.25) o.push(a[i]); lo = o.length > 50 ? percentile(o, 0.55) : percentile(a, 0.3) } else lo = percentile(a, hint.group === 'cluster' ? 0.6 : hint.size?.[0] >= 110 ? 0.08 : 0.28)
    for (let i = 0; i < n; i++) a[i] = Math.max(0, a[i] - lo)
  }
  const lum = new Float32Array(n)
  for (let i = 0; i < n; i++) lum[i] = 0.3 * ch[0][i] + 0.59 * ch[1][i] + 0.11 * ch[2][i]

  // Morphological opening wipes out anything smaller than the window: stars.
  // In a tight crop stars cover more pixels, so the window grows with it.
  const cropLong = Math.max(found.box ? found.box[2] - found.box[0] : 1, found.box ? found.box[3] - found.box[1] : 1)
  const r = Math.max(2, Math.round(Math.max(w, h) * hint.group === 'cluster' ? 0.013 : Math.min(0.03, 0.005 / cropLong)))
  // compact objects are kept as they are; only the field around them is cleaned
  const keep = ell && ['galaxy', 'planetary', 'snr'].includes(hint.group)
  const erased = []
  const cleaned = hint.group === 'globular' ? ch : eraseStars(ch, lum, w, h, keep ? ell : null, erased)
  const neb = cleaned.map((a, c) => {
    const o = blur(pass(pass(a, w, h, r, 'min'), w, h, r, 'max'), w, h, Math.max(1, r >> 1))
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      let v = Math.min(a[i], o[i] + 0.02)
      if (ell) {
        if (keep) { const k = smoothstep(0.85, 1.15, ell[i]); v = ch[c][i] * (1 - k) + v * k }
        v *= 1 - smoothstep(1.1, 1.7, ell[i])
      }
      out[i] = v
    }
    return out
  })
  if (hint.group === 'globular') {
    // unresolved glow of a ball of stars: average it around the centre
    const bx = (blob ? blob.x : 0.5) * w, by = (blob ? blob.y : 0.5) * h, nb = Math.ceil(Math.hypot(w, h)) + 2
    for (const a of neb) {
      const sum = new Float32Array(nb), cnt = new Float32Array(nb)
      const ri = (x, y) => Math.hypot(x - bx, y - by)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = Math.round(ri(x, y)); sum[q] += a[y * w + x]; cnt[q]++ }
      for (let q = 0; q < nb; q++) sum[q] /= cnt[q] || 1
      const raw = Float32Array.from(sum), sp = Math.max(2, Math.round(w * 0.02))
      for (let q = 0; q < nb; q++) { let t = 0, k = 0; for (let j = Math.max(0, q - sp); j <= Math.min(nb - 1, q + sp); j++) { const g = 1 - Math.abs(j - q) / (sp + 1); t += raw[j] * g; k += g } sum[q] = t / k }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = ri(x, y), f = Math.floor(q); a[y * w + x] = sum[f] + (sum[f + 1] - sum[f]) * (q - f) }
    }
  }
  // Stretching faint frames brings out colour noise: keep detail in brightness,
  // take colour from a smoother version
  if (!keep) {
    const cr = Math.max(2, Math.round(Math.max(w, h) * 0.014))
    const soft3 = neb.map(a => blur(a, w, h, cr))
    const broad = new Float32Array(n)
    for (let i = 0; i < n; i++) broad[i] = 0.3 * soft3[0][i] + 0.59 * soft3[1][i] + 0.11 * soft3[2][i]
    const lit = Math.max(0.02, percentile(broad, 0.98))
    for (let i = 0; i < n; i++) {
      const gate = smoothstep(0.05, 0.26, broad[i] / lit) // empty sky stays empty
      const l = 0.3 * neb[0][i] + 0.59 * neb[1][i] + 0.11 * neb[2][i]
      const sl = 0.3 * soft3[0][i] + 0.59 * soft3[1][i] + 0.11 * soft3[2][i] + 1e-5
      for (let c = 0; c < 3; c++) neb[c][i] = gate * (neb[c][i] * 0.25 + l * Math.min(3, soft3[c][i] / sl) * 0.75)
    }
  }
  const nl = new Float32Array(n)
  for (let i = 0; i < n; i++) nl[i] = 0.3 * neb[0][i] + 0.59 * neb[1][i] + 0.11 * neb[2][i]
  const top = Math.max(hint.group === 'cluster' ? 0.42 : 0.1, percentile(nl, 0.995))

  // Smooth brightness → thickness / relief
  const soft = blur(nl, w, h, Math.max(2, Math.round(Math.max(w, h) * 0.018)))
  const softTop = Math.max(hint.group === 'cluster' ? 0.2 : 0.04, percentile(soft, 0.99))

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
  const stars = [], taken = new Uint8Array(n)
  for (const e of erased) {
    if (!blob && e.y > h * 0.92) continue
    let r0 = 0, g0 = 0, b0 = 0, k = 0
    for (let dy = -e.R * 2; dy <= e.R * 2; dy++) for (let dx = -e.R * 2; dx <= e.R * 2; dx++) {
      const X = e.x + dx, Y = e.y + dy, d = Math.hypot(dx, dy)
      if (X < 0 || Y < 0 || X >= w || Y >= h || d > e.R * 2) continue
      const i = Y * w + X
      taken[i] = 1
      if (d >= e.R * 0.6) { r0 += ch[0][i]; g0 += ch[1][i]; b0 += ch[2][i]; k++ } // the halo keeps the colour the core has lost
    }
    const m = Math.max(r0, g0, b0, 1e-4)
    stars.push({ x: (e.x - w / 2) / short, y: (h / 2 - e.y) / short, big: clamp(e.R * 2 / short * 14 * e.v, 0.15, 1), c: [0.35 + 0.65 * r0 / m, 0.35 + 0.65 * g0 / m, 0.35 + 0.65 * b0 / m] })
  }
  {
    const res = new Float32Array(n)
    for (let i = 0; i < n; i++) res[i] = lum[i] - nl[i]
    const thr = Math.max(0.06, percentile(res, 0.985))
    const last = blob ? h - 2 : Math.floor(h * 0.92) // signatures live at the bottom
    for (let y = 2; y < last; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, v = res[i]
      if (taken[i] || v < thr || v < res[i - 1] || v <= res[i + 1] || v < res[i - w] || v <= res[i + w] ||
        v < res[i - w - 1] || v < res[i - w + 1] || v <= res[i + w - 1] || v <= res[i + w + 1]) continue
      let flux = 0
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) flux += Math.max(0, res[i + dy * w + dx])
      const mxc = Math.max(ch[0][i], ch[1][i], ch[2][i], 0.01)
      stars.push({ x: (x - w / 2) / short, y: (h / 2 - y) / short, f: flux, c: [ch[0][i] / mxc, ch[1][i] / mxc, ch[2][i] / mxc] })
    }
    const f0 = stars.reduce((m, s) => Math.max(m, s.f || 0), 1e-6)
    for (const s of stars) s.f = s.big ? s.big : 0.4 * Math.sqrt(s.f / f0)
    stars.sort((a, b) => b.f - a.f)
    stars.length = Math.min(stars.length, maxStars)
  }
  return {
    w, h, data, stars, extent, rim, angle, ratio: Math.sqrt(l2 / l1),
    centre: [(cx - w / 2) / short, (h / 2 - cy) / short],
    aspect: [w / 2 / short, h / 2 / short], faint: !!found.faint,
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
