// The Solar System inside the fly-through, at true scale: the Sun, planets, rings and
// moons where they are right now, lit by the real direction of the Sun.
import * as THREE from 'three'
import { BODIES, BODY, AU, KM, solarState, orbitPath, eqjToScene } from './bodies.js'
import { findDisc } from './discFinder.js'
import * as S from './solarShaders.js'
import { STAR_FS as S0_STAR } from './shaders.js'

const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const len = v => Math.hypot(v[0], v[1], v[2])
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const maps = import.meta.glob('../../../assets/planets/*.webp', { eager: true, query: '?url', import: 'default' })
const mapUrl = n => maps[`../../../assets/planets/${n}.webp`]
const NIGHT = 0.4090926 // obliquity of the ecliptic, radians
export const POLE = new THREE.Vector3(...eqjToScene([0, -Math.sin(NIGHT), Math.cos(NIGHT)]))
const EDGE = 5e-4      // kly: beyond this the Sun is just a star
const MAX_MAPS = 9
const AIR = { Earth: [0.42, 0.68, 1, 0.95, 0.014], Venus: [1, 0.88, 0.62, 0.55, 0.012], Titan: [1, 0.66, 0.30, 0.8, 0.03], Mars: [0.95, 0.68, 0.5, 0.35, 0.010], Jupiter: [0.95, 0.80, 0.62, 0.28, 0.006], Saturn: [0.98, 0.88, 0.66, 0.28, 0.007], Uranus: [0.70, 0.95, 1, 0.45, 0.009], Neptune: [0.42, 0.62, 1, 0.5, 0.009], Pluto: [0.45, 0.62, 0.95, 0.30, 0.02] }
export const RATES = [{ key: 0, label: 'Now' }, { key: 3600, label: '1 hour/s' }, { key: 86400, label: '1 day/s' }, { key: 864000, label: '10 days/s' }]

export class SolarSystem {
  constructor(engine) {
    this.e = engine
    this.rate = 0
    this.time = Date.now()
    this.scene = new THREE.Scene()
    this.maps = new Map()
    this.photos = new Map()
    this.list = BODIES.map(b => this.make(b))
    this.byId = new Map(this.list.map(o => [o.id, o]))
    for (const o of this.list) { o.parent = o.body.of ? this.byId.get(o.body.of) : null; o.moons = this.list.filter(m => m.body.of === o.id) }
    this.orbits()
    this.belt()
    this.move()
  }

  // ── Scene ──
  common() {
    const e = this.e
    return { uBox: { value: new THREE.Vector4() }, uRot: { value: e.rot }, uTan: { value: e.tan }, uShift: { value: e.shift }, uPix: { value: 0.001 }, uAlpha: { value: 1 }, uTime: { value: 0 },
      uAxes: { value: new THREE.Matrix3() }, uEye: { value: new THREE.Vector3() }, uNoise: { value: e.noise } }
  }
  quad(mat) { const m = new THREE.Mesh(this.e.quad, mat); m.frustumCulled = false; m.visible = false; this.scene.add(m); return m }

  make(b) {
    const e = this.e, col = new THREE.Color(b.col)
    const el = e.label(`target body ${b.of ? 'moon' : ''}`, '')
    const name = document.createElement('b')
    name.textContent = b.id; name.style.color = b.col; el.append(name)
    const glare = this.quad(e.over(S.BODY_VS, S.GLARE_FS, { uBox: { value: new THREE.Vector4() }, uTint: { value: col }, uAlpha: { value: 1 }, uCore: { value: 0.3 }, uStar: { value: b.kind === 'sun' ? 1 : 0 } }))
    return { id: b.id, name: b.id, body: b, solar: true, pos: [0, 0, 0], R: b.r * KM, el, glare, mesh: null, photo: null, shown: 0, true: 0, detA: 1, color: b.col }
  }

