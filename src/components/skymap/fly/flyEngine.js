// Fly-through of the Milky Way with the user's own photos as 3D objects.
//
// Units are thousands of light-years (kly) with the Sun at the origin: +x towards
// the galactic centre, +y north galactic pole. The camera always sits at the origin
// of the render scene and the world is moved around it in double precision, so a
// 20 km moon and a galaxy 50 Mly away can share one scene.
import * as THREE from 'three'
import { eqUnit, eqToGal, galToScene } from '../targets.js'
import { R0 } from '../galaxyModel.js'
import SIZES from '../../../data/skymap/sizes.json'
import { PhotoLoader } from './photoLoader.js'
import { syntheticLayers } from './photoVolume.js'
import * as S from './shaders.js'
import { modelFor } from './models.js'
import { SolarSystem, POLE } from './solar.js'
import { AU, KM } from './bodies.js'
import { buildModel } from './modelBuilder.js'
import mwColorUrl from '../../../assets/galaxy/mw-color.webp'
import mwDataUrl from '../../../assets/galaxy/mw-data.webp'
import gaiaUrl from '../../../assets/galaxy/gaia-sky.webp'
import mwStarsUrl from '../../../assets/galaxy/mw-stars.bin?url'
import fieldUrl from '../../../assets/galaxy/galaxies.bin?url'
import atlasUrl from '../../../assets/galaxy/galaxy-atlas.webp'
import stars3dUrl from '../../../assets/galaxy/stars3d.bin?url'

const SUN = [0, 0, 0], CENTRE = [R0, 0, 0]
const FOV = 52
const HALF_TAN = Math.tan(FOV / 2 * Math.PI / 180)
const PITCH_MAX = 1.54
const D_MIN = 1e-15, D_MAX = 3e6
const MAX_VOLUMES = 3
export const HOME_LIMIT_LY = 250000 // farther than this is outside the Milky Way

const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const lerp = (a, b, t) => a + (b - a) * t
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const ease = t => t * t * t * (t * (6 * t - 15) + 10)
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const angDiff = (a, b) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d }
const backVec = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]
const rng = seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
const hash = str => { let h = 7; for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 2147483647; return h || 1 }

// Region labels, measured off the annotated version of NASA's map (px of 1100)
const px = (x, y) => [R0 - (x - 548.5) * S.MAP_WIDTH / 1100, 0, -(y - 549) * S.MAP_WIDTH / 1100]
const REGIONS = [
  { text: 'Scutum–Centaurus Arm', p: px(330, 372) }, { text: 'Norma Arm', p: px(515, 414) },
  { text: 'Sagittarius Arm', p: px(480, 690) }, { text: 'Perseus Arm', p: px(800, 655) },
  { text: 'Outer Arm', p: px(790, 765) }, { text: 'Orion Spur', p: px(784, 590) },
  { text: 'Galactic centre', p: CENTRE },
]

// Clusters of galaxies and other landmarks: RA, dec, distance in kly
const at = (ra, dec, D) => galToScene(eqToGal(eqUnit(ra, dec))).map(v => v * D)
const COSMOS = [
  { text: 'Milky Way', p: CENTRE, from: 330 },
  { text: 'Virgo Cluster', p: at(187.7, 12.4, 54000) }, { text: 'Fornax Cluster', p: at(54.6, -35.45, 63000) },
  { text: 'Centaurus Cluster', p: at(192.2, -41.3, 147000) }, { text: 'Perseus Cluster', p: at(49.95, 41.51, 238000) },
  { text: 'Coma Cluster', p: at(194.95, 27.98, 322000) },
].map(g => ({ from: 9000, cosmic: true, ...g }))

function starColor(bv) {
  const t = 4600 * (1 / (0.92 * clamp(bv, -0.4, 2) + 1.7) + 1 / (0.92 * clamp(bv, -0.4, 2) + 0.62)) / 100
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332)
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755)
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04
  return [r, g, b].map(v => clamp(v, 0, 255) / 255)
}

function noiseTexture(N = 48) {
  // tileable value noise, two octaves
  const r = rng(77), oct = [6, 12]
  const grids = oct.map(n => Float32Array.from({ length: n * n * n }, r))
  const data = new Uint8Array(N * N * N)
  const sm = t => t * t * (3 - 2 * t)
  const sample = (g, n, x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z)
    const u = sm(x - xi), v = sm(y - yi), w = sm(z - zi)
    const q = (a, b, c) => g[((c % n) * n + (b % n)) * n + (a % n)]
    const X = (b, c) => lerp(q(xi, b, c), q(xi + 1, b, c), u)
    const Y = c => lerp(X(yi, c), X(yi + 1, c), v)
    return lerp(Y(zi), Y(zi + 1), w)
  }
  for (let z = 0, i = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const v = sample(grids[0], 6, x / N * 6, y / N * 6, z / N * 6) * 0.65 + sample(grids[1], 12, x / N * 12, y / N * 12, z / N * 12) * 0.35
    data[i] = clamp((v - 0.5) * 1.35 + 0.5, 0, 1) * 255
  }
  const t = new THREE.Data3DTexture(data, N, N, N)
  t.format = THREE.RedFormat
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}

// Smooth zoom-and-pan between two views (van Wijk & Nuij 2003): backs out far
// enough to keep both ends in context, then dives in.
function zoomPath(u1, w0, w1, rho = 1.25) {
  const r2 = rho * rho
  if (u1 / Math.min(w0, w1) < 1e-4) {
    const k = Math.log(w1 / w0)
    return { S: Math.abs(k) / rho, at: s => ({ u: s, v: 1 - s, w: w0 * Math.exp(k * s) }) }
  }
  const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * u1 * u1) / (2 * w0 * r2 * u1)
  const b1 = (w1 * w1 - w0 * w0 - r2 * r2 * u1 * u1) / (2 * w1 * r2 * u1)
  const rr = b => -Math.asinh(b) // = ln(sqrt(b²+1) − b), without cancellation
  const a0 = rr(b0), a1 = rr(b1), SS = (a1 - a0) / rho
  return {
    S: SS,
    at: s => {
      const q = rho * s * SS + a0
      return {
        // fraction covered and fraction left, each without cancellation
        u: clamp(w0 / r2 * Math.sinh(q - a0) / Math.cosh(q) / u1, 0, 1),
        v: clamp(w1 / r2 * Math.sinh(a1 - q) / Math.cosh(q) / u1, 0, 1),
        w: w0 * Math.cosh(a0) / Math.cosh(q),
      }
    },
  }
}

// the stops on the tour of the planets; moons you have photographed are added
const SOLAR_TOUR = ['Sun', 'Mercury', 'Venus', 'Earth', 'Moon', 'Mars', 'Jupiter', 'Io', 'Europa', 'Saturn', 'Titan', 'Enceladus', 'Uranus', 'Miranda', 'Neptune', 'Triton', 'Pluto']

