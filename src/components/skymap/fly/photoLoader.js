// Loads the user's photos and turns them into nebula layers off the main thread.
// Small versions are kept in IndexedDB so the photos don't have to be
// downloaded again just to draw the map.
import { photoToLayers } from './photoVolume.js'

const DB = 'astrovault-fly', STORE = 'small', VERSION = 'v6:'
const imageUrl = key => `/api/image?key=${encodeURIComponent(key)}`

let dbp
function db() {
  if (!dbp) {
    dbp = new Promise((ok, no) => {
      const r = indexedDB.open(DB, 1)
      r.onupgradeneeded = () => r.result.createObjectStore(STORE)
      r.onsuccess = () => ok(r.result)
      r.onerror = () => no(r.error)
    })
    dbp.catch(() => {})
  }
  return dbp
}
async function cacheGet(key) {
  try {
    const d = await db()
    return await new Promise(ok => {
      const r = d.transaction(STORE).objectStore(STORE).get(VERSION + key)
      r.onsuccess = () => ok(r.result || null)
      r.onerror = () => ok(null)
    })
  } catch { return null }
}
async function cachePut(key, val) {
  try { (await db()).transaction(STORE, 'readwrite').objectStore(STORE).put(val, VERSION + key) } catch { /* cache is optional */ }
}

export class PhotoLoader {
  constructor() {
    this.jobs = new Map()
    this.queue = []
    this.active = 0
    this.seq = 0
    this.dead = false
    try {
      this.worker = new Worker(new URL('./photoWorker.js', import.meta.url), { type: 'module' })
      this.worker.onmessage = ({ data }) => {
        const j = this.jobs.get(data.id)
        this.jobs.delete(data.id)
        if (data.error) j?.no(new Error(data.error)); else j?.ok(data.out)
      }
      this.worker.onerror = () => {
        this.worker = null
        for (const j of this.jobs.values()) j.no(new Error('worker failed'))
        this.jobs.clear()
      }
    } catch { this.worker = null }
  }

  async process(blob, opts) {
    if (this.worker) {
      try {
        return await new Promise((ok, no) => {
          const id = ++this.seq
          this.jobs.set(id, { ok, no })
          this.worker.postMessage({ id, blob, opts })
        })
      } catch { /* e.g. no OffscreenCanvas: fall through to the main thread */ }
    }
    return photoToLayers(blob, opts)
  }

  // urgent requests (what the camera is flying to) jump the queue
  request(key, size, hint, urgent = false) {
    return new Promise((ok, no) => {
      const job = { key, size, hint, ok, no }
      if (urgent) this.queue.unshift(job); else this.queue.push(job)
      this.pump()
    })
  }

  pump() {
    while (!this.dead && this.active < 2 && this.queue.length) {
      const j = this.queue.shift()
      this.active++
      this.run(j).then(j.ok, j.no).finally(() => { this.active--; this.pump() })
    }
  }

  async run({ key, size, hint }) {
    const small = size === 'small', id = `${hint?.group}:${key}`
    if (small) { const c = await cacheGet(id); if (c) return c }
    const res = await fetch(imageUrl(key))
    if (!res.ok) throw new Error(`photo ${res.status}`)
    const blob = await res.blob()
    const out = await this.process(blob, small ? { longSide: 176, maxStars: 160, hint } : { longSide: 896, maxStars: 2200, hint })
    if (small) cachePut(id, out)
    return out
  }

  dispose() {
    this.dead = true
    this.queue.length = 0
    this.worker?.terminate()
  }
}