  // the detailed body, built the first time it is big enough to see
  build(o) {
    const b = o.body, u = this.common()
    if (b.kind === 'sun') { o.mesh = this.quad(this.e.over(S.BODY_VS, S.SUN_FS, u)); return }
    const col = new THREE.Color(b.col), air = AIR[b.id], shape = b.shape ? b.shape.map(v => v / b.r) : [1, 1, 1 - (b.f || 0)]
    Object.assign(u, {
      uShape: { value: new THREE.Vector3(...shape) }, uSun: { value: new THREE.Vector3(1, 0, 0) }, uSunR: { value: 0.005 }, uTex: { value: null }, uTexW: { value: 1024 }, uHas: { value: 0 },
      uCol: { value: new THREE.Vector3(col.r, col.g, col.b) }, uAir: { value: new THREE.Vector4(...(air ? air.slice(0, 4) : [0, 0, 0, 0])) }, uAirH: { value: air ? air[4] : 0.01 },
      uOcc: { value: [0, 1, 2].map(() => new THREE.Vector4()) }, uBump: { value: b.id === 'Moon' || b.id === 'Mercury' ? 2.2 : b.id === 'Venus' ? 0 : 1.4 }, uShine: { value: new THREE.Vector3(0.006, 0.007, 0.009) },
    })
    const defines = { [b.kind === 'rock' ? 'ROCK' : b.kind === 'earth' ? 'EARTH' : b.kind === 'gas' ? 'GAS' : 'HAZE']: 1 }
    if (b.kind === 'earth') Object.assign(u, { uNight: { value: null }, uCloud: { value: null }, uCloudTurn: { value: 0 }, uExtra: { value: 0 } })
    if (b.rings) {
      defines.RINGS = 1
      const range = b.id === 'Saturn' ? [1.11, 2.35] : [1.60, 2.02]
      Object.assign(u, { uRing: { value: null }, uRingR: { value: new THREE.Vector2(...range) }, uRingGain: { value: b.id === 'Saturn' ? 1.25 : 0.55 } })
    }
    const m = this.e.over(S.BODY_VS, S.PLANET_FS, u)
    m.defines = defines
    o.mesh = this.quad(m)
  }

  // maps come and go so that a phone never holds all of them
  map(name) {
    let m = this.maps.get(name)
    if (!m) {
      const url = mapUrl(name)
      if (!url) { m = { missing: true }; this.maps.set(name, m); return null }
      m = { at: 0 }
      this.maps.set(name, m)
      new THREE.TextureLoader().load(url, t => {
        if (this.dead || this.maps.get(name) !== m) { t.dispose(); return }
        t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true
        m.t = t
      }, undefined, () => { m.missing = true })
    }
    m.at = this.e.frame
    return m.t || null
  }
  trim() {
    const live = [...this.maps].filter(([, m]) => m.t)
    if (live.length <= MAX_MAPS) return
    live.sort((a, b) => a[1].at - b[1].at)
    for (const [k, m] of live.slice(0, live.length - MAX_MAPS)) if (this.e.frame - m.at > 5) { m.t.dispose(); this.maps.delete(k) }
  }

