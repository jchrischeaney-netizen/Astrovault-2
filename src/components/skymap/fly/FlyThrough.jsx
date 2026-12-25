import { useEffect, useMemo, useRef, useState } from 'react'
import { FlyEngine, shortLy, shortKm } from './flyEngine.js'
import { bodyInfo, RATES } from './solar.js'
import { BODIES } from './bodies.js'
import { modelFor } from './models.js'
import { formatDistance, lightTravel, CONSTELLATIONS } from '../format.js'

const GLOW_KEY = 'astrovault.flyGlow'
const readGlow = () => {
  try { const v = parseFloat(localStorage.getItem(GLOW_KEY)); return v >= 0.15 && v <= 1.6 ? v : 0.7 } catch { return 0.7 }
}
const imageUrl = key => `/api/image?key=${encodeURIComponent(key)}`

const BASIS = {
  measured: 'Shape and tilt from published measurements',
  partial: 'Overall shape from research, fine depth estimated',
  edge: 'Tilt measured; we see it edge-on, so the spiral pattern is illustrative',
  steep: 'Size and tilt measured; seen at a steep angle, so its arms are partly illustrative',
  inferred: 'Depth estimated from the image; not yet measured',
}
const REGIONS = [{ key: 'solar', label: 'Solar System' }, { key: 'milkyway', label: 'Milky Way' }, { key: 'galaxies', label: 'Galaxies' }]
const NEXT = { solar: 'milkyway', milkyway: 'galaxies', galaxies: 'solar' }
const PLANETS = BODIES.filter(b => !b.of)
const fmtKm = km => Number(km.toPrecision(km < 1000 ? 3 : 4)).toLocaleString('en-US')
const lightTime = km => {
  const s = km / 299792.458
  return s < 90 ? `${s.toFixed(1)} seconds` : s < 5400 ? `${(s / 60).toFixed(1)} minutes` : `${(s / 3600).toFixed(1)} hours`
}
const ICONS = {
  prev: 'M3 3h2v10H3zM14 3v10L6 8z', next: 'M11 3h2v10h-2zM2 3v10l8-5z', play: 'M4 2.5v11l9-5.5z', pause: 'M4 3h3v10H4zM9 3h3v10H9z',
}
const Icon = ({ name }) => <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d={ICONS[name]} /></svg>

function Joystick({ onMove }) {
  const ref = useRef(null)
  const [knob, setKnob] = useState([0, 0])
  const id = useRef(null)
  const move = e => {
    const b = ref.current.getBoundingClientRect(), r = b.width / 2
    let x = (e.clientX - b.left - r) / r, y = (e.clientY - b.top - r) / r
    const l = Math.hypot(x, y)
    if (l > 1) { x /= l; y /= l }
    setKnob([x, y]); onMove(x, -y)
  }
  const end = e => { if (e.pointerId !== id.current) return; id.current = null; setKnob([0, 0]); onMove(0, 0) }
  return (
    <div className="fly-stick" ref={ref} role="application" aria-label="Flight stick"
      onPointerDown={e => { id.current = e.pointerId; ref.current.setPointerCapture?.(e.pointerId); move(e) }}
      onPointerMove={e => { if (e.pointerId === id.current) move(e) }}
      onPointerUp={end} onPointerCancel={end}>
      <i style={{ transform: `translate(${knob[0] * 30}px, ${knob[1] * 30}px)` }} />
    </div>
  )
}

