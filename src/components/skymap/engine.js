import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { eqUnit, eqToGal, galToEq, eqToScene, galToScene } from './targets.js'
import { buildGalaxy, armLabels, R0 } from './galaxyModel.js'
import { formatDistanceShort, CONSTELLATIONS } from './format.js'

const SKY_R = 100
const SUN = new THREE.Vector3(-R0, 0, 0)
const GALAXY_VIEW_MAX_LY = 250000
export const logR = ly => Math.max(0, 10 * (Math.log10(ly) - 2))

const D2R = Math.PI / 180
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

function bvToRgb(bv) {
  bv = clamp(bv, -0.4, 2.0)
  const t = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)) / 100
  let r, g, b
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04 }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255 }
  const c = [r, g, b].map(v => clamp(v, 0, 255) / 255)
  const l = (c[0] + c[1] + c[2]) / 3
  return c.map(v => l + (v - l) * 0.75) // soften saturation a little
}
const hexRgb = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b] }

// ── Shaders ──
const STAR_VS = `
attribute float size; attribute vec3 color;
uniform float uScale;
varying vec3 vColor; varying float vA;
void main() {
  vColor = color;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = size * uScale;
  vA = clamp(s / 2.5, 0.2, 1.0);
  gl_PointSize = max(s, 1.3);
}`
const STAR_FS = `
varying vec3 vColor; varying float vA;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  if (d > 1.0) discard;
  float a = (exp(-d * d * 7.0) + 0.22 * exp(-d * d * 1.6)) * vA;
  gl_FragColor = vec4(vColor, a);
}`
const CLOUD_VS = `
attribute float size; attribute vec3 color;
uniform float uScale; uniform float uPixelRatio; uniform float uOpacity; uniform float uFadePx;
varying vec3 vColor; varying float vA;
void main() {
  vColor = color;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = size * uScale / max(-mv.z, 0.001);
  vA = clamp(s / 2.0, 0.06, 1.0) * pow(min(1.0, uFadePx / max(s, 0.001)), 1.6) * uOpacity;
  gl_PointSize = clamp(s, 1.0, 48.0) * uPixelRatio;
}`
const CLOUD_FS = `
varying vec3 vColor; varying float vA;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  if (d > 1.0) discard;
  gl_FragColor = vec4(vColor, exp(-d * d * 4.5) * vA);
}`
const MARKER_VS = `
attribute float size; attribute vec3 color; attribute float kind;
uniform float uPixelRatio;
varying vec3 vColor; varying float vKind;
void main() {
  vColor = color; vKind = kind;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = size * uPixelRatio;
}`
const MARKER_FS = `
varying vec3 vColor; varying float vKind;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  if (d > 1.0) discard;
  float glow = exp(-d * d * 5.0);
  float core = smoothstep(0.24, 0.14, d);
  float ring = smoothstep(0.08, 0.0, abs(d - 0.58));
  vec3 c = vColor; float a;
  if (vKind < 0.5) { a = max(glow * 0.55, core) + ring * 0.75; c = mix(vColor, vec3(1.0), core * 0.65); }
  else if (vKind < 1.5) { a = ring * 0.9 + glow * 0.2; }
  else { a = core * 0.55 + glow * 0.12; }
  gl_FragColor = vec4(c, a);
}`
const PULSE_FS = `
uniform float uTime; uniform vec3 uColor;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  if (d > 1.0) discard;
  float t = fract(uTime * 0.6);
  float ring = smoothstep(0.07, 0.0, abs(d - (0.35 + t * 0.6))) * (1.0 - t);
  float steady = smoothstep(0.05, 0.0, abs(d - 0.42)) * 0.9;
  gl_FragColor = vec4(uColor, max(ring, steady));
}`
const PULSE_VS = `
uniform float uPixelRatio; uniform float uSize;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize * uPixelRatio;
}`

function pointsGeometry(positions, colors, sizes, extra) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  g.setAttribute('size', new THREE.BufferAttribute(sizes, 1))
  if (extra) for (const [k, v] of Object.entries(extra)) g.setAttribute(k, new THREE.BufferAttribute(v, 1))
  return g
}
const additive = (vs, fs, uniforms) => new THREE.ShaderMaterial({
  vertexShader: vs, fragmentShader: fs, uniforms,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
})