  orbits() {
    this.n = 96
    const max = (this.list.length - 1) * this.n * 2, g = new THREE.InstancedBufferGeometry()
    g.index = this.e.quad.index; g.setAttribute('position', this.e.quad.attributes.position)
    const add = (k, m) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * m), m); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); return a }
    this.from = add('from', 3); this.to = add('to', 3); this.tint = add('tint', 4)
    this.lineMat = this.e.over(S.ORBIT_VS, S.ORBIT_FS, { uView: { value: new THREE.Vector2() }, uWide: { value: 1.5 }, uAlpha: { value: 1 } }, { side: THREE.DoubleSide })
    this.lines = new THREE.Mesh(g, this.lineMat)
    this.lines.frustumCulled = false; this.lines.renderOrder = -10
    this.scene.add(this.lines)
  }

  belt() {
    let seed = 4242
    const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }, g = () => (r() + r() + r() - 1.5) / 1.5
    const a = [], b = [], gaps = [[2.5, 0.022], [2.825, 0.018], [2.958, 0.014], [3.279, 0.03], [2.065, 0.05]]
    const put = (A, e, i, M, node, w, bright) => { a.push(A, e, i, node); b.push(w, M, r() ** 4, bright) }
    for (let i = 0; i < 6500;) {
      const A = 2.1 + 1.2 * r()
      if (gaps.some(([c, w]) => Math.abs(A - c) < w && r() < 0.93)) continue
      put(A, 0.03 + 0.2 * r() * r() + 0.06 * r(), Math.abs(g()) * 0.3, r() * 6.2832, r() * 6.2832, r() * 6.2832, 0.16 + 0.34 * r() ** 3); i++
    }
    for (let i = 0; i < 4200; i++) { // Kuiper belt, with Pluto's companions near 39.4 AU
      const plut = r() < 0.25, A = plut ? 39.4 + g() * 0.25 : 42 + 5.5 * r()
      put(A, plut ? 0.1 + 0.2 * r() : 0.12 * r(), Math.abs(g()) * (plut ? 0.4 : 0.22), r() * 6.2832, r() * 6.2832, r() * 6.2832, 0.10 + 0.22 * r() ** 3)
    }
    const y = POLE, x = new THREE.Vector3(...eqjToScene([1, 0, 0])), z = new THREE.Vector3().crossVectors(y, x)
    this.beltMat = this.e.add(S.BELT_VS, S0_STAR, { uCam: { value: new THREE.Vector3() }, uEcl: { value: new THREE.Matrix3().set(x.x, z.x, y.x, x.y, z.y, y.y, x.z, z.z, y.z) }, uYears: { value: 0 }, uDpr: { value: this.e.dpr }, uAlpha: { value: 0 }, uPxRad: { value: 900 } })
    this.beltPts = this.e.points({ position: [new Float32Array(a.length / 4 * 3), 3], orb: [new Float32Array(a), 4], orb2: [new Float32Array(b), 4] }, this.beltMat)
    this.beltPts.renderOrder = -11
    this.scene.add(this.beltPts)
  }

  // ── Your photos of the Sun and Moon (planets always use the models: they are too small in most photos) ──
  setTargets(targets) {
    this.targets = new Map(targets.filter(t => t.solar).map(t => [t.id, t]))
    for (const o of this.list) {
      const t = this.targets.get(o.id)
      o.mine = !!t?.image
      o.el.firstChild.style.color = o.mine ? '#fff1b8' : o.color
      const key = o.id === 'Sun' || o.id === 'Moon' ? t?.image || null : null
      if (o.photoKey === key) continue
      o.photoKey = key
      if (o.photo) { this.scene.remove(o.photo); o.photo.material.uniforms.uTex.value?.dispose(); o.photo.material.dispose(); o.photo = null }
      o.photoState = null
    }
  }
  async loadPhoto(o) {
    if (o.photoState || !o.photoKey) return
    o.photoState = 'loading'
    const key = o.photoKey
    try {
      const res = await fetch(`/api/image?key=${encodeURIComponent(key)}`)
      if (!res.ok) throw new Error(`photo ${res.status}`)
      const img = await createImageBitmap(await res.blob())
      if (this.dead || o.photoKey !== key) return
      const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas')
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
      const g = c.getContext('2d', { willReadFrequently: true })
      g.drawImage(img, 0, 0, c.width, c.height)
      const q = 300 / Math.max(c.width, c.height), s = document.createElement('canvas')
      s.width = Math.round(c.width * q); s.height = Math.round(c.height * q)
      const h = s.getContext('2d', { willReadFrequently: true })
      h.drawImage(c, 0, 0, s.width, s.height)
      const D = findDisc(h.getImageData(0, 0, s.width, s.height).data, s.width, s.height)
      if (!D) throw new Error('no disc found in photo')
      const t = new THREE.CanvasTexture(c)
      t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter
      // a small disc (a planet and its moons) keeps more of the surrounding picture
      const small = D.r / Math.min(s.width, s.height) < 0.06
      o.photoSpan = small ? 7.5 : 1.22
      o.photo = this.quad(this.e.over(S.BODY_VS, S.PHOTO_FS, { uBox: { value: new THREE.Vector4() }, uTex: { value: t }, uDisc: { value: new THREE.Vector4(D.x / s.width, 1 - D.y / s.height, D.r / s.width, D.r / s.height) }, uSpan: { value: o.photoSpan }, uAlpha: { value: 0 }, uSolid: { value: 1 } }))
      o.photoState = 'ready'
    } catch (e) { console.warn('Photo not placed', o.id, e); o.photoState = 'failed' }
  }

  // ── Time ──
  setRate(r) { this.rate = r; if (!r) { this.time = Date.now(); this.move() } }
  step(dt) {
    if (this.rate) this.time += this.rate * dt * 1000
    else if (Date.now() - this.time > (this.near ? 60 : 1000)) this.time = Date.now()
    else return
    this.move()
  }
  move() {
    this.date = new Date(this.time)
    this.state = solarState(this.date)
    for (const o of this.list) { const s = this.state[o.id]; o.pos = s.pos; o.ax = s }
  }

  // ── Views ──
  // (yaw and pitch are measured in the camera's local frame, whose up is the ecliptic pole here)
  local(v) { return new THREE.Vector3(...v).applyQuaternion(this.e.tiltAt(0).clone().invert()) }
  viewOf(o) {
    const e = this.e, fit = Math.min(1, e.camera.aspect) * e.halfTan
    const d = o.R * (o.body.shape ? 1.15 : 1) * (o.body.rings ? (o.id === 'Saturn' ? 1.62 : 1.3) : 1) / fit * (o.id === 'Sun' ? 1.9 : 1.55) * (e.camera.aspect < 0.8 ? 1.25 : 1) * (!e.useModels && o.photoSpan > 2 ? 4.5 : 1) // a small planet in a photo comes with its moons
    let yaw = 0.7, pitch = o.id === 'Saturn' ? 0.30 : 0.14
    if (o.id !== 'Sun') {
      const s = this.local(o.pos.map(v => -v)).normalize(), sun = Math.atan2(s.x, s.z)
      yaw = sun + 1.0
      if (o.parent) {
        // look for the angle that keeps the moon mostly lit with its planet in the background
        const p = this.local(sub(o.parent.pos, o.pos)), D = p.length(), pr = o.parent.R / D
        p.normalize()
        let best = -1
        for (let i = 0; i < 72; i++) {
          const y = i * Math.PI / 36
          const b = [Math.sin(y) * Math.cos(pitch), Math.sin(pitch), Math.cos(y) * Math.cos(pitch)]
          const lit = b[0] * s.x + b[1] * s.y + b[2] * s.z, off = Math.acos(clamp(-(b[0] * p.x + b[1] * p.y + b[2] * p.z), -1, 1))
          if (o.id === 'Moon') { // the face we know from home first, whenever it is lit
            const near = b[0] * p.x + b[1] * p.y + b[2] * p.z, sc = smooth(-0.2, 0.5, lit) * (1 - 0.3 * smooth(0.75, 1, lit)) * (1.1 + near)
            if (sc > best) { best = sc; yaw = y }
            continue
          }
          const want = 0.24 + Math.min(pr, 0.5) * 0.75
          const score = smooth(-0.2, 0.5, lit) * (1 - 0.35 * smooth(0.6, 1, lit)) * (1 + 1.6 * Math.exp(-(((off - want) / 0.2) ** 2)))
          if (score > best) { best = score; yaw = y }
        }
      }
    }
    return { F: [...o.pos], yaw, pitch, d, body: o.id }
  }
  overview() {
    const a = Math.min(1, this.e.camera.aspect)
    return { F: [0, 0, 0], yaw: 0.5, pitch: 0.62, d: 25 * AU / this.e.halfTan / a ** 0.75, body: 'Sun' }
  }
  innerView() { const v = this.overview(); v.d *= 0.062; v.yaw = 0.9; return v }

  nearest(P) {
    let best = null, bd = Infinity
    for (const o of this.list) { const g = len(sub(P, o.pos)) - o.R; if (g < bd) { bd = g; best = o } }
    return { o: best, gap: bd }
  }

  // ── Frame ──
  render(pxRad) {
    const e = this.e, P = e.P, toSun = len(P)
    this.active = toSun < EDGE
    this.big = 0
    if (!this.active) { this.near = false; for (const o of this.list) { o.vis = false; o.true = 0 } return }
    const all = 1 - smooth(EDGE * 0.2, EDGE, toSun), m = Math.min(e.w, e.h)
    this.near = true
    const tan = [e.tan.x, e.tan.y]
    for (const o of this.list) {
      const s = e.project(o.pos)
      o.cd = s.D; o.sx = s.x; o.sy = s.y; o.front = s.front
      o.true = Math.tan(Math.asin(Math.min(0.99, o.R / Math.max(s.D, o.R * 1.0001)))) * pxRad
      o.vis = s.front && s.x > -60 && s.x < e.w + 60 && s.y > -60 && s.y < e.h + 60
      o.gone = false
      if (o.parent && o.true < 6) o.apart = Math.hypot(o.sx - o.parent.sx, o.sy - o.parent.sy)
      else o.apart = 99
    }
    // hidden behind something bigger and nearer?
    const large = this.list.filter(o => o.true > 3 && o.front)
    for (const o of this.list) for (const q of large) if (q !== o && q.cd < o.cd && Math.hypot(q.sx - o.sx, q.sy - o.sy) + o.true * 0.8 < q.true) o.gone = true
    for (const o of this.list) o.over = large.some(q => q !== o && q.cd < o.cd && q.true > 12 && Math.hypot(q.sx - o.sx, q.sy + 8 - o.sy) < q.true + 8)
    const order = [...this.list].sort((a, b) => b.cd - a.cd)
    const time = (performance.now() / 1000) % 20000
    const box = (u, x, y, hx, hy) => u.uBox.value.set(x / e.w * 2 - 1, 1 - y / e.h * 2, hx / e.w * 2, hy / e.h * 2)
    order.forEach((o, i) => {
      const b = o.body, sel = o.id === e.selectedId, sun = b.kind === 'sun'
      o.glare.renderOrder = i * 3; o.glare.visible = false
      const ext = (sun ? 6 : b.rings ? (o.id === 'Saturn' ? 2.4 : 2.05) : AIR[o.id] ? 1.12 : 1.03) * (b.shape ? 1.25 : 1)
      const reach = o.R * ext / o.cd
      const inView = reach > 0.75 || (o.front && o.sx > -o.true * ext * 2 - 60 && o.sx < e.w + o.true * ext * 2 + 60 && o.sy > -o.true * ext * 2 - 60 && o.sy < e.h + o.true * ext * 2 + 60)
      this.big = Math.max(this.big, inView && !o.gone && !sun ? o.true : 0)

      // photo from afar, model once you arrive
      const size = o.true / m
      if (o.photoKey && (sel || o.true > 0.5 || !b.of)) this.loadPhoto(o)
      // (seen from one of its own moons, a planet is close enough for the model)
      const kin = BODY.get(e.selectedId)?.of === o.id
      const want = o.photo && !o.gone && !(kin && size > 0.012) ? (e.useModels ? 1 - smooth(0.05, 0.13, size) : 1) : 0
      const k = e.instant ? 1 : 1 - Math.exp(-(e.dt || 0.016) * 4.5)
      o.photoA = o.photoA === undefined ? want : Math.abs(want - o.photoA) < 0.01 ? want : o.photoA + (want - o.photoA) * k
      o.detA = 1 - o.photoA

      // the body itself
      const show = inView && !o.gone && o.true > (sun ? 2.5 : 0.9) && o.photoA < 0.995
      if (show && !o.mesh) this.build(o)
      if (o.mesh) o.mesh.visible = show
      if (show) {
        const u = o.mesh.material.uniforms, rel = sub(P, o.pos).map(v => v / o.R), A = o.ax
        o.mesh.renderOrder = i * 3 + 1
        if (reach > 0.75 || !o.front) u.uBox.value.set(0, 0, 1, 1)
        else {
          // a sphere off to the side looks stretched: size the quad for that
          const tx = (o.sx / e.w * 2 - 1) * tan[0], ty = (1 - (o.sy + e.lift) / e.h * 2) * tan[1], ph = Math.atan(Math.hypot(tx, ty)), an = Math.asin(Math.min(0.9, reach))
          const far = Math.tan(Math.min(1.5, ph + an)) - Math.tan(ph), half = (Math.max(far, Math.tan(an) / Math.cos(ph)) * pxRad) * 1.04 + 3
          box(u, o.sx, o.sy, half, half)
        }
        u.uAxes.value.set(A.x[0], A.y[0], A.z[0], A.x[1], A.y[1], A.z[1], A.x[2], A.y[2], A.z[2])
        u.uEye.value.set(dot(rel, A.x), dot(rel, A.y), dot(rel, A.z))
        u.uPix.value = 1 / pxRad / e.dpr; u.uTime.value = time; u.uAlpha.value = all * (1 - o.photoA)
        if (!sun) this.light(o, u, A)
      }

      // a dot or a glow when it is too small to see
      const min = sun ? 3.6 : b.of ? 1.6 : 2.6
      const dotA = (sun ? 1 - smooth(m * 0.02, m * 0.09, o.true) : 1 - smooth(min * 0.9, min * 1.9, o.true)) * all * (b.of ? smooth(16, 34, o.apart) : 1) * (o.gone || !o.front ? 0 : 1)
      if (dotA > 0.01 && o.front && (sun || o.photoA < 0.99)) {
        const core = sun ? Math.max(o.true, min, o.photoA > 0.02 ? o.shown * 0.85 * o.photoA : 0) : Math.max(o.true, min), half = sun ? clamp(core * 7 + 55, 60, m * 0.7) : core * 4.5, u = o.glare.material.uniforms
        box(u, o.sx, o.sy, half, half)
        u.uCore.value = core / half; u.uAlpha.value = dotA * (sun ? 1 : 0.95) * (sun ? 1 : 1 - o.photoA)
        o.glare.visible = true
      }
      o.dot = dotA
      const base = clamp(m * 0.024, 11, 18) * (sun || b.id === 'Moon' ? 1 : 0.6)
      const wantShown = o.photo && o.photoA > 0.02 ? Math.max(o.true, base * (sel ? 1.25 : 1) * (b.of ? smooth(14, 40, o.apart) : 1)) : Math.max(o.true, min)
      o.shown = wantShown
      if (o.photo) {
        const a = o.photoA * all * (o.gone ? 0 : 1)
        o.photo.visible = a > 0.01 && inView && o.front && o.shown > 2
        if (o.photo.visible) {
          const u = o.photo.material.uniforms, half = o.shown * o.photoSpan
          o.photo.renderOrder = i * 3 + 2
          box(u, o.sx, o.sy, half, half); u.uAlpha.value = a; u.uSolid.value = 1
        }
      }
    })
    this.drawOrbits(pxRad, all)
    const w = this.beltMat.uniforms
    w.uCam.value.set(P[0] / AU, P[1] / AU, P[2] / AU); w.uYears.value = (this.time / 31557600000) % 1e5; w.uAlpha.value = all * clamp(2.7 * AU / Math.max(toSun, 1e-12) * pxRad / 260, 0.10, 1) * (1 - 0.8 * smooth(0.05, 0.25, this.big / m)) * (1 - smooth(300, 1500, toSun / AU))
    this.beltPts.visible = w.uAlpha.value > 0.02
    this.lineMat.uniforms.uView.value.set(e.w / 2, e.h / 2)
    this.trim()
    e.renderer.render(this.scene, e.camera)
  }

  light(o, u, A) {
    const sun = o.pos.map(v => -v), D = len(sun), s = sun.map(v => v / D)
    u.uSun.value.set(dot(s, A.x), dot(s, A.y), dot(s, A.z)); u.uSunR.value = this.byId.get('Sun').R / D
    const id = o.id.toLowerCase(), t = this.map(id)
    if (t) { u.uTex.value = t; u.uTexW.value = t.image.width }
    u.uHas.value = t ? 1 : 0
    if (o.body.kind === 'earth') {
      const n = this.map('earth-night'), c = this.map('earth-clouds')
      u.uExtra.value = n && c ? 1 : 0
      if (n && c) { u.uNight.value = n; u.uCloud.value = c }
      u.uCloudTurn.value = (this.time / 8.64e7 * 0.02) % 1
    }
    if (o.body.rings) { const r = this.map(`${id}-rings`); u.uRing.value = r; u.uRingGain.value = r ? (o.id === 'Saturn' ? 1.25 : 0.6) : 0 }
    // what could cast a shadow on it: its planet, or its own moons passing the Sun
    const occ = []
    for (const q of o.parent ? [o.parent] : o.moons) {
      const w = sub(q.pos, o.pos).map(v => v / o.R), al = dot(w, s)
      if (al <= 0) continue
      const pr = len(w.map((v, i) => v - s[i] * al)), R = q.R / o.R
      if (pr < 1.1 + R + al * u.uSunR.value) occ.push([w, R])
    }
    u.uOcc.value.forEach((v, i) => { const q = occ[i]; if (q) v.set(dot(q[0], A.x), dot(q[0], A.y), dot(q[0], A.z), q[1]); else v.set(0, 0, 0, 0) })
  }

  drawOrbits(pxRad, all) {
    const e = this.e, P = e.P, n = this.n, m = Math.min(e.w, e.h)
    let k = 0
    if (e.showLinks) for (const o of this.list) {
      if (o.id === 'Sun') continue
      const c = o.parent ? o.parent.pos : [0, 0, 0], a = o.body.a ? o.body.a * KM : len(o.pos), dist = Math.max(len(sub(P, c)), 1e-20)
      const px = a / dist * pxRad
      // a moon's orbit only near its planet; everything steps aside for a close-up
      const alpha = all * (o.parent ? smooth(18, 50, px) * smooth(3000, 600, dist / o.parent.R) : smooth(9, 30, px)) * (1 - 0.88 * smooth(0.04, 0.22, Math.max(o.true, o.parent ? 0 : this.big) / m)) * (o.parent ? 1 : 1 - 0.75 * smooth(0.02, 0.15, this.big / m))
      if (alpha < 0.02) continue
      const period = (o.body.a ? 3e5 : 3e7) * 1000
      if (!o.path || Math.abs(this.time - o.pathAt) > period * 0.004) { o.path = orbitPath(o.id, this.state, this.date, n); o.pathAt = this.time }
      const now = sub(o.pos, c), fix = sub(now, o.path[n]), C = o.tintC || (o.tintC = new THREE.Color(o.color))
      let ax, ay, az
      for (let i = 0; i <= n * 2; i++) {
        const w = 1 - Math.abs(i - n) / n, q = o.path[i]
        const x = (q[0] + fix[0] * w + c[0] - P[0]) / AU, y = (q[1] + fix[1] * w + c[1] - P[1]) / AU, z = (q[2] + fix[2] * w + c[2] - P[2]) / AU
        if (i) {
          this.from.setXYZ(k, ax, ay, az); this.to.setXYZ(k, x, y, z)
          const g = i <= n ? 0.26 + 0.7 * ((i / n) ** 2.2) : 0.26
          this.tint.setXYZW(k++, C.r, C.g, C.b, g * alpha)
        }
        ax = x; ay = y; az = z
      }
    }
    this.lines.geometry.instanceCount = k
    this.lines.visible = k > 0
    this.from.needsUpdate = this.to.needsUpdate = this.tint.needsUpdate = true
  }

  dispose() {
    this.dead = true
    for (const m of this.maps.values()) m.t?.dispose()
    this.scene.traverse(x => { if (x.material) { x.material.uniforms.uTex?.value?.dispose?.(); x.material.dispose(); if (x.geometry !== this.e.quad) x.geometry.dispose() } })
    for (const o of this.list) o.el.remove()
  }
}

// facts for the info card
export function bodyInfo(engine, id) {
  const S0 = engine.solar, o = S0.byId.get(id)
  if (!o) return null
  const E = S0.byId.get('Earth').pos, b = o.body
  return { id, name: id, body: b, type: b.type, color: b.col, fact: b.fact, width: Math.round(2 * b.r), fromEarth: len(sub(o.pos, E)) / KM, fromParent: b.of ? len(sub(o.pos, o.parent.pos)) / KM : id === 'Sun' ? 0 : len(o.pos) / KM, moons: o.moons.map(q => q.id), parent: b.of || null, hasPhoto: !!o.photoKey }
}
export { BODY }
