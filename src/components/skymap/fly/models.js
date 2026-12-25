// Recipes for the detailed close-up models. All sizes are arcminutes on the sky,
// angles in degrees; position angles run from north through east.
//
//   image   file in src/assets/models (see scripts/build-models.py), north up
//   basis   'measured'  – shape and tilt published for this object
//           'partial'   – overall shape published, detail inferred
//           'inferred'  – no published depth; relief follows the visible structure
//   source  what the shape is based on (shown in the credits)
import IMAGES from '../../../data/skymap/models.json'

const urls = import.meta.glob('../../../assets/models/*.webp', { eager: true, query: '?url', import: 'default' })
const urlOf = name => urls[`../../../assets/models/${name}.webp`]

// The three Veil pieces are parts of one blast wave, about 100′ in radius
// (18 pc at 725 pc: Fesen et al. 2021), so they share its curvature.
const LOOP = { ra: 312.75, dec: 30.67, r: 88 }

const GAS = {
  M42: { r: 14.5, basis: 'measured', source: "O'Dell et al. 2009, 2020", relief: 0.035,
    geo: [{ form: 'shell', at: [-1.2, 7.6], within: 4.6, share: 0.6, axes: [3.4, 3.4, 3.2], thick: 0.5 }, // M43
      { form: 'bowl', at: [0, 0], r: 17, depth: 9, open: 225, veil: 5,
        bumps: [{ at: [-1.1, -1.7], pa: 52, len: 3.2, wide: 0.45, up: 1.9 }, { at: [0.75, -0.9], pa: 40, len: 0.9, wide: 0.7, up: 2.2 }] }] },
  M1: { r: 3.6, basis: 'measured', source: 'Martin et al. 2021', relief: 0.05,
    geo: [{ form: 'shell', at: [0, 0], within: 9, share: 0.62, axes: [3.45, 2.35, 2.4], pa: 130, inc: 15, thick: 0.3 },
      { form: 'shell', axes: [2.5, 1.7, 1.7], pa: 130, inc: 15, thick: 0.8 }] },
  'NGC 2246': { r: 42, basis: 'measured', source: 'Dent et al. 2009; Villa-Durango et al. 2025', relief: 0.05,
    geo: { form: 'ring', at: [0, 0], hole: 7, r: 40, height: 15, tilt: 30, near: 180 } },
  'NGC 7293': { r: 9, basis: 'measured', source: "O'Dell et al. 2004", relief: 0.025,
    geo: { form: 'crossed', inner: { r: 4.16, tilt: 28, near: 298, h: 0.55 }, outer: { r: 6.2, tilt: 53, near: 118, h: 0.6 }, plume: 2.4 } },
  'NGC 6888': { r: 10.5, basis: 'measured', source: 'Lozinskaya et al. 1988; Fernández-Martín et al. 2012', relief: 0.035,
    geo: { form: 'shell', axes: [9.2, 6, 6], pa: 35, inc: 30, thick: 0.16 } },
  'NGC 6992': { r: 42, basis: 'measured', source: 'Fesen et al. 2018, 2021', relief: 0.035, sphere: LOOP },
  'NGC 6960': { r: 40, basis: 'measured', source: 'Fesen et al. 2018, 2021', relief: 0.035, sphere: LOOP },
  'NGC 6979': { r: 30, basis: 'measured', source: 'Fesen et al. 2018, 2021', relief: 0.035, sphere: LOOP },
  'IC 443': { r: 26, basis: 'partial', source: 'Troja et al. 2006; Ustamujic et al. 2021', relief: 0.04,
    geo: { form: 'shell', axes: [21, 20, 19], thick: 0.22, front: 0.6 } },
  M27: { r: 4.4, basis: 'partial', source: 'bipolar shell seen from the side', relief: 0.04,
    geo: [{ form: 'shell', at: [0, 0], within: 9, share: 0.6, axes: [3.5, 2.7, 2.7], pa: 125, inc: 15, thick: 0.25 }, { form: 'shell', axes: [2.6, 2, 2], pa: 125, inc: 15, thick: 0.9 }] },
  'NGC 2392': { r: 0.5, basis: 'measured', source: 'García-Díaz et al. 2012', relief: 0.03,
    geo: [{ form: 'shell', at: [0, 0], within: 0.165, axes: [0.15, 0.15, 0.32], thick: 0.15 }, { form: 'ring', at: [0, 0], hole: 0.1, r: 0.42, height: 0.09, tilt: 9, near: 200 }] },
  'NGC 7023': { r: 10, basis: 'inferred', relief: 0.07, geo: { form: 'ring', at: [0, 0], hole: 0.6, r: 9, height: 4, tilt: 15, near: 150 } },
  'NGC 7000': { r: 75, basis: 'inferred', relief: 0.09, geo: { form: 'cloud', depth: 24 } },
  'NGC 2024': { r: 45, basis: 'inferred', relief: 0.09, geo: { form: 'cloud', depth: 13 } },
  M78: { r: 14, basis: 'inferred', relief: 0.09, geo: { form: 'cloud', depth: 4 } },
  M45: { r: 40, stars: 4, basis: 'inferred', relief: 0.07, geo: { form: 'cloud', depth: 13 } },
  'IC 1805': { r: 72, basis: 'inferred', relief: 0.06, geo: { form: 'ring', at: [0, 0], hole: 12, r: 70, height: 30, tilt: 12, near: 200 } },
}