export class SkyMapEngine {
  constructor(container, { stars, constellations, onSelect }) {
    this.container = container
    this.onSelect = onSelect
    this.mode = 'sky'
    this.targets = []
    this.catalogue = []
    this.showCatalogue = false
    this.showLabels = true
    this.showConstellations = true
    this.selectedId = null
    this.anim = null
    this.labels = []
    this.disposables = []

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(this.pixelRatio)
    renderer.setClearColor(0x03050c, 1)
    container.appendChild(renderer.domElement)
    renderer.domElement.className = 'sm-canvas'
    this.renderer = renderer

    this.labelLayer = document.createElement('div')
    this.labelLayer.className = 'sm-labels'
    container.appendChild(this.labelLayer)

    this.uniforms = {
      pixelRatio: { value: this.pixelRatio },
      starScale: { value: 1 },
      time: { value: 0 },
    }

    this.buildSky(stars, constellations)
    this.buildGalaxyScenes()

    // Selection pulse (shared material, one point per scene)
    this.pulseMat = new THREE.ShaderMaterial({
      vertexShader: PULSE_VS, fragmentShader: PULSE_FS,
      uniforms: { uTime: this.uniforms.time, uColor: { value: new THREE.Color('#ffffff') }, uPixelRatio: this.uniforms.pixelRatio, uSize: { value: 58 } },
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    })
    this.pulses = {}
    for (const [mode, scene] of Object.entries(this.scenes)) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3))
      const p = new THREE.Points(g, this.pulseMat)
      p.visible = false; p.renderOrder = 20; p.frustumCulled = false
      scene.add(p)
      this.pulses[mode] = p
    }

    // Cameras + controls
    this.skyCam = new THREE.PerspectiveCamera(60, 1, 0.1, 1000)
    this.sky = { lon: 83.8 * D2R, lat: 0, fov: 70 }
    this.orbitCam = new THREE.PerspectiveCamera(50, 1, 0.01, 20000)
    this.controls = new OrbitControls(this.orbitCam, renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.rotateSpeed = 0.6
    this.controls.zoomSpeed = 0.9
    // Zoom (scroll or pinch) towards the pointer; this also moves the rotation
    // pivot to the middle of the view, so you rotate around what you're looking at
    this.controls.zoomToCursor = true
    this.controls.panSpeed = 1.1
    this.controls.autoRotateSpeed = 0.35
    this.controls.addEventListener('start', () => { this.controls.autoRotate = false; this.anim = null })
    this.orbitState = {
      galaxy: { target: new THREE.Vector3(-4, 0, 0), position: new THREE.Vector3(-4, 78, 92), min: 0.4, max: 400 },
      universe: { target: new THREE.Vector3(0, 0, 0), position: new THREE.Vector3(0, 70, 120), min: 2, max: 600 },
    }

    this.bindSkyControls()
    this.bindPicking()

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()
    this.setMode('sky', true)

    this.clock = new THREE.Clock()
    const loop = () => { this.raf = requestAnimationFrame(loop); this.frame() }
    loop()
  }

  // ───────────────────────── Scenes ─────────────────────────
  buildSky(stars, constellations) {
    const scene = new THREE.Scene()
    const n = stars.stars.length / 4
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const [ra, dec, mag, bv] = stars.stars.slice(i * 4, i * 4 + 4)
      const v = eqToScene(eqUnit(ra, dec))
      pos.set(v.map(x => x * SKY_R), i * 3)
      col.set(bvToRgb(bv), i * 3)
      size[i] = 1.1 + Math.pow(Math.max(0, 6.3 - mag), 1.5) * 0.85
    }
    const starMat = additive(STAR_VS, STAR_FS, { uScale: this.uniforms.starScale })
    const starPts = new THREE.Points(pointsGeometry(pos, col, size), starMat)
    starPts.renderOrder = 2
    scene.add(starPts)

    // Milky Way band, generated in galactic coordinates
    let seed = 7
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(2 * Math.PI * rand())
    const N = 45000
    const mpos = new Float32Array(N * 3), mcol = new Float32Array(N * 3), msize = new Float32Array(N)
    for (let i = 0; i < N; i++) {
      let l, b
      for (;;) {
        l = rand() < 0.45 ? gauss() * 38 : rand() * 360 - 180
        const lr = Math.abs(((l + 540) % 360) - 180)
        const width = 3.2 + 7 * Math.exp(-lr * lr / 300) + 2 * (lr / 180)
        b = gauss() * width
        const inRift = l > -35 && l < 60 && b > -1.5 && b < 4
        if (inRift && rand() < 0.72) continue
        break
      }
      const lr = Math.abs(((l + 540) % 360) - 180)
      const g = [Math.cos(b * D2R) * Math.cos(l * D2R), Math.cos(b * D2R) * Math.sin(l * D2R), Math.sin(b * D2R)]
      const v = eqToScene(galToEq(g))
      mpos.set(v.map(x => x * SKY_R * 1.01), i * 3)
      const core = Math.exp(-lr * lr / 900)
      const bright = 0.05 + 0.06 * core
      const c = [0.75 + 0.25 * core, 0.78 + 0.1 * core, 0.95 - 0.35 * core]
      mcol.set(c.map(x => x * bright * 1.6), i * 3)
      msize[i] = 2 + rand() * 4.5
    }
    const band = new THREE.Points(pointsGeometry(mpos, mcol, msize), additive(STAR_VS, STAR_FS, { uScale: this.uniforms.starScale }))
    band.renderOrder = 1
    scene.add(band)
    // Diffuse glow: every 12th band point drawn large and very faint
    const gn = Math.floor(N / 12)
    const gp = new Float32Array(gn * 3), gc = new Float32Array(gn * 3), gs = new Float32Array(gn)
    for (let i = 0; i < gn; i++) {
      gp.set(mpos.subarray(i * 36, i * 36 + 3), i * 3)
      gc.set(Array.from(mcol.subarray(i * 36, i * 36 + 3), x => x * 0.22), i * 3)
      gs[i] = 22 + (i % 5) * 6
    }
    const haze = new THREE.Points(pointsGeometry(gp, gc, gs), additive(STAR_VS, STAR_FS, { uScale: this.uniforms.starScale }))
    haze.renderOrder = 0
    scene.add(haze)

    // Constellation lines
    const segs = []
    for (const c of constellations) for (const line of c.p) {
      for (let i = 0; i + 3 < line.length; i += 2) {
        segs.push(...eqToScene(eqUnit(line[i], line[i + 1])).map(x => x * SKY_R * 0.999))
        segs.push(...eqToScene(eqUnit(line[i + 2], line[i + 3])).map(x => x * SKY_R * 0.999))
      }
    }
    const lg = new THREE.BufferGeometry()
    lg.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3))
    this.conLines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x6d8fd0, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending }))
    scene.add(this.conLines)

    // Ecliptic
    const eps = 23.439 * D2R
    const ecl = []
    for (let i = 0; i <= 180; i++) {
      const l = i * 2 * D2R
      ecl.push(...eqToScene([Math.cos(l), Math.sin(l) * Math.cos(eps), Math.sin(l) * Math.sin(eps)]).map(x => x * SKY_R * 0.998))
    }
    const eg = new THREE.BufferGeometry()
    eg.setAttribute('position', new THREE.Float32BufferAttribute(ecl, 3))
    const eline = new THREE.Line(eg, new THREE.LineDashedMaterial({ color: 0xd8b860, dashSize: 1.2, gapSize: 1.2, transparent: true, opacity: 0.35, depthWrite: false }))
    eline.computeLineDistances()
    scene.add(eline)

    this.skyStatic = { constellations, named: stars.named }
    this.scenes = { sky: scene }
  }

  buildGalaxyScenes() {
    const gal = buildGalaxy(70000)
    const cloudUniforms = (opacity, fadePx = 6) => ({
      uScale: { value: 300 }, uPixelRatio: this.uniforms.pixelRatio, uOpacity: { value: opacity }, uFadePx: { value: fadePx },
    })

    // Background stars far away (shared look in both orbit scenes)
    const bg = () => {
      const n = 2500
      const p = new Float32Array(n * 3), c = new Float32Array(n * 3), s = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u)
        p.set([r * Math.cos(th) * 5000, u * 5000, r * Math.sin(th) * 5000], i * 3)
        const k = 0.25 + Math.random() * 0.45
        c.set(bvToRgb(Math.random() * 1.4).map(x => x * k), i * 3)
        s[i] = 1 + Math.random() * 1.6
      }
      const pts = new THREE.Points(pointsGeometry(p, c, s), additive(STAR_VS, STAR_FS, { uScale: { value: this.pixelRatio } }))
      pts.frustumCulled = false
      return pts
    }

    // ── Galaxy (linear scale, kly) ──
    const galaxy = new THREE.Scene()
    galaxy.add(bg())
    // Every galaxy-cloud material, with its opacity at brightness 1.0
    this.galaxyLayers = []
    const layer = (mat) => { this.galaxyLayers.push({ mat, base: mat.uniforms.uOpacity.value }); return mat }
    const gpts = new THREE.Points(pointsGeometry(gal.positions, gal.colors, gal.sizes), layer(additive(CLOUD_VS, CLOUD_FS, cloudUniforms(0.42))))
    gpts.frustumCulled = false
    galaxy.add(gpts)
    // Soft diffuse light: every 8th particle drawn large and faint
    const glow = (positions, intensity, sizeK) => {
      const n = Math.floor(positions.length / 3 / 8)
      const p = new Float32Array(n * 3), c = new Float32Array(n * 3), s = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        p.set(positions.subarray(i * 24, i * 24 + 3), i * 3)
        c.set(Array.from(gal.colors.subarray(i * 24, i * 24 + 3), x => x * intensity), i * 3)
        s[i] = 5 * sizeK + (i % 7) * sizeK
      }
      const mat = layer(additive(CLOUD_VS, CLOUD_FS, cloudUniforms(1, 30)))
      const pts = new THREE.Points(pointsGeometry(p, c, s), mat)
      pts.frustumCulled = false
      return pts
    }
    galaxy.add(glow(gal.positions, 0.07, 1))
    // Sun
    galaxy.add(this.makeMarkerPoints([{ pos: SUN.toArray(), color: [1, 0.92, 0.55], size: 26, kind: 0 }]))

    // ── Universe (log distance, light-years; Earth at origin, galactic frame) ──
    const universe = new THREE.Scene()
    universe.add(bg())
    const up = new Float32Array(gal.positions.length)
    for (let i = 0; i < gal.positions.length; i += 3) {
      const x = gal.positions[i] - SUN.x, y = gal.positions[i + 1] - SUN.y, z = gal.positions[i + 2] - SUN.z
      const d = Math.hypot(x, y, z) || 1e-6
      const r = logR(d * 1000)
      up[i] = x / d * r; up[i + 1] = y / d * r; up[i + 2] = z / d * r
    }
    const upts = new THREE.Points(pointsGeometry(up, gal.colors, gal.sizes.map(s => s * 0.6)), layer(additive(CLOUD_VS, CLOUD_FS, cloudUniforms(0.07))))
    upts.frustumCulled = false
    universe.add(upts)
    universe.add(glow(up, 0.012, 0.8))
    // Distance shells
    this.universeRings = []
    for (let k = 3; k <= 9; k++) {
      const r = logR(Math.pow(10, k))
      const pts = []
      for (let i = 0; i <= 128; i++) { const a = i / 128 * Math.PI * 2; pts.push(r * Math.cos(a), 0, r * Math.sin(a)) }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
      universe.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x3a5a9a, transparent: true, opacity: 0.45, depthWrite: false })))
      this.universeRings.push({ r, ly: Math.pow(10, k) })
    }
    universe.add(this.makeMarkerPoints([{ pos: [0, 0, 0], color: [0.55, 0.8, 1], size: 22, kind: 0 }]))

    this.scenes.galaxy = galaxy
    this.scenes.universe = universe
  }

  makeMarkerPoints(items) {
    const n = items.length
    const p = new Float32Array(n * 3), c = new Float32Array(n * 3), s = new Float32Array(n), k = new Float32Array(n)
    items.forEach((it, i) => { p.set(it.pos, i * 3); c.set(it.color, i * 3); s[i] = it.size; k[i] = it.kind })
    const mat = new THREE.ShaderMaterial({
      vertexShader: MARKER_VS, fragmentShader: MARKER_FS, uniforms: { uPixelRatio: this.uniforms.pixelRatio },
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    })
    const pts = new THREE.Points(pointsGeometry(p, c, s, { kind: k }), mat)
    pts.renderOrder = 10
    pts.frustumCulled = false
    return pts
  }

  // ───────────────────────── Targets ─────────────────────────
  positionsFor(t) {
    const eq = eqUnit(t.ra, t.dec)
    const sky = new THREE.Vector3(...eqToScene(eq)).multiplyScalar(SKY_R * 0.99)
    let galaxy = null, universe = null
    if (!t.solar && t.distanceLy) {
      const g = new THREE.Vector3(...galToScene(eqToGal(eq)))
      if (t.distanceLy <= GALAXY_VIEW_MAX_LY) galaxy = g.clone().multiplyScalar(t.distanceLy / 1000).add(SUN)
      universe = g.clone().multiplyScalar(logR(t.distanceLy))
    }
    return { sky, galaxy, universe }
  }

  setTargets(targets, catalogue) {
    for (const o of this.targetObjects || []) { o.parent?.remove(o); o.geometry.dispose(); o.material.dispose() }
    this.targetObjects = []
    this.targets = targets.map(t => ({ ...t, pos: this.positionsFor(t) }))
    this.catalogue = catalogue.map(t => ({ ...t, pos: this.positionsFor(t) }))

    for (const mode of ['sky', 'galaxy', 'universe']) {
      const mk = (list, cat) => list.filter(t => t.pos[mode]).map(t => ({
        pos: t.pos[mode].toArray(),
        color: hexRgb(t.group.color),
        size: cat ? 11 : 24,
        kind: cat ? 2 : 0,
      }))
      const mine = mk(this.targets, false)
      if (mine.length) { const o = this.makeMarkerPoints(mine); this.scenes[mode].add(o); this.targetObjects.push(o) }
      const cat = mk(this.catalogue, true)
      if (cat.length) {
        const o = this.makeMarkerPoints(cat); o.renderOrder = 9; o.visible = this.showCatalogue
        o.userData.catalogue = true
        this.scenes[mode].add(o); this.targetObjects.push(o)
      }
      // Lines from the Sun / Earth to each target
      if (mode !== 'sky') {
        const origin = mode === 'galaxy' ? SUN : new THREE.Vector3()
        const pos = [], col = []
        for (const t of this.targets) {
          if (!t.pos[mode]) continue
          const c = hexRgb(t.group.color)
          pos.push(...origin.toArray(), ...t.pos[mode].toArray())
          col.push(0, 0, 0, ...c.map(x => x * 0.6))
        }
        if (pos.length) {
          const g = new THREE.BufferGeometry()
          g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
          g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
          const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
          l.renderOrder = 8
          this.scenes[mode].add(l); this.targetObjects.push(l)
        }
      }
    }
    this.rebuildLabels()
    if (this.selectedId) this.select(this.selectedId, { fly: false, silent: true })
  }

  // ───────────────────────── Labels ─────────────────────────
  rebuildLabels() {
    this.labelLayer.textContent = ''
    this.labels = []
    const add = (mode, pos, html, cls, priority, id) => {
      const el = document.createElement('div')
      el.className = `sm-label ${cls}`
      el.innerHTML = html
      this.labelLayer.appendChild(el)
      this.labels.push({ mode, pos, el, priority, id, w: 0, h: 0, cls })
    }
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

    for (const c of this.skyStatic.constellations) {
      add('sky', new THREE.Vector3(...eqToScene(eqUnit(c.l[0], c.l[1]))).multiplyScalar(SKY_R), esc(CONSTELLATIONS[c.id] || c.id), 'con', 1)
    }
    const seen = []
    for (const [name, ra, dec] of this.skyStatic.named) {
      const v = new THREE.Vector3(...eqToScene(eqUnit(ra, dec)))
      if (seen.some(s => s.angleTo(v) < 0.5 * D2R)) continue
      seen.push(v)
      add('sky', v.clone().multiplyScalar(SKY_R), esc(name), 'star', 2)
    }
    for (const l of armLabels()) add('galaxy', new THREE.Vector3(...l.pos), esc(l.name), 'region', 1)
    add('galaxy', SUN.clone(), '<b>Sun</b><span>You are here</span>', 'home', 50)
    for (const r of this.universeRings) {
      const txt = r.ly >= 1e9 ? '1 billion ly' : r.ly >= 1e6 ? `${r.ly / 1e6} million ly` : `${r.ly.toLocaleString('en-US')} ly`
      add('universe', new THREE.Vector3(r.r * 0.71, 0, r.r * 0.71), esc(txt), 'ring', 2)
    }
    add('universe', new THREE.Vector3(), '<b>Earth</b>', 'home', 50)
    add('universe', new THREE.Vector3(...galToScene([1, 0, 0])).multiplyScalar(logR(26700)), 'Milky Way centre', 'region', 1)

    for (const list of [this.targets, this.catalogue]) for (const t of list) {
      for (const mode of ['sky', 'galaxy', 'universe']) {
        const p = t.pos[mode]
        if (!p) continue
        const title = esc(t.common || t.name)
        const sub = mode === 'sky' ? (t.common ? esc(t.name) : '') : esc(formatDistanceShort(t))
        add(mode, p, `<b style="color:${t.group.color}">${title}</b>${sub ? `<span>${sub}</span>` : ''}`,
          t.catalogueOnly ? 'target cat' : 'target', t.catalogueOnly ? 5 : 20, t.id)
      }
    }
    this.labels.sort((a, b) => b.priority - a.priority)
  }

  updateLabels(camera) {
    const W = this.width, H = this.height
    const placed = []
    const v = new THREE.Vector3()
    const order = this.selectedId
      ? [...this.labels.filter(l => l.id === this.selectedId), ...this.labels.filter(l => l.id !== this.selectedId)]
      : this.labels
    for (const l of order) {
      let show = l.mode === this.mode && this.showLabels
      if (show && l.cls === 'con' && !this.showConstellations) show = false
      if (show && l.cls.includes('cat')) show = this.showCatalogue && l.id === this.selectedId
      if (show) {
        v.copy(l.pos).project(camera)
        if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) show = false
      }
      if (show) {
        if (!l.w) { l.el.style.display = 'block'; l.w = l.el.offsetWidth; l.h = l.el.offsetHeight }
        const x = (v.x + 1) / 2 * W, y = (1 - v.y) / 2 * H
        const sel = l.id && l.id === this.selectedId
        const isTarget = l.cls.startsWith('target') || l.cls === 'home'
        const lx = isTarget ? x + 12 : x - l.w / 2
        const ly = isTarget ? y - l.h / 2 : y - l.h / 2
        const rect = [lx - 2, ly - 1, lx + l.w + 2, ly + l.h + 1]
        if (!sel && placed.some(r => rect[0] < r[2] && rect[2] > r[0] && rect[1] < r[3] && rect[3] > r[1])) show = false
        else {
          placed.push(rect)
          l.el.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`
          l.el.classList.toggle('selected', !!sel)
        }
      }
      const disp = show ? 'block' : 'none'
      if (l.el.style.display !== disp) l.el.style.display = disp
    }
  }

  // ───────────────────────── Modes & view ─────────────────────────
  setMode(mode, force = false) {
    if (mode === this.mode && !force) return
    if (this.mode !== 'sky' && this.orbitState[this.mode]) {
      this.orbitState[this.mode].target.copy(this.controls.target)
      this.orbitState[this.mode].position.copy(this.orbitCam.position)
    }
    this.mode = mode
    this.anim = null
    const orbit = mode !== 'sky'
    this.controls.enabled = orbit
    if (orbit) {
      const s = this.orbitState[mode]
      this.controls.target.copy(s.target)
      this.orbitCam.position.copy(s.position)
      this.controls.minDistance = s.min
      this.controls.maxDistance = s.max
      this.controls.autoRotate = !s.touched
      s.touched = true
      this.controls.update()
    }
    this.renderer.domElement.style.cursor = 'grab'
    if (this.selectedId) this.updatePulse()
  }

  setShowCatalogue(v) {
    this.showCatalogue = v
    for (const o of this.targetObjects || []) if (o.userData.catalogue) o.visible = v
  }
  setShowLabels(v) { this.showLabels = v }

  // 1 = the original look; lower values let the markers stand out
  setGalaxyBrightness(f) {
    for (const { mat, base } of this.galaxyLayers) mat.uniforms.uOpacity.value = base * f
  }

  // Pan mode: one finger / left mouse button moves the view instead of rotating it
  setPanMode(on) {
    this.controls.touches.ONE = on ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE
    this.controls.mouseButtons.LEFT = on ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE
    this.controls.mouseButtons.RIGHT = on ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN
  }

  // Move the rotation pivot to a point, keeping the viewing angle, and zoom in a little
  centreOn(point, zoom = 0.6) {
    const offset = this.orbitCam.position.clone().sub(this.controls.target)
    const len = clamp(offset.length() * zoom, this.controls.minDistance, this.controls.maxDistance)
    this.flyOrbit(point.clone(), point.clone().add(offset.setLength(len)))
  }
  setShowConstellations(v) { this.showConstellations = v; this.conLines.visible = v }

  resetView() {
    this.anim = null
    if (this.mode === 'sky') { this.flySky(this.sky.lon / D2R, this.sky.lat / D2R, 70); return }
    const init = this.mode === 'galaxy'
      ? { target: new THREE.Vector3(-4, 0, 0), position: new THREE.Vector3(-4, 78, 92) }
      : { target: new THREE.Vector3(0, 0, 0), position: new THREE.Vector3(0, 70, 120) }
    this.flyOrbit(init.target, init.position)
  }

  focusHome() {
    if (this.mode === 'galaxy') this.flyOrbit(SUN.clone(), null, 14)
    else if (this.mode === 'universe') this.flyOrbit(new THREE.Vector3(), null, 40)
  }

  findTarget(id) { return this.targets.find(t => t.id === id) || this.catalogue.find(t => t.id === id) }

  select(id, { fly = true, silent = false } = {}) {
    this.selectedId = id
    const t = id && this.findTarget(id)
    this.updatePulse()
    if (!silent) this.onSelect?.(t ? t.id : null)
    if (!t || !fly) return
    if (this.mode === 'sky') this.flySky(t.ra, t.dec, Math.min(this.sky.fov, 45))
    else if (t.pos[this.mode]) {
      const p = t.pos[this.mode]
      const home = this.mode === 'galaxy' ? SUN : new THREE.Vector3()
      const span = p.distanceTo(home)
      const centre = home.clone().lerp(p, 0.55)
      this.flyOrbit(centre, null, clamp(span * 1.5, this.mode === 'galaxy' ? 3 : 15, 110))
    }
  }

  updatePulse() {
    const t = this.selectedId && this.findTarget(this.selectedId)
    for (const [mode, p] of Object.entries(this.pulses)) {
      const pos = t?.pos[mode]
      p.visible = !!pos
      if (pos) { p.geometry.attributes.position.array.set(pos.toArray()); p.geometry.attributes.position.needsUpdate = true }
    }
    if (t) this.pulseMat.uniforms.uColor.value.set(t.group.color)
  }

  flySky(ra, dec, fov) {
    const from = { ...this.sky }
    let dLon = ra * D2R - from.lon
    dLon = Math.atan2(Math.sin(dLon), Math.cos(dLon))
    this.anim = { kind: 'sky', t0: performance.now(), dur: 1100, from, to: { lon: from.lon + dLon, lat: clamp(dec * D2R, -1.53, 1.53), fov } }
  }

  flyOrbit(target, position, distance) {
    const fromT = this.controls.target.clone(), fromP = this.orbitCam.position.clone()
    let toP = position
    if (!toP) {
      const dir = fromP.clone().sub(fromT).normalize()
      toP = target.clone().add(dir.multiplyScalar(distance))
    }
    this.controls.autoRotate = false
    this.anim = { kind: 'orbit', t0: performance.now(), dur: 1300, fromT, fromP, toT: target, toP }
  }

  // ───────────────────────── Input ─────────────────────────
  bindSkyControls() {
    const el = this.renderer.domElement
    const pointers = new Map()
    let pinch = null
    let vel = { lon: 0, lat: 0 }
    this.skyVel = vel
    const onDown = e => {
      if (this.mode !== 'sky') return
      el.setPointerCapture?.(e.pointerId)
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      this.anim = null
      vel.lon = vel.lat = 0
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), fov: this.sky.fov }
      }
    }
    const onMove = e => {
      if (this.mode !== 'sky' || !pointers.has(e.pointerId)) return
      const prev = pointers.get(e.pointerId)
      const cur = { x: e.clientX, y: e.clientY }
      pointers.set(e.pointerId, cur)
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        this.sky.fov = clamp(pinch.fov * pinch.d / Math.max(d, 1), 8, 100)
        return
      }
      if (pointers.size !== 1) return
      const k = (this.sky.fov * D2R) / this.height
      const dl = (cur.x - prev.x) * k / Math.max(Math.cos(this.sky.lat), 0.3)
      const db = (cur.y - prev.y) * k
      this.sky.lon += dl
      this.sky.lat = clamp(this.sky.lat + db, -1.53, 1.53)
      vel.lon = dl; vel.lat = db
    }
    const onUp = e => {
      pointers.delete(e.pointerId)
      if (pointers.size < 2) pinch = null
    }
    const onWheel = e => {
      if (this.mode !== 'sky') return
      e.preventDefault()
      this.anim = null
      this.sky.fov = clamp(this.sky.fov * Math.exp(e.deltaY * 0.0012), 8, 100)
    }
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    el.addEventListener('wheel', onWheel, { passive: false })
    this.isSkyDragging = () => pointers.size > 0
  }

  bindPicking() {
    const el = this.renderer.domElement
    let down = null
    let lastTap = null
    el.addEventListener('pointerdown', e => { if (e.isPrimary) down = { x: e.clientX, y: e.clientY, t: performance.now() } })
    el.addEventListener('pointerup', e => {
      if (!down || !e.isPrimary) return
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y)
      down = null
      if (moved > 7) return
      const rect = el.getBoundingClientRect()
      const x = e.clientX - rect.left, y = e.clientY - rect.top
      const cam = this.mode === 'sky' ? this.skyCam : this.orbitCam
      const v = new THREE.Vector3()
      let best = null, bestD = e.pointerType === 'touch' ? 30 : 20
      const lists = this.showCatalogue ? [this.targets, this.catalogue] : [this.targets]
      for (const list of lists) for (const t of list) {
        const p = t.pos[this.mode]
        if (!p) continue
        v.copy(p).project(cam)
        if (v.z > 1 || v.z < -1) continue
        const sx = (v.x + 1) / 2 * this.width, sy = (1 - v.y) / 2 * this.height
        const d = Math.hypot(sx - x, sy - y) + (t.catalogueOnly ? 4 : 0)
        if (d < bestD) { bestD = d; best = t }
      }
      const now = performance.now()
      const isDouble = lastTap && now - lastTap.t < 350 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30
      lastTap = isDouble ? null : { t: now, x, y }
      if (isDouble && this.mode !== 'sky') {
        this.centreOn(best ? best.pos[this.mode] : this.pointOnPlane(x, y))
        return
      }
      if (best) this.select(best.id, { fly: false })
      else if (this.selectedId) this.select(null, { fly: false })
    })
  }

  // Where a screen point lands on the galactic plane (or in front of the camera)
  pointOnPlane(x, y) {
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(x / this.width * 2 - 1, -(y / this.height) * 2 + 1), this.orbitCam)
    const hit = new THREE.Vector3()
    const dist = this.orbitCam.position.distanceTo(this.controls.target)
    if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit) && hit.distanceTo(this.orbitCam.position) < dist * 4) return hit
    return ray.ray.at(dist, hit)
  }

  // ───────────────────────── Frame ─────────────────────────
  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight
    if (!w || !h) return
    this.width = w; this.height = h
    this.renderer.setSize(w, h)
    this.skyCam.aspect = this.orbitCam.aspect = w / h
    this.skyCam.updateProjectionMatrix(); this.orbitCam.updateProjectionMatrix()
  }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1)
    this.uniforms.time.value += dt
    const now = performance.now()

    if (this.anim) {
      const a = this.anim
      const k = ease(clamp((now - a.t0) / a.dur, 0, 1))
      if (a.kind === 'sky' && this.mode === 'sky') {
        this.sky.lon = a.from.lon + (a.to.lon - a.from.lon) * k
        this.sky.lat = a.from.lat + (a.to.lat - a.from.lat) * k
        this.sky.fov = a.from.fov + (a.to.fov - a.from.fov) * k
      } else if (a.kind === 'orbit' && this.mode !== 'sky') {
        this.controls.target.lerpVectors(a.fromT, a.toT, k)
        this.orbitCam.position.lerpVectors(a.fromP, a.toP, k)
      }
      if (k >= 1) this.anim = null
    }

    if (this.mode === 'sky') {
      if (!this.anim && !this.isSkyDragging() && (Math.abs(this.skyVel.lon) + Math.abs(this.skyVel.lat) > 1e-5)) {
        this.sky.lon += this.skyVel.lon; this.sky.lat = clamp(this.sky.lat + this.skyVel.lat, -1.53, 1.53)
        this.skyVel.lon *= 0.9; this.skyVel.lat *= 0.9
      }
      const s = this.sky
      const dir = new THREE.Vector3(...eqToScene([Math.cos(s.lat) * Math.cos(s.lon), Math.cos(s.lat) * Math.sin(s.lon), Math.sin(s.lat)]))
      this.skyCam.fov = s.fov
      this.skyCam.updateProjectionMatrix()
      this.skyCam.position.set(0, 0, 0)
      this.skyCam.up.set(0, 1, 0)
      this.skyCam.lookAt(dir)
      this.uniforms.starScale.value = this.pixelRatio * Math.pow(60 / s.fov, 0.45)
      this.renderer.render(this.scenes.sky, this.skyCam)
      this.updateLabels(this.skyCam)
    } else {
      this.controls.update()
      this.renderer.render(this.scenes[this.mode], this.orbitCam)
      this.updateLabels(this.orbitCam)
    }
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.resizeObserver.disconnect()
    this.controls.dispose()
    for (const scene of Object.values(this.scenes)) scene.traverse(o => { o.geometry?.dispose(); o.material?.dispose() })
    this.renderer.dispose()
    this.renderer.forceContextLoss() // free the WebGL context right away (iOS limits how many can exist)
    this.renderer.domElement.remove()
    this.labelLayer.remove()
  }
}