export class FlyEngine {
  constructor(container, { onSelect, onTour, onFlying, onStatus } = {}) {
    this.container = container
    this.cb = { onSelect, onTour, onFlying, onStatus }
    this.objects = []
    this.byId = new Map()
    this.selectedId = null
    this.showLabels = true
    this.showLinks = true
    this.glow = 0.7
    this.useModels = true
    this.freeFlight = false
    this.keys = new Set()
    this.stick = { x: 0, y: 0, lift: 0 }
    this.vel = [0, 0, 0]
    this.throttle = 1
    this.quality = 1
    this.frame = 0
    this.textures = []
    this.workers = new Set()
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    this.idle = 0
    this.sway = !this.reduced
    this.cam = { F: [R0, 0, 0], yaw: Math.PI * 1.2, pitch: 0.75, d: 118 }
    this.P = [0, 0, 0]

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' })
    if (!r.capabilities.isWebGL2) { r.dispose(); throw new Error('WebGL 2 is required') }
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    r.setPixelRatio(this.dpr)
    r.autoClear = false
    r.outputColorSpace = THREE.LinearSRGBColorSpace // shaders write display values
    r.domElement.className = 'sm-canvas'
    container.appendChild(r.domElement)
    this.labelLayer = document.createElement('div')
    this.labelLayer.className = 'sm-labels'
    container.appendChild(this.labelLayer)

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 1e-8, 1e7)
    this.rot = new THREE.Matrix3()
    this.loader = new PhotoLoader()
    this.halfTan = HALF_TAN
    this.tilt = new THREE.Quaternion()
    this.build()
    this.solar = new SolarSystem(this)
    this.bind()
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(container)
    this.resize()
    this.last = performance.now()
    this.loop = this.loop.bind(this)
    this.raf = requestAnimationFrame(this.loop)
  }

  // ── Scene ──
  mat(vs, fs, uniforms, extra = {}) {
    return new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, transparent: true, ...extra })
  }
  add(vs, fs, uniforms) { return this.mat(vs, fs, uniforms, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }) }
  over(vs, fs, uniforms, extra) { return this.mat(vs, fs, uniforms, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...extra }) }

  loadTexture(url, mips, done) {
    const t = new THREE.TextureLoader().load(url, () => { if (this.dead) t.dispose(); else done?.() })
    t.colorSpace = THREE.NoColorSpace
    t.generateMipmaps = mips
    t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
    this.textures.push(t)
    return t
  }

  build() {
    this.noise = noiseTexture()
    this.quad = new THREE.PlaneGeometry(2, 2)
    const target = type => new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false })
    this.galRT = target(THREE.HalfFloatType)
    this.volRT = target(THREE.UnsignedByteType)
    this.gasRT = target(THREE.HalfFloatType)
    const pass = m => { const s = new THREE.Scene(); const q = new THREE.Mesh(this.quad, m); q.frustumCulled = false; s.add(q); return s }
    const tan = new THREE.Vector2()
    this.tan = tan
    this.shift = new THREE.Vector2()
    this.lift = 0

    let need = 2
    const ready = () => { if (--need === 0) this.galReady = true }
    this.galMat = this.mat(S.QUAD_VS, S.GALAXY_FS, {
      uMap: { value: this.loadTexture(mwColorUrl, true, ready) }, uData: { value: this.loadTexture(mwDataUrl, true, ready) }, uNoise: { value: this.noise },
      uCam: { value: new THREE.Vector3() }, uRot: { value: this.rot }, uTan: { value: tan }, uShift: { value: this.shift }, uPix: { value: 0.001 }, uFrame: { value: 0 },
    }, { defines: { STEPS: 64 }, blending: THREE.NoBlending })
    this.galScene = pass(this.galMat)
    this.compMat = this.mat(S.QUAD_VS, S.COMPOSITE_FS, {
      uGal: { value: this.galRT.texture }, uGaia: { value: this.loadTexture(gaiaUrl, false, () => { this.gaiaReady = true }) }, uRot: { value: this.rot }, uTan: { value: tan }, uShift: { value: this.shift },
      uNear: { value: 0 }, uGlow: { value: 1 }, uTexel: { value: new THREE.Vector2() }, uHas: { value: 0 },
    }, { blending: THREE.NoBlending })
    this.compScene = pass(this.compMat)
    this.blitMat = this.over(S.QUAD_VS, S.BLIT_FS, { uTex: { value: this.volRT.texture }, uTexel: { value: new THREE.Vector2() } })
    this.blitScene = pass(this.blitMat)

    this.gasBlit = this.over(S.QUAD_VS, S.GASBLIT_FS, { uTex: { value: this.gasRT.texture }, uExposure: { value: 1 } })
    this.gasBlitScene = pass(this.gasBlit)
    this.gasScene = new THREE.Scene()   // detailed gas models, summed in linear light

    this.scene = new THREE.Scene()      // background points, sprites, lines
    this.volScene = new THREE.Scene()   // ray-marched objects
    this.frontScene = new THREE.Scene() // stars inside those objects
    this.boxGeo = new THREE.BoxGeometry(2, 2, 2)

    // faint far-away galaxies all around
    const r = rng(5), nf = 900
    const fp = new Float32Array(nf * 3), ft = new Float32Array(nf * 4)
    for (let i = 0; i < nf; i++) {
      const y = r() * 2 - 1, a = r() * 6.2832, c = Math.sqrt(1 - y * y), w = r()
      fp.set([c * Math.cos(a), y, c * Math.sin(a)], i * 3)
      ft.set([lerp(0.7, 1, w), 0.82, lerp(1, 0.72, w), r() ** 5], i * 4)
    }
    this.farMat = this.add(S.FAR_VS, S.STAR_FS, { uDpr: { value: this.dpr }, uAlpha: { value: 1 } })
    this.scene.add(this.points({ position: [fp, 3], tint: [ft, 4] }, this.farMat))

    // wrap-around star boxes at three scales
    this.drift = [0.05, 0.5, 5].map((box, k) => {
      const n = 1500, p = new Float32Array(n * 3), t = new Float32Array(n * 4)
      for (let i = 0; i < n; i++) {
        p.set([r(), r(), r()], i * 3)
        const c = starColor(r() * 1.5 - 0.2)
        t.set([...c.map(v => lerp(v, 1, 0.25)), 0.2 + r() ** 6 * 2.2], i * 4)
      }
      const m = this.add(S.DRIFT_VS, S.STAR_FS, { uOffset: { value: new THREE.Vector3() }, uBox: { value: box }, uDpr: { value: this.dpr }, uAlpha: { value: 0 } })
      const pts = this.points({ position: [p, 3], tint: [t, 4] }, m)
      pts.renderOrder = 1 + k
      this.scene.add(pts)
      return { m, box, pts }
    })
    this.loadStars()
    this.loadField()

    // connection lines
    this.lineGeo = new THREE.BufferGeometry()
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(16 * 3), 3))
    this.lineGeo.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(16 * 4), 4))
    this.lines = new THREE.LineSegments(this.lineGeo, this.add(S.LINE_VS, S.LINE_FS, {}))
    this.lines.frustumCulled = false
    this.lines.renderOrder = 5
    this.scene.add(this.lines)

    this.regionLabels = [...REGIONS, ...COSMOS].map(g => ({ ...g, el: this.label('region', g.text) }))
    this.sunLabel = this.label('home', '')
    this.sunLabel.innerHTML = '<b>Sun</b><span>you are here</span>'
    this.linkLabels = [0, 1, 2, 3].map(() => this.label('ring', ''))
  }

  points(attrs, material) {
    const g = new THREE.BufferGeometry()
    for (const [k, [arr, n, norm]] of Object.entries(attrs)) g.setAttribute(k, new THREE.BufferAttribute(arr, n, !!norm))
    const p = new THREE.Points(g, material)
    p.frustumCulled = false
    return p
  }

  // ten thousand real galaxies from the NGC and IC catalogues
  async loadField() {
    try {
      const b = await fetch(fieldUrl).then(q => { if (!q.ok) throw new Error('field'); return q.arrayBuffer() })
      if (this.dead) return
      const v = new DataView(b), W = 26, n = Math.floor(b.byteLength / W)
      const place = new Float32Array(n * 4), A = new Int8Array(n * 3), B = new Int8Array(n * 3), look = new Float32Array(n * 2)
      for (let i = 0; i < n; i++) {
        const o = i * W
        for (let k = 0; k < 4; k++) place[i * 4 + k] = v.getFloat32(o + k * 4, true)
        for (let k = 0; k < 3; k++) { A[i * 3 + k] = v.getInt8(o + 16 + k); B[i * 3 + k] = v.getInt8(o + 19 + k) }
        look.set([v.getUint8(o + 22), v.getUint8(o + 23) / 255], i * 2)
      }
      const g = new THREE.InstancedBufferGeometry()
      g.index = this.quad.index; g.setAttribute('position', this.quad.attributes.position)
      const add = (k, arr, m, norm) => g.setAttribute(k, new THREE.InstancedBufferAttribute(arr, m, !!norm))
      add('place', place, 4); add('axisA', A, 3, true); add('axisB', B, 3, true); add('look', look, 2)
      g.instanceCount = n
      this.fieldRadii = Float32Array.from({ length: n }, (_, i) => place[i * 4 + 3])
      this.fieldMat = this.over(S.FIELD_VS, S.FIELD_FS, { uAtlas: { value: this.loadTexture(atlasUrl, true) }, uCam: { value: new THREE.Vector3() }, uPxRad: { value: 900 }, uAlpha: { value: 0 }, uMin: { value: 1.9 } }, { side: THREE.DoubleSide })
      this.field = new THREE.Mesh(g, this.fieldMat)
      this.field.frustumCulled = false
      this.field.renderOrder = 0.5
      this.scene.add(this.field)
      this.maskField()
    } catch (e) { console.warn('Galaxy catalogue unavailable', e) }
  }
  // leave out the ones you have photographed: they are drawn from your photo
  maskField() {
    if (!this.field) return
    const a = this.field.geometry.attributes.place, p = a.array, mine = this.objects.filter(o => o.beyond)
    for (let i = 0; i < this.fieldRadii.length; i++) {
      const x = p[i * 4], y = p[i * 4 + 1], z = p[i * 4 + 2], D = Math.hypot(x, y, z)
      const hit = mine.some(o => (x * o.u[0] + y * o.u[1] + z * o.u[2]) / D > Math.cos(Math.max(0.0012, o.R / o.D * 0.25)))
      p[i * 4 + 3] = hit ? 0 : this.fieldRadii[i]
    }
    a.needsUpdate = true
  }

  async loadStars() {
    const get = u => fetch(u).then(r => { if (!r.ok) throw new Error(u); return r.arrayBuffer() })
    try {
      const [a, b] = await Promise.all([get(mwStarsUrl), get(stars3dUrl)])
      if (this.dead) return
      // Star clusters from the face-on map; height above the plane isn't in the
      // map, so it is drawn from the disc's real thickness.
      {
        const v = new DataView(a), n = Math.floor(a.byteLength / 8), r = rng(11)
        const p = new Float32Array(n * 3), t = new Uint8Array(n * 4)
        for (let i = 0; i < n; i++) {
          const o = i * 8
          const x = (0.5 - v.getUint16(o, true) / 65535) * S.MAP_WIDTH, z = -(v.getUint16(o + 2, true) / 65535 - 0.5) * S.MAP_WIDTH
          const h = 0.16 + 0.9 * Math.exp(-(x * x + z * z) / 60)
          p.set([x, -Math.log(1 - r() * 0.98) * h * (r() < 0.5 ? -1 : 1), z], i * 3)
          t.set([v.getUint8(o + 4), v.getUint8(o + 5), v.getUint8(o + 6), v.getUint8(o + 7)], i * 4)
        }
        this.mapStarMat = this.add(S.MAPSTAR_VS, S.STAR_FS, { uPxRad: { value: 900 }, uDpr: { value: this.dpr }, uGlow: { value: 1 } })
        this.mapStars = this.points({ position: [p, 3], tint: [t, 4, true] }, this.mapStarMat)
        this.scene.add(this.mapStars)
      }
      {
        const v = new DataView(b), n = Math.floor(b.byteLength / 12)
        const p = new Float32Array(n * 3 + 3), c = new Float32Array(n * 3 + 3), m = new Float32Array(n + 1)
        for (let i = 0; i < n; i++) {
          const o = i * 12, ly = v.getFloat32(o + 4, true)
          const u = galToScene(eqToGal(eqUnit(v.getUint16(o, true) / 65535 * 360, v.getInt16(o + 2, true) / 32767 * 90)))
          p.set(u.map(q => q * ly / 1000), i * 3)
          c.set(starColor(v.getInt16(o + 10, true) / 1000), i * 3)
          m[i] = v.getInt16(o + 8, true) / 1000 - 5 * Math.log10(ly / 32.616)
        }
        c.set([1, 0.93, 0.78], n * 3); m[n] = 4.83 // the Sun itself
        this.realMat = this.add(S.REALSTAR_VS, S.STAR_FS, { uDpr: { value: this.dpr }, uScale: { value: 1 } })
        this.realStars = this.points({ position: [p, 3], color: [c, 3], absMag: [m, 1] }, this.realMat)
        this.scene.add(this.realStars)
      }
    } catch (e) { console.warn('Star data unavailable', e) }
  }

  // ── The user's objects ──
  setTargets(targets) {
    this.solar.setTargets(targets)
    const keep = targets.filter(t => !t.solar && t.distanceLy && Number.isFinite(t.ra))
    const sig = keep.map(t => `${t.id}|${t.image}|${t.observations.length}`).join()
    if (sig === this.sig) return
    this.sig = sig
    for (const o of this.objects) this.freeObject(o)
    this.objects = keep.map(t => this.makeObject(t))
    this.byId = new Map(this.objects.map(o => [o.id, o]))
    if (this.selectedId && !this.byId.has(this.selectedId)) this.select(null)
    for (const o of [...this.objects].sort((a, b) => a.t.distanceLy - b.t.distanceLy)) this.loadSmall(o)
    this.maskField()
  }

  makeObject(t) {
    const u = galToScene(eqToGal(eqUnit(t.ra, t.dec)))
    const D = t.distanceLy / 1000
    const g = t.group.key
    const known = SIZES[t.name]
    const size = known || (g === 'galaxy' ? [6, 4] : g === 'planetary' ? [1, 1] : [15, 12])
    const pos = u.map(q => q * D)
    // local frame: +z towards Earth, so from home the photo looks as taken
    const ez = new THREE.Vector3(-u[0], -u[1], -u[2])
    const ex = new THREE.Vector3(0, 1, 0).cross(ez)
    if (ex.lengthSq() < 1e-6) ex.set(1, 0, 0)
    ex.normalize()
    const ey = new THREE.Vector3().crossVectors(ez, ex)
    const color = new THREE.Color(t.group.color)
    const R = Math.max(D * Math.tan(size[0] / 2 / 60 * Math.PI / 180), 1e-5)
    const name = t.common || t.name
    const el = this.label('target', '')
    el.innerHTML = '<b></b><span></span>'
    el.firstChild.textContent = name
    el.firstChild.style.color = t.group.color
    const uniforms = {
      uCenter: { value: new THREE.Vector2() }, uHalf: { value: new THREE.Vector2() }, uTex: { value: null }, uColor: { value: color },
      uAlpha: { value: 1 }, uTexOn: { value: 0 }, uAspect: { value: new THREE.Vector2(1, 1) }, uHot: { value: 0 }, uZoom: { value: 1 },
    }
    const sprite = new THREE.Mesh(this.quad, this.over(S.SPRITE_VS, S.SPRITE_FS, uniforms))
    sprite.frustumCulled = false
    sprite.renderOrder = 6
    this.scene.add(sprite)
    const elliptical = g === 'galaxy' && /elliptical|lenticular/i.test(t.type)
    const o = {
      id: t.id, t, name, pos, u, D, R, el, sprite, ez, group: g, hint: { group: g, size: known },
      axis: clamp(size[1] / size[0], 0.05, 1),
      basis: new THREE.Matrix4().makeBasis(ex, ey, ez), ex, ey,
      yaw: Math.atan2(ez.x, ez.z), pitch: Math.asin(clamp(ez.y, -1, 1)),
      form: g === 'planetary' || (g === 'snr' && size[0] < 12) ? 1 : g === 'globular' || elliptical ? 3 : g === 'galaxy' ? 2 : 0,
      beyond: t.distanceLy > HOME_LIMIT_LY, seed: hash(t.id), layers: null, full: null, vol: null,
      model: modelFor(t.name), det: null, detA: 0,
    }
    o.mr = o.model ? D * Math.tan(o.model.r / 60 * Math.PI / 180) : R // radius of the detailed model
    return o
  }

  texture(l) {
    const t = new THREE.DataTexture(l.data, l.w, l.h, THREE.RGBAFormat)
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.magFilter = THREE.LinearFilter
    t.generateMipmaps = true
    t.needsUpdate = true
    return t
  }

  loadSmall(o) {
    const use = l => {
      if (this.dead || !this.byId.has(o.id) || this.byId.get(o.id) !== o) return
      o.layers = l
      o.tex = this.texture(l)
      const u = o.sprite.material.uniforms
      u.uTex.value = o.tex; u.uTexOn.value = 1; u.uAspect.value.set(...l.aspect)
      if (o.vol && !o.full) this.freeVolume(o)
    }
    if (!o.t.image) { use(syntheticLayers(o.group, o.seed)); return }
    this.loader.request(o.t.image, 'small', o.hint).then(use, () => use(syntheticLayers(o.group, o.seed)))
  }

  loadFull(o) {
    if (o.full || o.fullPending || !o.t.image || o.layers?.synthetic) return
    o.fullPending = true
    this.loader.request(o.t.image, 'full', o.hint, true).then(l => {
      o.fullPending = false
      if (this.dead || this.byId.get(o.id) !== o) return
      o.full = l
      this.freeVolume(o)
    }, () => { o.fullPending = 'failed' })
  }

  makeVolume(o) {
    const l = o.full || o.layers
    if (!l) return
    const scale = o.R / l.extent                         // kly per local unit
    const hz = o.form === 2 ? 1.6 : o.form === 1 ? l.rim * 1.04 + 0.2 : clamp(l.extent * 1.05, 0.45, 0.85)
    const reach = Math.max(this.viewOf(o).d / scale, hz + 0.8) // arrival distance in local units
    const half = new THREE.Vector3(l.aspect[0] * (1 + 0.6 * hz / (2 + hz)), l.aspect[1] * (1 + 0.6 * hz / (2 + hz)), hz)
    const tilt = new THREE.Vector2()
    if (o.form === 2) {
      // disc inclination from the catalogued axis ratio, direction from the photo
      const inc = Math.acos(clamp(Math.sqrt(Math.max(0, (o.axis ** 2 - 0.02) / 0.98)), 0.28, 1))
      const s = Math.tan(inc) * (o.seed % 2 ? 1 : -1)
      tilt.set(-Math.sin(l.angle) * s, Math.cos(l.angle) * s)
    }
    const tex = o.full ? this.texture(l) : o.tex
    const m = this.over(S.VOLUME_VS, S.VOLUME_FS, {
      uTex: { value: tex }, uNoise: { value: this.noise }, uEye: { value: new THREE.Vector3() }, uHalf3: { value: half },
      uCentre: { value: new THREE.Vector2(...l.centre) }, uTilt: { value: tilt }, uExtent: { value: l.extent }, uForm: { value: o.form },
      uAlpha: { value: 0 }, uSeed: { value: (o.seed % 97) / 9.7 }, uFrame: { value: 0 }, uAspect: { value: new THREE.Vector2(...l.aspect) }, uDist: { value: reach }, uRim: { value: l.rim }, uGain: { value: o.group === 'globular' ? 0.3 : 1 }, uTexSize: { value: Math.max(l.w, l.h) },
    }, { side: THREE.BackSide, defines: { VSTEPS: 72 } })
    const mesh = new THREE.Mesh(this.boxGeo, m)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    this.volScene.add(mesh)

    // the photo's stars, spread in depth
    const r = rng(o.seed)
    // thin the star field out towards the photo's edge instead of ending in a rectangle
    const field = l.stars.filter(s => ((s.x / l.aspect[0]) ** 4 + (s.y / l.aspect[1]) ** 4) ** 0.25 < 0.62 + 0.4 * r())
    if (o.form === 3 && o.group === 'globular') {
      // the crowded core can't be separated into stars in a photo: fill in a Plummer sphere
      for (let i = 0; i < 3200; i++) {
        const q = Math.min(0.34 * l.extent / Math.sqrt(Math.max((r() + 1e-3) ** (-2 / 3) - 1, 1e-4)), l.extent * 2.2)
        const a = r() * 6.2832, y = r() * 2 - 1, c = Math.sqrt(1 - y * y), w = r()
        field.push({ x: l.centre[0] + q * c * Math.cos(a), y: l.centre[1] + q * y, z: q * c * Math.sin(a), f: 0.04 + 0.32 * r() ** 4, c: [1, lerp(0.78, 0.95, w), lerp(0.55, 0.95, w)] })
      }
    }
    const n = field.length
    const p = new Float32Array(n * 3), t = new Float32Array(n * 4)
    const cluster = o.group === 'cluster' || o.group === 'globular'
    field.forEach((s, i) => {
      const rr = Math.hypot(s.x - l.centre[0], s.y - l.centre[1])
      const gauss = Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(6.2832 * r())
      let z
      if (s.z !== undefined) z = s.z
      else if (cluster) z = gauss * (0.12 + 0.55 * rr)
      else if (o.form === 2) z = 0.4 + r() * 2.6              // foreground stars of our own galaxy
      else z = (r() * 2 - 1) * 1.5
      z = Math.min(z, reach * 0.8)
      const w = s.z !== undefined ? 1 : (reach - z) / reach
      p.set([s.x * w, s.y * w, z], i * 3)
      t.set([...s.c, s.f], i * 4)
    })
    const sm = this.add(S.OBJSTAR_VS, S.STAR_FS, { uDpr: { value: this.dpr }, uPx: { value: 1 }, uAlpha: { value: 0 } })
    const pts = this.points({ position: [p, 3], tint: [t, 4] }, sm)
    pts.matrixAutoUpdate = false
    this.frontScene.add(pts)
    o.vol = { mesh, m, pts, sm, scale, half, tex, own: !!o.full, born: performance.now() }
  }

  // ── Detailed models, shown once you are close ──
  runModel(job) {
    return new Promise((ok, no) => {
      let w
      try { w = new Worker(new URL('./modelWorker.js', import.meta.url), { type: 'module' }) } catch { buildModel(job).then(ok, no); return }
      const end = () => { w.terminate(); this.workers.delete(w) }
      this.workers.add(w)
      w.onmessage = ({ data }) => { end(); if (data.error) buildModel(job).then(ok, no); else ok(data.out) }
      w.onerror = () => { end(); buildModel(job).then(ok, no) }
      w.postMessage(job)
    })
  }

  loadModel(o) {
    const m = o.model
    if (!m || !this.useModels || o.det || o.detPending) return
    o.detPending = true
    const am = o.D * Math.PI / 180 / 60                       // kly per arcminute at the object
    const [px, py] = m.image ? this.skyOffset(o, m.image) : [0, 0]
    const light = Math.min(this.w, this.h) < 600 || window.matchMedia?.('(pointer: coarse)').matches
    const job = { kind: m.kind, seed: o.seed }
    if (m.kind === 'globular') Object.assign(job, { core: m.core, tidal: m.tidal, blue: m.blue, count: light ? 45000 : 90000 })
    else if (m.kind === 'gas') {
      let geo = m.geo
      if (m.sphere) {
        const [sx, sy] = this.skyOffset(o, m.sphere)
        geo = { form: 'shell', at: [sx, sy], axes: [m.sphere.r, m.sphere.r, m.sphere.r], thick: 0.06, front: 0.6 }
      }
      Object.assign(job, { url: new URL(m.url, location.href).href, span: m.image.span, geo, relief: m.relief, offset: [px, py], count: light ? 260000 : 560000, reach: this.viewOf(o).d / am })
    }
    const done = make => { o.detPending = false; if (this.dead || this.byId.get(o.id) !== o) return; o.det = make(); o.det.am = am }
    const fail = e => { console.warn('Model unavailable', o.name, e); o.detPending = 'failed' }
    if (m.kind === 'disc') {
      const t = new THREE.TextureLoader().load(m.url, () => done(() => this.discModel(o, m, t, [px, py])), undefined, fail)
      t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4
      return
    }
    this.runModel(job).then(out => done(() => {
      const globular = m.kind === 'globular'
      const mat = globular
        ? this.add(S.MEMBER_VS, S.STAR_FS, { uDpr: { value: this.dpr }, uPx: { value: 1 }, uAlpha: { value: 0 }, uGrow: { value: 1 } })
        : this.add(S.GAS_VS, S.GAS_FS, { uPxRad: { value: 1 }, uScale: { value: 1 }, uMax: { value: 120 }, uSoft: { value: 1 }, uAlpha: { value: 0 } })
      const pts = this.points({ position: [out.pos, 3], tint: [out.tint, 4] }, mat)
      pts.matrixAutoUpdate = false
      const parts = [{ scene: globular ? this.frontScene : this.gasScene, obj: pts, mat }]
      if (!globular && m.image.stars) parts.push(this.fieldStars(o, m, [px, py]))
      for (const p of parts) p.scene.add(p.obj)
      return { kind: m.kind, parts }
    })).catch(fail)
  }

  // where a sky position falls on the object's own plane, in arcminutes west and north
  skyOffset(o, at) {
    const D = Math.PI / 180, d0 = o.t.dec * D, d = at.dec * D, da = (at.ra - o.t.ra) * D
    const c = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(da)
    return [-Math.cos(d) * Math.sin(da) / c / D * 60, (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(da)) / c / D * 60]
  }
  // west, north and Earthward directions at the object, in scene coordinates
  skyBasis(o) {
    if (o.sky) return o.sky
    const at = (ra, dec) => new THREE.Vector3(...galToScene(eqToGal(eqUnit(ra, dec))))
    const z = at(o.t.ra, o.t.dec).negate()
    const n = at(o.t.ra, Math.min(o.t.dec + 0.01, 90)).add(z)
    n.addScaledVector(z, -n.dot(z)).normalize()
    const w = new THREE.Vector3().crossVectors(n, z).normalize()
    return (o.sky = { w, n, z, m: new THREE.Matrix4().makeBasis(w, n, z) })
  }

  // the brightest stars in the image: [west, north, size, r, g, b] each
  fieldStars(o, m, [px, py]) {
    const st = m.image.stars, n = Math.floor(st.length / 6), r = rng(o.seed + 3), p = new Float32Array(n * 3), t = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      const [x, y, s, a, b, c] = st.slice(i * 6, i * 6 + 6)
      const q = Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(6.2832 * r())
      p.set([x + px, y + py, clamp(q * m.r * (s > 0.5 ? 0.22 : 0.55), -m.r * 1.3, m.r * 0.9)], i * 3)
      t.set([a / 255, b / 255, c / 255, s], i * 4)
    }
    const mat = this.add(S.MEMBER_VS, S.STAR_FS, { uDpr: { value: this.dpr }, uPx: { value: 1 }, uAlpha: { value: 0 }, uGrow: { value: m.stars || 1 } })
    const obj = this.points({ position: [p, 3], tint: [t, 4] }, mat)
    obj.matrixAutoUpdate = false
    return { scene: this.frontScene, obj, mat }
  }

  discModel(o, m, tex, at) {
    const D = Math.PI / 180, i = m.inc * D, f = m.image.fill || 1.25
    const dir = a => new THREE.Vector3(-Math.sin(a * D), Math.cos(a * D), 0)
    const major = dir(m.pa), minor = dir(m.near).multiplyScalar(Math.cos(i)).add(new THREE.Vector3(0, 0, Math.sin(i)))
    const normal = new THREE.Vector3().crossVectors(minor, major).normalize()
    const half = new THREE.Vector3(f, 0.55, f)
    const [len, flat, bright, halo] = m.bulge, bc = m.image.bulge || [1, 0.86, 0.66]
    const mat = this.over(S.VOLUME_VS, S.DISC_FS, {
      uTex: { value: tex }, uNoise: { value: this.noise }, uEye: { value: new THREE.Vector3() }, uHalf3: { value: half }, uAlpha: { value: 0 }, uFrame: { value: 0 },
      uBulgeCol: { value: new THREE.Vector3(...bc) }, uBulge: { value: new THREE.Vector4(len, flat, bright, halo) }, uHeight: { value: new THREE.Vector2(0.028, 0.011) },
      uDust: { value: m.dust ?? 1.5 }, uTexel: { value: 2 * f / (tex.image.width / 2) }, uPix: { value: 0.001 },
    }, { side: THREE.BackSide, defines: { DSTEPS: 56 } })
    const obj = new THREE.Mesh(this.boxGeo, mat)
    obj.frustumCulled = false; obj.matrixAutoUpdate = false
    this.volScene.add(obj)
    const stars = this.discStars(o, m, tex, f)
    if (stars) this.frontScene.add(stars.obj)
    return { kind: 'disc', tex, half, at, basis: new THREE.Matrix4().makeBasis(major, normal, minor), parts: [{ scene: this.volScene, obj, mat }, ...(stars ? [stars] : [])] }
  }

  // Resolved stars: scattered where the face-on map is bright, in its colours, through
  // the disc's thickness, plus a bulge and a halo of globular clusters
  discStars(o, m, tex, f) {
    const h = tex.image.height, c = document.createElement('canvas')
    const q = c.width = c.height = Math.min(h, 640), g = c.getContext('2d', { willReadFrequently: true })
    let d
    try { g.drawImage(tex.image, 0, 0, h, h, 0, 0, q, q); d = g.getImageData(0, 0, q, q).data } catch { return null }
    const light = Math.min(this.w, this.h) < 600, N = light ? 26000 : 60000, r = rng(o.seed + 9)
    const cdf = new Float64Array(q * q)
    let sum = 0
    for (let i = 0; i < q * q; i++) { const l = (d[i * 4] + d[i * 4 + 1] * 1.4 + d[i * 4 + 2] * 1.6) / 1020; sum += l < 0.05 ? 0 : l ** 1.7; cdf[i] = sum }
    if (!sum) return null
    const nb = Math.round(N * (m.edge && o.model.id === 'M104' ? 0.22 : 0.07)), nh = 260, n = N + nb + nh
    const p = new Float32Array(n * 3), t = new Float32Array(n * 4), bc = m.image.bulge || [1, 0.86, 0.66]
    for (let i = 0; i < N; i++) {
      const x = r() * sum
      let a = 0, b = q * q - 1
      while (a < b) { const k = (a + b) >> 1; if (cdf[k] < x) a = k + 1; else b = k }
      const X = ((a % q + r()) / q * 2 - 1) * f, Z = (1 - (Math.floor(a / q) + r()) / q * 2) * f
      const C = [d[a * 4] / 255, d[a * 4 + 1] / 255, d[a * 4 + 2] / 255], mx = Math.max(...C, 0.05)
      const y = -Math.log(1 - r() * 0.98) * 0.013 * (r() < 0.5 ? -1 : 1)
      p.set([X, y, Z], i * 3)
      const w = r() < 0.12 ? 0.75 : 0.25 // some stars stand out in white-blue
      t.set([lerp(C[0] / mx, w > 0.5 ? 0.75 : 1, w), lerp(C[1] / mx, 0.88, w), lerp(C[2] / mx, 1, w), r() ** 7 * 0.95 + 0.05], i * 4)
    }
    const [len, flat] = m.bulge
    for (let i = N; i < n; i++) {
      const halo = i >= N + nb
      const R = halo ? 0.08 + 0.75 * r() ** 1.8 : -len * Math.log(r() * r() + 1e-6) * 0.75
      const y = r() * 2 - 1, a = r() * 6.2832, k = Math.sqrt(1 - y * y)
      p.set([R * k * Math.cos(a), R * y * (halo ? 1 : flat), R * k * Math.sin(a)], i * 3)
      t.set([bc[0], bc[1] * 0.97, bc[2] * 0.95, halo ? 0.35 + 0.3 * r() : 0.05 + 0.4 * r() ** 4], i * 4)
    }
    const mat = this.add(S.GALSTAR_VS, S.STAR_FS, { uDpr: { value: this.dpr }, uPxRad: { value: 900 }, uAlpha: { value: 0 }, uEye: { value: new THREE.Vector3() } })
    const obj = this.points({ position: [p, 3], tint: [t, 4] }, mat)
    obj.matrixAutoUpdate = false
    return { scene: this.frontScene, obj, mat }
  }

  freeModel(o) {
    if (!o.det) return
    for (const p of o.det.parts) { p.scene.remove(p.obj); p.mat.dispose(); if (p.obj.geometry !== this.boxGeo) p.obj.geometry.dispose() }
    o.det.tex?.dispose()
    o.det = null; o.detA = 0
  }

  setModels(on) {
    this.useModels = on
    const o = this.selectedId && this.find(this.selectedId)
    if (o?.solar) { if (o.photoSpan > 2 && !this.freeFlight) this.flyTo({ ...this.viewOf(o), yaw: this.cam.yaw, pitch: this.cam.pitch }, { min: 0.8, max: 2 }); return }
    if (o) { this.loadModel(o); if (!this.freeFlight && !this.flight && o.true > this.h * 0.15) this.flyTo({ ...this.viewOf(o), yaw: this.cam.yaw, pitch: this.cam.pitch }, { min: 0.8, max: 2 }) }
  }

  placeModels(pxRad) {
    this.gasOn = this.discOn = false
    const t = performance.now(), ease = this.instant ? 1 : 1 - Math.exp(-Math.min(0.12, (t - (this.placedAt ?? t)) / 1000) * 4.5)
    this.placedAt = t
    const near = this.useModels ? this.objects.filter(o => o.model && o.true > 30 && (o.front || o.cd < o.mr * 3)) : []
    near.sort((a, b) => (b.id === this.selectedId) - (a.id === this.selectedId) || b.true - a.true)
    const m = Math.min(this.w, this.h), twins = new Set(), keep = new Set()
    for (const o of near) {
      if (twins.has(o.model.id) || keep.size >= 3) continue
      twins.add(o.model.id); keep.add(o)
    }
    for (const o of this.objects) {
      if (!o.model) continue
      const on = keep.has(o)
      if (!on && o.det && (o.true < 14 || !this.useModels || twins.has(o.model.id))) this.freeModel(o)
      if (on && (o.id === this.selectedId ? !this.flight || o.true > 30 : o.true > m * 0.1)) this.loadModel(o)
      // the photo leads the way in; the model takes over as you arrive
      const big = o.mr / Math.max(o.cd, 1e-12) * pxRad / m
      const want = on && o.det ? smooth(0.15, 0.30, big) : 0
      o.detA = Math.abs(want - o.detA) < 0.01 ? want : o.detA + (want - o.detA) * ease
      if (!o.det) continue
      const a = o.detA, shown = a > 0.004
      for (const p of o.det.parts) p.obj.visible = shown
      if (!shown) continue
      const { w, n, z, m: basis } = this.skyBasis(o), am = o.det.am
      const off = new THREE.Vector3(o.pos[0] - this.P[0], o.pos[1] - this.P[1], o.pos[2] - this.P[2])
      if (o.det.kind === 'disc') {
        const { half, at } = o.det, k = o.model.r * am, u = o.det.parts[0].mat.uniforms
        off.addScaledVector(w, at[0] * am).addScaledVector(n, at[1] * am)
        const B = new THREE.Matrix4().multiplyMatrices(basis, o.det.basis)
        o.det.parts[0].obj.matrix.copy(B).scale(new THREE.Vector3(half.x * k, half.y * k, half.z * k)).setPosition(off)
        const e = B.elements, dot = c => -(off.x * e[c] + off.y * e[c + 1] + off.z * e[c + 2]) / k
        u.uEye.value.set(dot(0), dot(4), dot(8)); u.uAlpha.value = a; u.uFrame.value = this.frame % 64; u.uPix.value = 2 * HALF_TAN / this.volRT.height
        o.det.parts[0].obj.renderOrder = -o.cd
        const st = o.det.parts[1]
        if (st) { const q = st.mat.uniforms; st.obj.matrix.copy(B).scale(new THREE.Vector3(k, k, k)).setPosition(off); q.uEye.value.copy(u.uEye.value); q.uPxRad.value = pxRad; q.uAlpha.value = a * 0.8 }
        this.discOn = true
        continue
      }
      for (const p of o.det.parts) {
        p.obj.matrix.copy(basis).scale(new THREE.Vector3(am, am, am)).setPosition(off)
        const u = p.mat.uniforms
        u.uAlpha.value = a
        if (u.uPx) u.uPx.value = clamp(big * m, 20, 2200)
        if (u.uPxRad) { u.uPxRad.value = this.gasRT.height / 2 / HALF_TAN; u.uScale.value = am; u.uMax.value = this.gasRT.height * 0.16
          // from the side the points spread out: widen them so the gas stays smooth
          const c = -off.dot(z) / Math.max(o.cd, 1e-12)
          u.uSoft.value = 1 + 0.75 * smooth(0.03, 0.35, 1 - Math.abs(c)) + 0.7 * smooth(0.5, 1.6, big); this.gasOn = true }
      }
    }
  }

  freeVolume(o) {
    if (!o.vol) return
    this.volScene.remove(o.vol.mesh); this.frontScene.remove(o.vol.pts)
    o.vol.m.dispose(); o.vol.sm.dispose(); o.vol.pts.geometry.dispose()
    if (o.vol.own) o.vol.tex.dispose()
    o.vol = null
  }
  freeObject(o) {
    this.freeVolume(o); this.freeModel(o)
    this.scene.remove(o.sprite)
    o.sprite.material.dispose()
    o.tex?.dispose()
    o.el.remove()
  }

  label(cls, text) {
    const el = document.createElement('div')
    el.className = `sm-label ${cls}`
    el.textContent = text
    this.labelLayer.appendChild(el)
    return el
  }

  // ── Orientation ──
  // Out in the galaxy "up" is the galactic pole. Near home it turns to the pole of the
  // planets' orbits, so the Solar System lies flat. L is the distance from the Sun.
  tiltAt(L) {
    const q = this._q || (this._q = new THREE.Quaternion()), k = 1 - smooth(-5.4, -3.2, Math.log10(Math.max(L, 1e-12)))
    if (!this.ecl) this.ecl = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), POLE)
    return q.identity().slerp(this.ecl, k)
  }
  setTilt() { this.tilt.copy(this.tiltAt(this.freeFlight ? Math.hypot(...this.P) : Math.max(Math.hypot(...this.cam.F), this.cam.d))) }
  turn(v) { const t = (this._t || (this._t = new THREE.Vector3())).set(...v).applyQuaternion(this.tilt); return [t.x, t.y, t.z] }
  axes() {
    const { yaw, pitch } = this.cam
    return {
      back: this.turn(backVec(yaw, pitch)), right: this.turn([Math.cos(yaw), 0, -Math.sin(yaw)]),
      up: this.turn([-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), -Math.cos(yaw) * Math.sin(pitch)]),
    }
  }
  find(id) { return this.byId.get(id) || this.solar.byId.get(id) || null }

  // ── Views and flights ──
  viewOf(o, turn = 0) {
    if (o.solar) { const v = this.solar.viewOf(o); v.yaw += turn; return v }
    const l = o.full || o.layers
    const fit = Math.min(1, this.camera.aspect) * HALF_TAN
    const reach = this.useModels && o.model ? o.mr : o.R * (l ? clamp(0.8 / l.extent, 0.9, 1.5) : 1.2)
    return { F: [...o.pos], yaw: o.yaw + turn, pitch: clamp(o.pitch, -PITCH_MAX, PITCH_MAX), d: Math.max(reach / fit * 1.12, D_MIN * 10) }
  }
  overview() {
    return { F: [R0 - (this.camera.aspect < 0.8 ? 15 : 6), 0, 0], yaw: Math.PI * 1.2, pitch: 0.82, d: 88 / Math.min(1, this.camera.aspect) ** 0.8 }
  }
  // A view that takes in every galaxy you've photographed, from the side that spreads them out best
  galaxiesView() {
    const far = this.objects.filter(o => o.beyond)
    if (!far.length) return { F: [...at(187.7, 12.4, 20000)], yaw: 0.6, pitch: 0.35, d: 90000 }
    const pts = [CENTRE, ...far.map(o => o.pos)], lo = [0, 1, 2].map(k => Math.min(...pts.map(p => p[k]))), hi = [0, 1, 2].map(k => Math.max(...pts.map(p => p[k])))
    const F = lo.map((v, k) => (v + hi[k]) / 2), as = this.camera.aspect
    let best = null
    for (let i = 0; i < 36; i++) for (const pitch of [0.2, 0.45, -0.25]) {
      const yaw = i * Math.PI / 18, b = backVec(yaw, pitch)
      const x = pts.map(p => (p[0] - F[0]) * Math.cos(yaw) - (p[2] - F[2]) * Math.sin(yaw))
      const y = pts.map(p => -(p[0] - F[0]) * Math.sin(yaw) * Math.sin(pitch) + (p[1] - F[1]) * Math.cos(pitch) - (p[2] - F[2]) * Math.cos(yaw) * Math.sin(pitch))
      const z = pts.map(p => (p[0] - F[0]) * b[0] + (p[1] - F[1]) * b[1] + (p[2] - F[2]) * b[2])
      const d = Math.max(...pts.map((_, k) => z[k] + Math.max(Math.abs(x[k]) / as, Math.abs(y[k])) / HALF_TAN * 1.22))
      let s = 0
      for (let a = 0; a < pts.length; a++) { let m = Infinity; for (let c = 0; c < pts.length; c++) if (a !== c) m = Math.min(m, Math.hypot(x[a] - x[c], y[a] - y[c]) / d); s += Math.min(m, 0.12) }
      if (!best || s > best.s) best = { s, F, yaw, pitch, d }
    }
    return best
  }
  homeView() {
    return { F: [...SUN], yaw: -Math.PI / 2 - 0.25, pitch: 0.42, d: 9 }
  }

  flyTo(view, { min = 1.6, max = 9, done } = {}) {
    this.toOrbit()
    const c = this.cam
    const u1 = dist3(c.F, view.F)
    const path = zoomPath(u1, c.d, view.d)
    this.flight = {
      from: { ...c, F: [...c.F] }, to: view, path, fromBody: this.anchor, done, t: 0,
      dyaw: angDiff(c.yaw, view.yaw), dur: this.reduced ? 0.6 : clamp(1.1 + path.S * 0.62, min, max),
    }
    this.anchor = view.body || null
    this.cb.onFlying?.(true)
  }
  cancelFlight() {
    if (!this.flight) return
    this.flight = null
    this.cb.onFlying?.(false)
  }

  select(id, { fly = true } = {}) {
    const o = id ? this.find(id) : null
    this.selectedId = o ? o.id : null
    this.cb.onSelect?.(this.selectedId)
    if (!o) return
    if (!o.solar) this.loadFull(o)
    if (fly) { this.idle = 0; this.flyTo(this.viewOf(o, 0)) }
  }
  goOverview() { this.goRegion('milkyway') }
  goRegion(k) { this.stopTour(); this.selectedId = null; this.cb.onSelect?.(null); this.flyTo(this.regionView(k)) }
  regionView(k) { return k === 'solar' ? this.solar.overview() : k === 'galaxies' ? this.galaxiesView() : this.overview() }
  region() {
    if (Math.hypot(...this.P) < 3e-4) return 'solar'
    return dist3(this.P, CENTRE) > 700 ? 'galaxies' : 'milkyway'
  }

  nearestTo(o, n = 3) {
    return this.objects.filter(b => b !== o && b.beyond === o.beyond)
      .map(b => ({ id: b.id, name: b.name, color: b.t.group.color, ly: dist3(o.pos, b.pos) * 1000 }))
      .sort((a, b) => a.ly - b.ly).slice(0, n)
  }

  // Shortest-hop route starting at the Sun, Milky Way first, then beyond
  route(region = this.region()) {
    const go = (list, from) => {
      const left = [...list], out = []
      let at = from
      while (left.length) {
        let k = 0
        for (let i = 1; i < left.length; i++) if (dist3(left[i].pos, at) < dist3(left[k].pos, at)) k = i
        const [o] = left.splice(k, 1)
        out.push(o); at = o.pos
      }
      return out
    }
    let steps
    if (region === 'solar') {
      const mine = this.solar.list.filter(o => o.photoKey && !SOLAR_TOUR.includes(o.id)).map(o => o.id)
      steps = [{ kind: 'solar' }, ...SOLAR_TOUR.flatMap(id => [id, ...mine.filter(m => this.solar.byId.get(m).parent?.id === id)]).map(id => ({ kind: 'body', id }))]
    } else if (region === 'galaxies') {
      const far = go(this.objects.filter(o => o.beyond), SUN)
      steps = [{ kind: 'galaxies', count: far.length }, ...far.map(o => ({ kind: 'object', id: o.id }))]
    } else steps = [{ kind: 'overview' }, { kind: 'home' }, ...go(this.objects.filter(o => !o.beyond), SUN).map(o => ({ kind: 'object', id: o.id }))]
    steps.push({ kind: 'end', region })
    steps.forEach((s, i) => {
      const p = steps[i - 1]
      if (s.kind === 'object' && p?.kind === 'object') s.hop = dist3(this.byId.get(s.id).pos, this.byId.get(p.id).pos) * 1000
    })
    return steps
  }
  startTour(fromId, region) {
    const o = fromId && this.find(fromId)
    const where = region || (o ? (o.solar ? 'solar' : o.beyond ? 'galaxies' : 'milkyway') : this.region())
    const steps = this.route(where)
    const at = fromId ? Math.max(0, steps.findIndex(s => s.id === fromId)) : 0
    this.tour = { steps, i: at, playing: true, dwell: 0, region: where }
    this.tourGo(at)
  }
  tourGo(i) {
    const T = this.tour
    if (!T) return
    T.i = clamp(i, 0, T.steps.length - 1)
    T.dwell = 0; T.arrived = false
    const s = T.steps[T.i]
    const done = () => { if (this.tour === T) { T.arrived = true; T.dwell = 0 } }
    if (s.kind === 'body') {
      this.selectedId = s.id
      this.flyTo(this.viewOf(this.solar.byId.get(s.id)), { min: 3.5, max: 9, done })
    } else if (s.kind === 'object') {
      const o = this.byId.get(s.id)
      this.selectedId = o.id
      this.loadFull(o)
      const nx = T.steps[T.i + 1]
      if (nx?.kind === 'object') this.loadFull(this.byId.get(nx.id))
      this.flyTo(this.viewOf(o, 0), { min: 3, max: 9, done })
    } else {
      this.selectedId = null
      const v = s.kind === 'home' ? this.homeView() : this.regionView(T.region)
      this.flyTo(v, { min: 2.5, max: 9, done })
    }
    this.cb.onSelect?.(this.selectedId)
    this.emitTour()
  }
  emitTour() {
    const T = this.tour
    this.cb.onTour?.(T ? { index: T.i, total: T.steps.length, step: T.steps[T.i], playing: T.playing, region: T.region } : null)
  }
  tourToggle() { if (this.tour) { this.tour.playing = !this.tour.playing; this.emitTour() } }
  stopTour() { if (this.tour) { this.tour = null; this.emitTour() } }

  // ── Free flight ──
  setFreeFlight(on) {
    if (on === this.freeFlight) return
    if (on) { this.stopTour(); this.cancelFlight(); this.freeFlight = true; this.vel = [0, 0, 0] } else this.toOrbit()
  }
  toOrbit() {
    if (!this.freeFlight) return
    this.freeFlight = false
    this.keys.clear()
    this.stick = { x: 0, y: 0, lift: 0 }
    // orbit around whatever is ahead
    const b = this.axes().back
    let best = null, bd = 0
    for (const o of [...this.objects, ...(this.solar.active ? this.solar.list : [])]) {
      const v = o.pos.map((p, i) => p - this.P[i]), L = Math.hypot(...v)
      const cos = -(v[0] * b[0] + v[1] * b[1] + v[2] * b[2]) / (L || 1)
      if (cos > 0.96 && (!best || L < bd)) { best = o; bd = L }
    }
    const d = clamp(bd || this.nearestDistance() * 1.2, D_MIN, D_MAX)
    this.cam.F = this.P.map((p, i) => p - b[i] * d)
    this.cam.d = d
    this.anchor = best?.solar ? best.id : null
    this.cb.onFree?.(false)
  }
  nearestDistance() {
    let m = Math.max(dist3(this.P, CENTRE) - 5, 2)
    m = Math.min(m, Math.max(this.solar.nearest(this.P).gap, 2 * KM))
    for (const o of this.objects) m = Math.min(m, Math.max(dist3(this.P, o.pos), o.R * 0.7))
    return m
  }
  setStick(x, y) { this.stick.x = x; this.stick.y = y; if (x || y) this.idle = 0 }
  setThrottle(v) { this.throttle = v }

  fly(dt) {
    const k = this.keys
    let x = this.stick.x, z = -this.stick.y, y = this.stick.lift
    if (k.has('w') || k.has('arrowup')) z -= 1
    if (k.has('s') || k.has('arrowdown')) z += 1
    if (k.has('a')) x -= 1
    if (k.has('d')) x += 1
    if (k.has('e') || k.has(' ')) y += 1
    if (k.has('q')) y -= 1
    const turn = (k.has('arrowleft') ? 1 : 0) - (k.has('arrowright') ? 1 : 0)
    const c = this.cam
    const P = this.P
    c.yaw += turn * dt * 0.9
    const boost = k.has('shift') ? 3 : 1
    const speed = 0.75 * this.nearestDistance() * this.throttle * boost
    const { back: b, right, up } = this.axes()
    const f = 1 - Math.exp(-dt * 3.5)
    for (let i = 0; i < 3; i++) {
      const want = (right[i] * x + up[i] * y + b[i] * z) * speed
      this.vel[i] += (want - this.vel[i]) * f
      P[i] = clamp(P[i] + this.vel[i] * dt, -D_MAX, D_MAX)
    }
    this.keepOut()
    c.F = P.map((p, i) => p - b[i] * c.d)
    this.speedNow = Math.hypot(...this.vel)
  }

  // never end up inside a planet
  keepOut() {
    if (!this.solar.active) return
    const { o, gap } = this.solar.nearest(this.P), min = o.R * 0.04
    if (gap >= min) return
    const v = this.P.map((p, i) => p - o.pos[i]), L = Math.hypot(...v) || 1
    for (let i = 0; i < 3; i++) this.P[i] = o.pos[i] + v[i] / L * (o.R + min)
  }

  // ── Input ──
  bind() {
    const el = this.renderer.domElement
    const ptr = new Map()
    let moved = 0, downAt = 0, pinch = 0, mid = null
    const on = (t, e, f, o) => { t.addEventListener(e, f, o); this.off.push(() => t.removeEventListener(e, f, o)) }
    this.off = []
    const touchView = () => { this.idle = 0; this.userAt = performance.now(); if (this.flight) this.cancelFlight(); if (this.tour?.playing) { this.tour.playing = false; this.emitTour() } }
    on(el, 'pointerdown', e => {
      el.setPointerCapture?.(e.pointerId)
      ptr.set(e.pointerId, [e.clientX, e.clientY])
      if (ptr.size === 1) { moved = 0; downAt = performance.now() } else moved = 99
      if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }
    })
    on(el, 'pointermove', e => {
      const p = ptr.get(e.pointerId)
      if (!p) return
      const dx = e.clientX - p[0], dy = e.clientY - p[1]
      ptr.set(e.pointerId, [e.clientX, e.clientY])
      if (ptr.size === 1) {
        moved += Math.hypot(dx, dy)
        if (moved < 6) return
        touchView()
        if (e.buttons & 2 || e.shiftKey && !this.freeFlight) this.pan(dx, dy)
        else this.rotate(dx, dy)
      } else if (ptr.size === 2) {
        touchView()
        const [a, b] = [...ptr.values()]
        const q = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        if (pinch) this.zoom(pinch / Math.max(q, 1), m)
        if (mid && !this.freeFlight) this.pan(m[0] - mid[0], m[1] - mid[1])
        pinch = q; mid = m
      }
    })
    const up = e => {
      if (!ptr.delete(e.pointerId)) return
      pinch = 0; mid = null
      if (e.type === 'pointerup' && moved < 6 && performance.now() - downAt < 500) this.pick(e)
    }
    on(el, 'pointerup', up); on(el, 'pointercancel', up)
    on(el, 'contextmenu', e => e.preventDefault())
    on(el, 'wheel', e => { e.preventDefault(); touchView(); this.zoom(Math.exp(clamp(e.deltaY * (e.deltaMode ? 16 : 1), -240, 240) * 0.0016), [e.clientX, e.clientY]) }, { passive: false })
    const MOVE = ['w', 'a', 's', 'd', 'q', 'e', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift']
    on(window, 'keydown', e => {
      if (!this.freeFlight || /^(input|textarea|select)$/i.test(e.target?.tagName || '') && e.target.type !== 'range') return
      const k = e.key.toLowerCase()
      if (MOVE.includes(k) && !e.metaKey && !e.ctrlKey) { this.keys.add(k); this.idle = 0; if (k !== 'shift') e.preventDefault() }
    })
    on(window, 'keyup', e => this.keys.delete(e.key.toLowerCase()))
    on(window, 'blur', () => this.keys.clear())
  }

  rotate(dx, dy) {
    const c = this.cam
    const k = (this.freeFlight ? 2 * HALF_TAN : 4.2) / this.h
    // dragging pulls the scene with the finger
    c.yaw -= dx * k * (this.freeFlight ? -1 : 1)
    c.pitch = clamp(c.pitch + dy * k * (this.freeFlight ? -1 : 1), -PITCH_MAX, PITCH_MAX)
  }
  pan(dx, dy) {
    const c = this.cam, s = 2 * HALF_TAN * c.d / this.h
    const { right, up } = this.axes()
    for (let i = 0; i < 3; i++) c.F[i] += (-right[i] * dx + up[i] * dy) * s
  }
  zoom(f, at) {
    const c = this.cam
    if (this.freeFlight) { // step forward or back
      const b = this.axes().back, s = (f - 1) * this.nearestDistance() * 1.5
      for (let i = 0; i < 3; i++) this.P[i] += b[i] * s
      return
    }
    const w = this.anchor && this.solar.active ? this.solar.byId.get(this.anchor) : null
    const d = clamp(c.d * f, w ? Math.min(c.d, w.R * 1.12) : D_MIN, D_MAX), k = 1 - d / c.d
    // away from any selected object, zoom towards the pointer
    if (at && !this.selectedId) {
      const box = this.renderer.domElement.getBoundingClientRect()
      const x = at[0] - box.left - this.w / 2, y = at[1] - box.top - this.h / 2 + this.lift
      this.pan(-x * k, -y * k)
    }
    c.d = d
  }

  pick(e) {
    const b = this.renderer.domElement.getBoundingClientRect()
    const x = e.clientX - b.left, y = e.clientY - b.top
    let best = null, bs = Infinity
    for (const o of [...this.objects, ...(this.solar.active ? this.solar.list : [])]) {
      if (!o.vis || (o.solar ? o.gone || (o.dot < 0.3 && o.true < 3 && !(o.photoA > 0.5 && o.shown > 5)) : this.deep < 0.3)) continue
      const reach = Math.max(o.shown || 0, 16) + 8
      const q = Math.hypot(o.sx - x, o.sy - y)
      if (q < reach) { const s = q / reach + (o.shown > 200 ? 1 : 0); if (s < bs) { bs = s; best = o } }
    }
    if (best) {
      if (this.tour) this.stopTour()
      const again = best.id === this.selectedId
      this.select(best.id, { fly: !(again && (best.shown || 0) > 60) })
    }
  }

  setShowLabels(v) { this.showLabels = v }
  setShowLinks(v) { this.showLinks = v }
  setGlow(v) { this.glow = v }

  // ── Frame ──
  resize() {
    const w = Math.max(2, this.container.clientWidth), h = Math.max(2, this.container.clientHeight)
    this.w = w; this.h = h
    this.renderer.setPixelRatio(this.dpr)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.clearViewOffset()
    this.lift = 0; this.shift.set(0, 0)
    this.camera.updateProjectionMatrix()
    this.tan.set(HALF_TAN * w / h, HALF_TAN)
    this.sizeTargets()
  }
  sizeTargets() {
    const q = this.quality
    const cap = Math.sqrt(Math.min(1, 1.1e6 / (this.w * this.h))) // very large windows
    const gs = 0.62 * q * cap, vs = Math.min(this.dpr, 1.25) * q * cap
    this.galRT.setSize(Math.max(8, Math.round(this.w * gs)), Math.max(8, Math.round(this.h * gs)))
    this.volRT.setSize(Math.max(8, Math.round(this.w * vs)), Math.max(8, Math.round(this.h * vs)))
    this.gasRT.setSize(this.volRT.width, this.volRT.height)
    this.compMat.uniforms.uTexel.value.set(1 / this.galRT.width, 1 / this.galRT.height)
    this.blitMat.uniforms.uTexel.value.set(1 / this.volRT.width, 1 / this.volRT.height)
  }
  adapt(ms) {
    // keep it fluid: trade ray-march resolution for frame rate
    if (this.fixedQuality || ms > 400) return
    this.avg = this.avg ? this.avg * 0.94 + ms * 0.06 : ms
    this.since = (this.since || 0) + 1
    if (this.since < 45) return
    const q = this.quality
    const want = this.avg > 27 ? q * 0.82 : this.avg < 17.5 && q < 1 && !this.lowered ? q * 1.1 : q
    const n = clamp(want, 0.42, 1)
    if (Math.abs(n - q) > 0.01) {
      if (n < q) this.lowered = true
      this.quality = n; this.sizeTargets(); this.since = 0; this.avg = 0
    }
  }

  loop(now) {
    if (this.dead) return
    this.raf = requestAnimationFrame(this.loop)
    if (document.hidden) { this.last = now; return }
    const ms = now - this.last
    this.last = now
    this.adapt(ms)
    this.step(Math.min(ms / 1000, 0.1))
    this.render()
  }

  step(dt) {
    const c = this.cam
    this.frame++
    this.idle += dt; this.dt = dt
    this.follow(dt)
    const f = this.flight
    if (f) {
      f.t = Math.min(1, f.t + dt / f.dur)
      const e = ease(f.t), s = f.path.at(e)
      const A = f.from.F, B = f.to.F
      if (f.to.body) { const q = this.solar.byId.get(f.to.body).pos; B[0] = q[0]; B[1] = q[1]; B[2] = q[2] }
      for (let i = 0; i < 3; i++) c.F[i] = f.t >= 1 ? B[i] : s.u < 0.5 ? A[i] + (B[i] - A[i]) * s.u : B[i] - (B[i] - A[i]) * s.v
      c.d = f.t >= 1 ? f.to.d : s.w
      const a = ease(clamp(f.t * 1.1, 0, 1))
      c.yaw = f.from.yaw + f.dyaw * a
      c.pitch = lerp(f.from.pitch, f.to.pitch, a)
      if (f.t >= 1) { this.cancelFlight(); this.idle = 0; this.swayT = 0; f.done?.() }
    } else if (this.freeFlight) this.fly(dt)
    else if (this.sway && (this.tour ? this.tour.playing : performance.now() - (this.userAt || 0) > 6000)) {
      // drift around what we're looking at so its depth shows
      const T = this.tour
      if (T || this.selectedId) {
        this.swayT = (this.swayT || 0) + dt
        const w = Math.max(0, this.swayT - 1.6)
        c.yaw += Math.cos(w * 0.36) * 0.36 * 0.85 * dt * smooth(0, 1.5, w)
        c.pitch = clamp(c.pitch + Math.sin(w * 0.36) * 0.05 * dt, -PITCH_MAX, PITCH_MAX)
      } else if (c.d > 20 || (this.solar.active && c.d > AU)) c.yaw += dt * 0.012
    }
    const T = this.tour
    if (T?.playing && T.arrived && !f) {
      T.dwell += dt
      const s = T.steps[T.i]
      if (T.dwell > (s.id ? 10 : 6)) {
        if (T.i < T.steps.length - 1) this.tourGo(T.i + 1); else this.stopTour()
      }
    }
    if (!this.freeFlight) {
      this.setTilt()
      const b = this.axes().back
      for (let i = 0; i < 3; i++) this.P[i] = c.F[i] + b[i] * c.d
      this.keepOut()
    }
  }

  // planets move: travel with the one we are looking at
  follow(dt) {
    const S = this.solar, f = this.flight
    if (this.freeFlight && S.active) { const { o, gap } = S.nearest(this.P); this.anchor = gap < o.R * 60 ? o.id : null }
    const near = this.anchor && S.byId.get(this.anchor), was = near ? near.pos : null
    const start = f?.fromBody && S.byId.get(f.fromBody), at0 = start ? start.pos : null
    if (S.active || near || start) S.step(dt)
    const shift = (F, a, b) => { for (let i = 0; i < 3; i++) F[i] += b[i] - a[i] }
    if (f) { if (start) shift(f.from.F, at0, start.pos) } else if (near) shift(this.freeFlight ? this.P : this.cam.F, was, near.pos)
  }

  render() {
    const { P, cam, camera, renderer: R } = this
    const pxRad = this.h / 2 / HALF_TAN // css px per radian
    this.setTilt()
    camera.quaternion.setFromEuler(new THREE.Euler(-cam.pitch, cam.yaw, 0, 'YXZ')).premultiply(this.tilt)
    camera.updateMatrixWorld(true)
    this.rot.setFromMatrix4(camera.matrixWorld)
    // with an info card open on a tall screen, frame things in the space above it
    const lift = this.selectedId && !this.freeFlight && this.h > this.w ? Math.round(clamp((this.covered?.() ?? 0) / 2 - 45, this.h * 0.1, this.h * 0.28)) : 0
    if (Math.abs(lift - this.lift) > 0.5) {
      this.lift += (lift - this.lift) * 0.08
      if (Math.abs(lift - this.lift) < 1) this.lift = lift
      camera.setViewOffset(this.w, this.h, 0, this.lift, this.w, this.h)
      this.shift.set(0, -this.lift / (this.h / 2) * HALF_TAN)
    }
    const rel = p => [p[0] - P[0], p[1] - P[1], p[2] - P[2]]
    const toSun = dist3(P, SUN)
    this.deep = smooth(-5.3, -3.3, Math.log10(Math.max(toSun, 1e-12))) // your deep-sky markers bow out among the planets
    const near = this.gaiaReady ? 1 - smooth(0.12, 1.1, toSun) : 0
    const G = [P[0] - R0, P[1], P[2]], rC = Math.hypot(...G) // from the galactic centre
    const inDisc = Math.exp(-Math.abs(P[1]) / 1.0) * smooth(62, 38, rC)

    // galaxy
    const galPx = 60 / Math.max(rC, 1) * pxRad
    const doGal = this.galReady && near < 0.999 && galPx > 0.7
    if (doGal) {
      const u = this.galMat.uniforms
      u.uCam.value.set(...G); u.uPix.value = 2 * HALF_TAN / this.galRT.height; u.uFrame.value = this.frame % 64
      R.setRenderTarget(this.galRT)
      R.render(this.galScene, camera)
    }
    const cu = this.compMat.uniforms
    // from inside, light piles up along the disc: expose for it
    const grazing = 1 - smooth(0.08, 0.6, Math.abs(P[1]) / Math.max(rC, 12))
    // hold the background back while an object fills the view
    const big = this.objects.reduce((m, o) => (o.vis ? Math.max(m, o.true || 0) : m), (this.solar.big || 0) * 0.55)
    const want = 1 - 0.84 * smooth(0.06, 0.24, big / this.h)
    this.dim = this.dim === undefined ? want : this.dim + (want - this.dim) * 0.08
    cu.uGlow.value = this.glow * lerp(1.5, 0.42, grazing) * this.dim
    cu.uNear.value = near; cu.uHas.value = doGal ? 1 : 0
    R.setRenderTarget(null)
    R.render(this.compScene, camera)

    // points
    this.farMat.uniforms.uAlpha.value = (1 - near) * (1 - 0.6 * inDisc)
    if (this.field) {
      const u = this.fieldMat.uniforms, a = (1 - near) * (1 - 0.85 * inDisc) * smooth(30, 260, rC) * (0.3 + 0.7 * this.dim)
      this.field.visible = a > 0.01
      u.uCam.value.set(...P); u.uPxRad.value = pxRad; u.uAlpha.value = a
    }
    if (this.mapStars) {
      this.mapStars.position.set(-G[0], -G[1], -G[2])
      this.mapStars.visible = near < 0.999 && galPx > 3
      this.mapStarMat.uniforms.uPxRad.value = pxRad
      this.mapStarMat.uniforms.uGlow.value = this.glow * (1 - near) * lerp(1.5, 0.55, grazing) * this.dim
    }
    if (this.realStars) {
      this.realStars.position.set(...rel(SUN))
      this.realStars.visible = toSun < 40
      this.realStars.geometry.setDrawRange(0, this.realStars.geometry.attributes.absMag.count - (toSun < 2.5e-4 ? 1 : 0)) // the Sun itself is drawn in detail
      this.realMat.uniforms.uScale.value = clamp(this.h / 800, 0.75, 1.15)
    }
    for (const d of this.drift) {
      const a = inDisc * smooth(0.25, 1.4, toSun) * 0.8
      d.pts.visible = a > 0.01
      d.m.uniforms.uAlpha.value = a
      d.m.uniforms.uOffset.value.set(...P.map(v => { const q = v / d.box; return q - Math.floor(q) }))
    }

    this.placeModels(pxRad)
    this.placeObjects(pxRad)
    this.placeLines()
    R.render(this.scene, camera)

    if (this.gasOn) {
      R.setRenderTarget(this.gasRT)
      R.setClearColor(0, 0)
      R.clear()
      R.render(this.gasScene, camera)
      R.setRenderTarget(null)
      R.render(this.gasBlitScene, camera)
    }
    if (this.active.length || this.discOn || this.objects.some(o => o.detA > 0.004)) {
      R.setRenderTarget(this.volRT)
      R.setClearColor(0, 0)
      R.clear()
      R.render(this.volScene, camera)
      R.setRenderTarget(null)
      R.render(this.blitScene, camera)
      R.render(this.frontScene, camera)
    }
    this.solar.render(pxRad)
    this.placeLabels()
  }

  project(p) {
    const v = this._v || (this._v = new THREE.Vector3())
    v.set(p[0] - this.P[0], p[1] - this.P[1], p[2] - this.P[2])
    const D = v.length()
    v.applyMatrix4(this.camera.matrixWorldInverse)
    if (v.z >= 0) return { D, front: false, x: 0, y: 0 }
    return { D, front: true, x: (v.x / -v.z / this.tan.x + 1) * this.w / 2, y: (1 - v.y / -v.z / this.tan.y) * this.h / 2 - this.lift }
  }

  placeObjects(pxRad) {
    const cand = []
    for (const o of this.objects) {
      const s = this.project(o.pos)
      o.cd = s.D; o.sx = s.x; o.sy = s.y; o.front = s.front
      o.true = o.R / Math.max(s.D, 1e-9) * pxRad                  // true radius in px
      const inside = s.D < o.R * 3
      o.vis = s.front && s.x > -60 && s.x < this.w + 60 && s.y > -60 && s.y < this.h + 60
      if ((inside || (s.front && s.x > -o.true * 2 && s.x < this.w + o.true * 2 && s.y > -o.true * 2 && s.y < this.h + o.true * 2)) && o.true > 26) cand.push(o)
    }
    // full 3D for the few largest
    cand.sort((a, b) => (b.id === this.selectedId) - (a.id === this.selectedId) || b.true - a.true)
    const act = new Set()
    for (const o of this.objects) o.covered = false
    for (const o of cand) {
      // two entries for the same patch of sky (e.g. a nebula and its cluster): show one
      for (const q of act) if (dist3(o.pos, q.pos) < 0.55 * Math.max(o.R, q.R)) o.covered = true
      if (!o.covered && act.size < MAX_VOLUMES) act.add(o)
    }
    this.active = []
    const now = performance.now()
    for (const o of this.objects) {
      if (!act.has(o)) {
        if (o.vol && !cand.includes(o)) this.freeVolume(o)
        if (o.vol) { o.vol.mesh.visible = false; o.vol.pts.visible = false }
        if (o.full && o.id !== this.selectedId && o.true < 6) o.full = null // free memory once far away
        o.volA = 0
        continue
      }
      if (o.true > 40) this.loadFull(o)
      if (!o.vol) this.makeVolume(o)
      if (!o.vol) { o.volA = 0; continue }
      const v = o.vol
      const fade = smooth(26, 44, o.true) * (1 - o.detA)
      o.volA = Math.max(fade, o.detA)
      v.mesh.visible = v.pts.visible = fade > 0.001
      if (!v.mesh.visible) continue
      const off = new THREE.Vector3(o.pos[0] - this.P[0], o.pos[1] - this.P[1], o.pos[2] - this.P[2])
      v.mesh.matrix.copy(o.basis).scale(new THREE.Vector3(v.half.x * v.scale, v.half.y * v.scale, v.half.z * v.scale)).setPosition(off)
      v.pts.matrix.copy(o.basis).scale(new THREE.Vector3(v.scale, v.scale, v.scale)).setPosition(off)
      const u = v.m.uniforms
      u.uEye.value.set(-off.dot(o.ex) / v.scale, -off.dot(o.ey) / v.scale, -off.dot(o.ez) / v.scale)
      u.uAlpha.value = fade; u.uFrame.value = this.frame % 64
      v.sm.uniforms.uAlpha.value = fade
      v.sm.uniforms.uPx.value = clamp(o.true, 20, 520)
      v.mesh.renderOrder = -o.cd // farthest first
      v.born = now
      this.active.push(o)
    }
    // small photos: never below a readable size, but crowding shrinks them to a glow
    const placed = []
    const front = this.objects.find(o => (o.detA > 0.5 || this.active.includes(o)) && o.true > this.h * 0.14 && o.front) || null
    const order = [...this.objects].sort((a, b) => (b.id === this.selectedId) - (a.id === this.selectedId) || b.true - a.true || a.cd - b.cd)
    const base = clamp(Math.min(this.w, this.h) * 0.037, 17, 28)
    for (const o of order) {
      const u = o.sprite.material.uniforms
      const zoom = o.layers ? clamp(o.layers.extent * 1.5, 0.6, 1.15) : 1
      const natural = o.true * (o.layers ? zoom / o.layers.extent : 1)
      let want = Math.max(natural, o.id === this.selectedId ? base * 1.35 : base)
      if (natural < base) {
        for (const q of placed) {
          const gap = Math.hypot(q.sx - o.sx, q.sy - o.sy)
          if (gap < (q.want + want) * 0.62) want = Math.max(5, Math.min(want, gap / 0.62 - q.want))
        }
      }
      if (o.vis) placed.push({ sx: o.sx, sy: o.sy, want: Math.min(want, 60) })
      o.shown = o.shown ? o.shown + (want - o.shown) * 0.18 : want
      if (natural >= base) o.shown = Math.max(o.shown, natural)
      // don't scatter other markers across a close-up
      o.behind = front && o !== front && Math.hypot(o.sx - front.sx, o.sy - front.sy) < front.true * 1.25 + 20
      const a = (o.behind ? 0.45 : 1) * (1 - (o.volA || 0)) * (o.vis && !o.covered ? 1 : 0) * this.deep
      o.sprite.visible = a > 0.01
      if (!o.sprite.visible) continue
      u.uCenter.value.set(o.sx / this.w * 2 - 1, 1 - o.sy / this.h * 2)
      u.uHalf.value.set(o.shown / this.w * 2, o.shown / this.h * 2)
      u.uAlpha.value = a; u.uZoom.value = zoom
      u.uHot.value = o.id === this.selectedId && natural < base * 1.5 ? 1 : 0
    }
  }

  placeLines() {
    const sel = this.showLinks && this.selectedId ? this.byId.get(this.selectedId) : null
    this.linkInfo = []
    let n = 0
    if (sel) {
      const pos = this.lineGeo.attributes.position, tint = this.lineGeo.attributes.tint
      const seg = (a, b, c, ka, kb) => {
        pos.setXYZ(n, a[0] - this.P[0], a[1] - this.P[1], a[2] - this.P[2]); tint.setXYZW(n++, ...c, ka)
        pos.setXYZ(n, b[0] - this.P[0], b[1] - this.P[1], b[2] - this.P[2]); tint.setXYZW(n++, ...c, kb)
      }
      if (this.linksFor !== sel.id) { this.linksFor = sel.id; this.links = this.nearestTo(sel) }
      const far = clamp(1 - sel.true / (this.h * 0.12), 0, 1) // step aside for the close-up
      seg(SUN, sel.pos, [1, 0.88, 0.55], 0.55 * far, 0.25 * far)
      this.linkInfo.push({ a: SUN, b: sel.pos, ly: sel.t.distanceLy, k: far })
      for (const l of this.links) {
        const o = this.byId.get(l.id)
        seg(sel.pos, o.pos, [0.45, 0.68, 1], 0.45 * far, 0.45 * far)
        this.linkInfo.push({ a: sel.pos, b: o.pos, ly: l.ly, k: far })
      }
      pos.needsUpdate = tint.needsUpdate = true
    }
    this.lineGeo.setDrawRange(0, n)
    this.lines.visible = n > 0
  }

  placeLabels() {
    const boxes = []
    const put = (el, x, y, w, h, opts = {}) => {
      const b = [x - 3, y - 2, x + w + 3, y + h + 2]
      const hit = x < 2 || y < 2 || x + w > this.w - 2 || y + h > this.h - 2 || boxes.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])
      if (hit && !opts.force) { hide(el); return false }
      boxes.push(b)
      if (el._on !== 1) { el.style.display = 'block'; el._on = 1 }
      el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`
      const op = (opts.opacity ?? 1).toFixed(2)
      if (el._op !== op) { el.style.opacity = op; el._op = op }
      return true
    }
    const hide = el => { if (el._on !== 0) { el.style.display = 'none'; el._on = 0 } }
    const size = el => { if (!el._w) { el.style.display = 'block'; el._w = el.offsetWidth; el._h = el.offsetHeight; el._on = 1 } }
    if (this.solar.active) {
      const m = Math.min(this.w, this.h)
      const rank = o => (o.id === this.selectedId ? 9 : 0) + (o.photoKey ? 3 : 0) + (o.parent ? 0 : 2)
      for (const o of [...this.solar.list].sort((a, b) => rank(b) - rank(a) || a.cd - b.cd)) {
        const seen = o.parent ? Math.min(1, o.apart / 34) : 1
        if (!this.showLabels || !o.vis || o.gone || o.over || seen < 0.95 || o.true > m * 0.14 || (o.dot < 0.05 && o.true < 2 && !(o.photoA > 0.5))) { hide(o.el); continue }
        size(o.el); put(o.el, o.sx - o.el._w / 2, o.sy + Math.max(o.shown, 3) + 4, o.el._w, o.el._h, { opacity: o.parent ? 0.8 : 1 })
      }
    } else for (const o of this.solar.list) hide(o.el)
    const order = [...this.objects].sort((a, b) => (b.id === this.selectedId) - (a.id === this.selectedId) || b.shown - a.shown || a.cd - b.cd)
    for (const o of order) {
      const sel = o.id === this.selectedId
      const big = o.true > Math.min(this.w, this.h) * 0.2
      if ((!this.showLabels && !sel) || !o.vis || big || o.behind || o.covered || this.deep < 0.5) { hide(o.el); continue }
      const txt = o.cd * 1000 < 60 ? '' : `${shortLy(o.t.distanceLy)}`
      if (o._txt !== txt) { o.el.lastChild.textContent = txt; o._txt = txt; o.el._w = 0 }
      size(o.el)
      const rr = Math.max(o.shown * 0.85, Math.min(o.true, 160))
      put(o.el, o.sx - o.el._w / 2, o.sy + rr + 3, o.el._w, o.el._h, { opacity: sel ? 1 : 0.88 })
    }
    const s = this.project(SUN)
    if (this.showLabels && s.front && s.D > 0.0005 && s.D < 330) { size(this.sunLabel); put(this.sunLabel, s.x + 8, s.y - 9, this.sunLabel._w, this.sunLabel._h) } else hide(this.sunLabel)
    const rGC = dist3(this.P, CENTRE)
    for (const g of this.regionLabels) {
      const q = this.project(g.p)
      const op = 0.9 * (g.cosmic ? smooth(g.from, g.from * 2, q.D) * (g.from < 1000 ? 1 : smooth(4000, 9000, rGC)) : Math.min(smooth(9, 22, q.D), smooth(420, 200, q.D)))
      if (!this.showLabels || !q.front || op < 0.05 || this.solar.active) { hide(g.el); continue }
      size(g.el); put(g.el, q.x - g.el._w / 2, q.y - g.el._h / 2, g.el._w, g.el._h, { opacity: op })
    }
    this.linkLabels.forEach((el, i) => {
      const l = this.linkInfo?.[i]
      if (!l || l.k < 0.3) { hide(el); return }
      const m = this.project(l.a.map((v, k) => (v + l.b[k]) / 2)), a = this.project(l.a), b = this.project(l.b)
      if (!m.front || !a.front || !b.front || Math.hypot(a.x - b.x, a.y - b.y) < 70) { hide(el); return }
      const txt = shortLy(l.ly)
      if (el._t !== txt) { el.textContent = txt; el._t = txt; el._w = 0 }
      size(el); put(el, m.x - el._w / 2, m.y - el._h / 2, el._w, el._h, { opacity: l.k })
    })
  }

  // where am I? (for the on-screen readout)
  status() {
    const toSun = dist3(this.P, SUN) * 1000, own = this.solar.byId.get(this.selectedId), n = !this.solar.active ? null : own ? { o: own, gap: dist3(this.P, own.pos) - own.R } : this.solar.nearest(this.P)
    return { fromEarth: toSun, region: this.region(), near: n && n.gap < n.o.R * 400 ? { id: n.o.id, km: n.gap / KM } : null, date: this.solar.date, rate: this.solar.rate, speed: this.freeFlight ? (this.speedNow || 0) * 1000 : 0, free: this.freeFlight }
  }

  dispose() {
    this.dead = true
    cancelAnimationFrame(this.raf)
    this.off.forEach(f => f())
    this.ro.disconnect()
    this.loader.dispose()
    for (const w of this.workers) w.terminate()
    for (const o of this.objects) this.freeObject(o)
    for (const sc of [this.scene, this.galScene, this.compScene, this.blitScene, this.gasBlitScene]) {
      sc.traverse(m => { if (m.geometry) { m.geometry.dispose(); m.material.dispose() } })
    }
    this.solar.dispose()
    this.boxGeo.dispose(); this.noise.dispose()
    this.textures.forEach(t => t.dispose())
    this.galRT.dispose(); this.volRT.dispose(); this.gasRT.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
    this.labelLayer.remove()
  }
}

export function shortKm(km) {
  const au = km / 149597870.7, f = (x, d = 0) => x.toLocaleString('en-US', { maximumFractionDigits: d })
  if (au >= 0.1) return `${f(au, au < 10 ? 2 : 1)} AU`
  if (km >= 1e6) return `${f(km / 1e6, 1)} million km`
  return `${f(Number(km.toPrecision(3)))} km`
}
export function shortLy(ly) {
  if (ly < 0.1) return shortKm(ly * 9.4607e12)
  const f = (x, d = 0) => x.toLocaleString('en-US', { maximumFractionDigits: d })
  if (ly >= 1e9) return `${f(ly / 1e9, 1)} billion ly`
  if (ly >= 1e6) return `${f(ly / 1e6, ly >= 1e8 ? 0 : 1)} million ly`
  if (ly >= 100) return `${f(Number(ly.toPrecision(3)))} ly`
  if (ly >= 10) return `${f(ly)} ly`
  return `${f(ly, 1)} ly`
}