// Galaxies: inclination (90 = edge-on), position angle of the long axis, and the
// position angle of the side nearer to us. r = disc radius.
// bulge: [scale length, flattening, brightness, halo] in disc radii.
// face: the similar galaxy whose spiral pattern stands in, where ours is hidden edge-on.
const DISCS = {
  M31: { r: 95, inc: 77, pa: 38, near: 308, bulge: [0.045, 0.62, 1.5, 0], basis: 'steep' },
  M33: { r: 33, inc: 56, pa: 23, near: 293, bulge: [0.02, 0.8, 0.4, 0] },
  M81: { r: 12.5, inc: 59, pa: 157, near: 67, bulge: [0.075, 0.66, 1.5, 0.02] },
  M64: { r: 5, inc: 60, pa: 115, near: 25, bulge: [0.075, 0.6, 1.3, 0.02] },
  M51: { r: 5.4, inc: 22, pa: 173, near: 263, bulge: [0.045, 0.8, 1.2, 0] },
  M106: { r: 9, inc: 68, pa: 150, near: 240, bulge: [0.05, 0.6, 1.2, 0] },
  M100: { r: 3.7, inc: 30, pa: 153, near: 243, bulge: [0.045, 0.7, 1.2, 0] },
  M104: { r: 4.3, inc: 84, pa: 90, near: 180, bulge: [0.13, 0.72, 1.9, 0.12], edge: true, dust: 3.2 },
  'NGC 3628': { r: 7, inc: 87, pa: 104, near: 14, bulge: [0.07, 0.6, 1.1, 0.02], edge: true, dust: 2.6, face: 'M106' },
  'NGC 5907': { r: 6.2, inc: 86.5, pa: 155, near: 65, bulge: [0.035, 0.6, 0.6, 0], edge: true, dust: 2, face: 'M100' },
  'NGC 891': { r: 6.6, inc: 89, pa: 22, near: 292, bulge: [0.06, 0.62, 1.1, 0.02], edge: true, dust: 2.8, face: 'M100' },
  M86: { r: 5, inc: 50, pa: 130, near: 40, bulge: [0.17, 0.72, 2, 0.05], basis: 'inferred', dust: 0 },
  'NGC 7331': { r: 5.2, inc: 76, pa: 168, near: 258, bulge: [0.06, 0.6, 1.4, 0.01], basis: 'steep' },
}

// core and tidal radius (Harris catalogue values, rounded)
const GLOBULARS = {
  M13: { r: 9, core: 0.62, tidal: 21, blue: 0.75 },
  M3: { r: 8, core: 0.37, tidal: 28, blue: 0.45 },
}

const SAME = { 'NGC 2244': 'NGC 2246', 'NGC 2237': 'NGC 2246', 'NGC 6995': 'NGC 6992', 'NGC 1976': 'M42', 'NGC 1952': 'M1', 'NGC 6853': 'M27', 'NGC 224': 'M31' }

export function modelFor(name) {
  const id = SAME[name] || name
  if (GLOBULARS[id]) return { id, kind: 'globular', basis: 'partial', ...GLOBULARS[id] }
  const image = IMAGES[id], url = image && urlOf(image.file)
  if (!url) return null
  if (DISCS[id]) {
    const { edge, face } = DISCS[id]
    return { id, kind: 'disc', basis: edge ? 'edge' : 'measured', ...DISCS[id], image: face ? { ...image, credit: IMAGES[face].credit } : image, url }
  }
  if (GAS[id]) return { id, kind: 'gas', ...GAS[id], image, url }
  return null
}
export const MODEL_CREDITS = [...new Set(Object.entries(IMAGES).filter(([id]) => !DISCS[id]?.face).map(([, i]) => i.credit).filter(Boolean))]
