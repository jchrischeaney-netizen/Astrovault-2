// Finds the Sun, Moon or planet in a photo: the largest bright patch, then the circle
// its edge follows. Works for a partly lit Moon too, because its outer limb is still
// part of the full circle.
export function findDisc(px, w, h) {
  const lum = new Uint8Array(w * h), hist = new Uint32Array(256)
  for (let i = 0; i < w * h; i++) { const v = (px[i * 4] * 0.35 + px[i * 4 + 1] * 0.5 + px[i * 4 + 2] * 0.15) | 0; lum[i] = v; hist[v]++ }
  let n = 0, top = 255, mid = 0
  while (top > 0 && (n += hist[top]) < Math.max(12, w * h * 0.0006)) top--
  for (let c = 0; c < w * h / 2; mid++) c += hist[mid]
  const cut = Math.max(mid + 10, mid + (top - mid) * 0.2)
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h)
  let best = null
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || lum[s] < cut) continue
    let k = 0, cells = []
    stack[k++] = s; seen[s] = 1
    while (k) {
      const i = stack[--k], x = i % w
      cells.push(i)
      if (x > 0 && !seen[i - 1] && lum[i - 1] >= cut) { seen[i - 1] = 1; stack[k++] = i - 1 }
      if (x < w - 1 && !seen[i + 1] && lum[i + 1] >= cut) { seen[i + 1] = 1; stack[k++] = i + 1 }
      if (i >= w && !seen[i - w] && lum[i - w] >= cut) { seen[i - w] = 1; stack[k++] = i - w }
      if (i < w * (h - 1) && !seen[i + w] && lum[i + w] >= cut) { seen[i + w] = 1; stack[k++] = i + w }
    }
    if (!best || cells.length > best.length) best = cells
  }
  if (!best || best.length < 9) return null
  // outermost points of the patch in every direction
  let cx = 0, cy = 0
  for (const i of best) { cx += i % w; cy += (i / w) | 0 }
  cx /= best.length; cy /= best.length
  const N = 120, far = new Float32Array(N), pt = new Array(N)
  for (const i of best) {
    const x = i % w, y = (i / w) | 0, a = Math.floor((Math.atan2(y - cy, x - cx) / Math.PI + 1) / 2 * N) % N, d = Math.hypot(x - cx, y - cy)
    if (d > far[a]) { far[a] = d; pt[a] = [x, y] }
  }
  const edge = pt.filter(Boolean)
  let seed = 9, win = null
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  const max = Math.max(...far), tol = Math.max(0.8, max * 0.025)
  for (let t = 0; t < 900 && edge.length >= 3; t++) {
    const [a, b, c] = [0, 0, 0].map(() => edge[Math.floor(rnd() * edge.length)])
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]))
    if (Math.abs(d) < 1e-3) continue
    const A = a[0] ** 2 + a[1] ** 2, B = b[0] ** 2 + b[1] ** 2, C = c[0] ** 2 + c[1] ** 2
    const x = (A * (b[1] - c[1]) + B * (c[1] - a[1]) + C * (a[1] - b[1])) / d, y = (A * (c[0] - b[0]) + B * (a[0] - c[0]) + C * (b[0] - a[0])) / d
    const r = Math.hypot(a[0] - x, a[1] - y)
    if (r > max * 1.9 || r < max * 0.6) continue
    let hit = 0, out = 0
    for (const p of edge) { const q = Math.hypot(p[0] - x, p[1] - y) - r; if (Math.abs(q) < tol) hit++; else if (q > tol) out++ }
    const score = hit - out * 2
    if (!win || score > win.score) win = { x, y, r, score }
  }
  if (!win) return { x: cx + 0.5, y: cy + 0.5, r: Math.max(Math.sqrt(best.length / Math.PI), 1) }
  return { x: win.x + 0.5, y: win.y + 0.5, r: win.r + 0.5 }
}