export default function FlyThrough({ located, modes, fullscreen, setFullscreen, onOpenPhotos, onSelected, apiRef }) {
  const hostRef = useRef(null)
  const engineRef = useRef(null)
  const [selectedId, setSelectedId] = useState(null)
  const [tour, setTour] = useState(null)
  const [free, setFree] = useState(false)
  const [labels, setLabels] = useState(true)
  const [links, setLinks] = useState(true)
  const [glow, setGlow] = useState(readGlow)
  const [models, setModels] = useState(true)
  const cardRef = useRef(null)
  const [throttle, setThrottle] = useState(1)
  const [status, setStatus] = useState(null)
  const [error, setError] = useState(false)
  const [started, setStarted] = useState(false)

  const byId = useMemo(() => new Map(located.map(t => [t.id, t])), [located])
  const shown = useMemo(() => located.filter(t => !t.solar && t.distanceLy), [located])
  const [rate, setRate] = useState(0)
  const [picked, setPicked] = useState(null) // region button pressed, until we get there
  const target = selectedId ? byId.get(selectedId) : null
  const body = selectedId && engineRef.current && (!target || target.solar) ? bodyInfo(engineRef.current, selectedId) : null
  const selected = body ? null : target
  const near = useMemo(() => {
    const e = engineRef.current, o = e?.byId.get(selectedId)
    return o ? e.nearestTo(o) : []
  }, [selectedId, located])

  useEffect(() => {
    let e
    try {
      e = new FlyEngine(hostRef.current, { onSelect: id => { setSelectedId(id); if (id) setStarted(true) }, onTour: setTour })
    } catch (err) {
      console.error(err)
      setError(true)
      return
    }
    e.cb.onFree = setFree
    engineRef.current = e
    hostRef.current.__fly = e
    if (apiRef) apiRef.current = id => { e.stopTour(); e.select(id) }
    const timer = setInterval(() => setStatus(e.status()), 250)
    return () => { clearInterval(timer); if (apiRef) apiRef.current = null; e.dispose(); engineRef.current = null }
  }, [])
  useEffect(() => { engineRef.current?.setTargets(located) }, [located])
  useEffect(() => { onSelected?.(selectedId) }, [selectedId])
  useEffect(() => { engineRef.current?.setShowLabels(labels) }, [labels])
  useEffect(() => { engineRef.current?.setShowLinks(links) }, [links])
  useEffect(() => { engineRef.current?.setModels(models) }, [models])
  // on a phone the card covers the bottom of the view: centre the object above it
  useEffect(() => {
    const e = engineRef.current
    if (e) e.covered = () => { const c = cardRef.current; return c && c.offsetParent ? c.offsetParent.clientHeight - c.offsetTop : 0 }
  })
  useEffect(() => { engineRef.current?.setThrottle(throttle) }, [throttle])
  useEffect(() => {
    engineRef.current?.setGlow(glow)
    try { localStorage.setItem(GLOW_KEY, String(glow)) } catch { /* storage unavailable */ }
  }, [glow])

  const eng = f => () => { setStarted(true); if (engineRef.current) f(engineRef.current) }
  const toggleFree = eng(e => { e.setFreeFlight(!e.freeFlight); setFree(e.freeFlight) })
  const step = tour?.step
  const region = tour ? tour.region : picked || status?.region || 'milkyway'
  const goTo = k => eng(e => { setPicked(k); setStarted(false); e.goRegion(k) })
  const changeRate = r => { setRate(r); engineRef.current?.solar.setRate(r) }
  useEffect(() => { if (picked && status?.region === picked) setPicked(null) }, [status])
  // back to the present when you leave the planets
  useEffect(() => { if (region !== 'solar' && rate) changeRate(0) }, [region])
  const galaxies = shown.filter(t => t.group.key === 'galaxy' && t.distanceLy > 250000).length
  const model = selected ? modelFor(selected.name) : null
  const captions = {
    overview: ['The Milky Way', `Our galaxy, about 100,000 light-years across. Everything you've photographed inside it lies in one small neighbourhood.`],
    home: ['Home', 'The Sun, on the edge of the Orion Spur, 26,700 light-years from the centre.'],
    solar: ['The Solar System', 'At true scale: every planet and moon is where it is right now. Dots mark the ones too small to see from here.'],
    galaxies: ['Beyond the Milky Way', `The ${step?.count === 1 ? 'galaxy' : `${step?.count} galaxies`} you've photographed, among ten thousand catalogued ones at their estimated distances.`],
    end: ['End of the tour', { solar: 'Next: out among the stars and nebulae of our own galaxy.', milkyway: 'Next: the galaxies far beyond our own.', galaxies: 'Next: back home, to the planets.' }[step?.region]],
  }
  const caption = step && !step.id ? captions[step.kind] : null

  return (
    <>
      <div className="sm-host" ref={hostRef} />
      {error && <div className="sm-error">3D graphics (WebGL 2) aren't available on this device or browser.</div>}

      <div className="sm-toolbar">
        {fullscreen && modes}
        <div className="fly-regions" role="group" aria-label="Where to explore">
          {REGIONS.map(g => <button key={g.key} className={region === g.key ? 'on' : ''} aria-pressed={region === g.key} onClick={goTo(g.key)}>{g.label}</button>)}
        </div>
        <div className="sm-tools">
          <button className={`sm-tool ${free ? 'on' : ''}`} onClick={toggleFree} title="Fly freely with the stick or W A S D">Fly</button>
          <button className={`sm-tool ${labels ? 'on' : ''}`} onClick={() => setLabels(v => !v)}>Labels</button>
          <button className={`sm-tool ${links ? 'on' : ''}`} onClick={() => setLinks(v => !v)} title="Orbits, and lines to your nearest other targets">Lines</button>
          <button className="sm-tool" onClick={() => setFullscreen(v => !v)}>{fullscreen ? 'Close' : 'Full'}</button>
          <label className={`sm-tool sm-slider ${region === 'solar' ? 'planets' : ''}`} title="Milky Way brightness">
            <span>Glow</span>
            <input type="range" min="0.15" max="1.6" step="0.05" value={glow} onChange={e => setGlow(parseFloat(e.target.value))} aria-label="Milky Way brightness" />
          </label>
        </div>
      </div>

      {region === 'solar' && !free && !error && (
        <div className={`fly-solar ${body ? 'busy' : ''}`}>
          <div className="fly-bodies" role="group" aria-label="Fly to">
            {PLANETS.map(b => <button key={b.id} className={selectedId === b.id ? 'on' : ''} onClick={eng(e => { e.stopTour(); e.select(b.id) })}><i style={{ background: b.col }} />{b.id}</button>)}
          </div>
          <div className="fly-time" role="group" aria-label="Speed of time">
            <span>{status?.date ? status.date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(rate < 80000 ? { hour: 'numeric', minute: '2-digit' } : {}) }) : ''}</span>
            {RATES.map(q => <button key={q.key} className={rate === q.key ? 'on' : ''} aria-pressed={rate === q.key} onClick={() => changeRate(q.key)}>{q.label}</button>)}
          </div>
        </div>
      )}

      {!started && !error && !tour && (region === 'solar' || (region === 'galaxies' ? galaxies > 0 : shown.length > galaxies)) && (
        <div className="fly-start">
          <button className="fly-play" onClick={eng(e => e.startTour(null, region))}><Icon name="play" />Take the tour</button>
          <span>{region === 'solar' ? 'or tap a planet to fly to it' : region === 'galaxies' ? 'or tap a galaxy you\u2019ve photographed to fly to it' : 'or tap anything you\u2019ve photographed to fly to it'}</span>
        </div>
      )}

      {free && (
        <div className="fly-controls">
          <Joystick onMove={(x, y) => engineRef.current?.setStick(x, y)} />
          <label className="fly-speed"><span>Speed</span>
            <input type="range" min="0.2" max="3" step="0.1" value={throttle} onChange={e => setThrottle(parseFloat(e.target.value))} aria-label="Flight speed" />
          </label>
        </div>
      )}

      {caption && (
        <div className="fly-caption" key={step.kind}><b>{caption[0]}</b><p>{caption[1]}</p>
          {step.kind === 'end' && (step.region !== 'milkyway' || galaxies > 0) && <button className="fly-next" onClick={eng(e => e.startTour(null, NEXT[step.region]))}><Icon name="play" />{REGIONS.find(g => g.key === NEXT[step.region]).label}</button>}
        </div>
      )}

      {body && (
        <div ref={cardRef} className={`sm-card fly-card ${tour ? 'touring' : ''} ${free ? 'flying' : ''}`} key={body.id}>
          <button className="sm-card-close" onClick={eng(e => { e.stopTour(); e.select(null) })} aria-label="Close">✕</button>
          {target?.image && (
            <button className="sm-card-thumb" onClick={() => onOpenPhotos(target.observations)}>
              <img src={imageUrl(target.image)} alt={target.name} loading="lazy" />
            </button>
          )}
          <div className="sm-card-body">
            <div className="sm-card-title" style={{ color: body.color }}>{body.name}</div>
            <div className="sm-card-meta">{body.type} · {fmtKm(body.width)} km wide</div>
            <div className="sm-card-dist">{body.id === 'Earth' ? `${shortKm(body.fromParent)} from the Sun` : `${shortKm(body.fromEarth)} from Earth`}</div>
            <div className="fly-fact">{body.fact}</div>
            {body.id !== 'Earth' && !tour && <div className="sm-card-light">Light from here takes {lightTime(body.fromEarth)} to reach you{rate ? '' : ' right now'}.</div>}
            {body.hasPhoto && (
              <div className="fly-switch" role="group" aria-label="Close-up view">
                <button className={models ? 'on' : ''} aria-pressed={models} onClick={() => setModels(true)}>3D model</button>
                <button className={models ? '' : 'on'} aria-pressed={!models} onClick={() => setModels(false)}>My photo</button>
              </div>
            )}
            {(body.parent || body.moons.length > 0) && !tour && (
              <div className="fly-moons">
                {body.parent && <button onClick={eng(e => e.select(body.parent))}>Back to {body.parent}</button>}
                {body.moons.map(m => <button key={m} onClick={eng(e => e.select(m))}>{m === 'Moon' ? 'The Moon' : m}</button>)}
              </div>
            )}
          </div>
        </div>
      )}

      {selected && (
        <div ref={cardRef} className={`sm-card fly-card ${tour ? 'touring' : ''} ${free ? 'flying' : ''}`} key={selected.id}>
          <button className="sm-card-close" onClick={eng(e => { e.stopTour(); e.select(null) })} aria-label="Close">✕</button>
          {selected.image && (
            <button className="sm-card-thumb" onClick={() => onOpenPhotos(selected.observations)}>
              <img src={imageUrl(selected.image)} alt={selected.name} loading="lazy" />
            </button>
          )}
          <div className="sm-card-body">
            <div className="sm-card-title" style={{ color: selected.group.color }}>{selected.common || selected.name}</div>
            <div className="sm-card-meta">
              {selected.common ? `${selected.name} · ` : ''}{selected.type}
              {selected.constellation && ` · ${CONSTELLATIONS[selected.constellation] || selected.constellation}`}
            </div>
            <div className="sm-card-dist">{formatDistance(selected)}</div>
            {step?.hop ? <div className="sm-card-light">{shortLy(step.hop)} from the last stop.</div>
              : !tour && <div className="sm-card-light">{lightTravel(selected)}</div>}
            {model && selected.image && (
              <div className="fly-switch" role="group" aria-label="Close-up view">
                <button className={models ? 'on' : ''} aria-pressed={models} onClick={() => setModels(true)}>3D model</button>
                <button className={models ? '' : 'on'} aria-pressed={!models} onClick={() => setModels(false)}>My photo</button>
              </div>
            )}
            {model && models && <div className="fly-basis">{model.face ? `Size and tilt measured. We see it edge-on, so the spiral pattern is borrowed from ${model.face}, a similar galaxy` : BASIS[model.basis]}{model.image?.credit && <span>Image: {model.image.credit}</span>}</div>}
            {near.length > 0 && !tour && (
              <div className="fly-near">
                <span>Nearest you've photographed</span>
                {near.map(n => (
                  <button key={n.id} onClick={eng(e => e.select(n.id))}><i style={{ background: n.color }} />{n.name}<em>{shortLy(n.ly)}</em></button>
                ))}
              </div>
            )}
            {!selected.image && <div className="sm-card-note">No photo saved, so this is a generic model.</div>}
          </div>
        </div>
      )}

      {tour && (
        <div className="fly-tour" role="group" aria-label="Tour controls">
          <button onClick={eng(e => e.tourGo(tour.index - 1))} disabled={tour.index === 0} aria-label="Previous"><Icon name="prev" /></button>
          <button className="main" onClick={eng(e => e.tourToggle())} aria-label={tour.playing ? 'Pause' : 'Play'}><Icon name={tour.playing ? 'pause' : 'play'} /></button>
          <button onClick={eng(e => e.tourGo(tour.index + 1))} disabled={tour.index === tour.total - 1} aria-label="Next"><Icon name="next" /></button>
          <span>{tour.index + 1} / {tour.total}</span>
          <button onClick={eng(e => e.stopTour())}>End</button>
        </div>
      )}
      {!tour && started && !free && (region === 'solar' || shown.length > 0) && (
        <button className="fly-resume" onClick={eng(e => e.startTour(selectedId))}><Icon name="play" />Tour{selectedId ? ' from here' : ''}</button>
      )}

      <div className="sm-hint fly-hint">
        {status && <span className="fly-status">{status.near ? `${shortKm(status.near.km)} above ${/^(Sun|Moon)$/.test(status.near.id) ? 'the ' : ''}${status.near.id}` : status.fromEarth < 1e-7 ? 'At the Sun' : `${shortLy(status.fromEarth)} from the Sun`}{status.free && status.speed > 1e-12 ? ` · ${shortLy(status.speed)} per second` : ''}</span>}
        {!tour && !selectedId && <span>{free ? 'Drag to look · stick or W A S D to fly · Shift for a boost' : 'Drag to orbit · pinch or scroll to zoom · two fingers to move'}</span>}
      </div>
    </>
  )
}
