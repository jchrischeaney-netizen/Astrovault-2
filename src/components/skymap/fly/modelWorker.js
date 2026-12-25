import { buildModel } from './modelBuilder.js'

self.onmessage = async ({ data }) => {
  try {
    const out = await buildModel(data)
    self.postMessage({ out }, [out.pos.buffer, out.tint.buffer])
  } catch (e) {
    self.postMessage({ error: String(e?.message || e) })
  }
}
