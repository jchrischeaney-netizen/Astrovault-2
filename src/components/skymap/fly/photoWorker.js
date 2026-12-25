import { photoToLayers } from './photoVolume.js'

self.onmessage = async ({ data: { id, blob, opts } }) => {
  try {
    const out = await photoToLayers(blob, opts)
    self.postMessage({ id, out }, [out.data.buffer])
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) })
  }
}
