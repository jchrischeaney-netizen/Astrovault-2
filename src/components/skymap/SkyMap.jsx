import { useEffect, useMemo, useRef, useState } from 'react'
import { SkyMapEngine, logR } from './engine.js'
import { buildTargets, catalogueTargets, TYPE_GROUPS } from './targets.js'
import FlyThrough from './fly/FlyThrough.jsx'
import { MODEL_CREDITS } from './fly/models.js'
import { BODY } from './fly/bodies.js'
import { formatDistance, formatDistanceShort, lightTravel, CONSTELLATIONS } from './format.js'
import stars from '../../data/skymap/stars.json'
import constellations from '../../data/skymap/constellations.json'

const MODES = [
  { key: 'fly', label: 'Explore' },
  { key: 'sky', label: 'Night Sky', hint: 'Drag to look around · pinch or scroll to zoom · tap a marker' },
  { key: 'galaxy', label: 'Milky Way', hint: 'Drag to rotate · zoom towards where you point · double-tap to centre · Pan to move' },
  { key: 'universe', label: 'Universe', hint: 'Log scale: each ring is 10× farther · double-tap to centre · Pan to move' },
]
const GALAXY_LIMIT = 250000
const BRIGHTNESS_KEY = 'astrovault.galaxyBrightness'
const readBrightness = () => {
  try { const v = parseFloat(localStorage.getItem(BRIGHTNESS_KEY)); return v >= 0.05 && v <= 1.5 ? v : 0.45 } catch { return 0.45 }
}
const imageUrl = key => `/api/image?key=${encodeURIComponent(key)}`
const fmtDate = d => new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })

export default function SkyMap({ observations, loading, onOpenPhotos }) {
  const hostRef = useRef(null)
  const stageRef = useRef(null)
  const engineRef = useRef(null)
  const flyRef = useRef(null)
  const [mode, setMode] = useState('fly')
  const [selectedId, setSelectedId] = useState(null)
  const [showLabels, setShowLabels] = useState(true)
  const [showCatalogue, setShowCatalogue] = useState(false)
  const [showConstellations, setShowConstellations] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [webglError, setWebglError] = useState(false)
  const [panMode, setPanMode] = useState(false)
  const [brightness, setBrightness] = useState(readBrightness)

  const { located, unlocated } = useMemo(() => buildTargets(observations), [observations])
  const catalogue = useMemo(() => catalogueTargets(new Set(located.map(t => t.id))), [located])
  const byId = useMemo(() => new Map([...located, ...catalogue].map(t => [t.id, t])), [located, catalogue])
  const selected = selectedId ? byId.get(selectedId) : null

  // Explore has its own renderer; only one of the two exists at a time
  const flying = mode === 'fly'
  useEffect(() => {
    if (flying) return
    let engine
    try {
      engine = new SkyMapEngine(hostRef.current, { stars, constellations, onSelect: id => setSelectedId(id) })
    } catch (e) {
      console.error(e)
      setWebglError(true)
      return
    }
    engineRef.current = engine
    return () => { engine.dispose(); engineRef.current = null }
  }, [flying])

  useEffect(() => {
    const e = engineRef.current
    if (!e) return
    e.setTargets(located, catalogue)
    if (!e.initialised && located.length) {
      e.initialised = true
      const latest = [...located].filter(t => !t.solar)
        .sort((a, b) => String(b.observations[0].capture_date).localeCompare(String(a.observations[0].capture_date)))[0]
      if (latest) e.select(latest.id, { fly: true })
    }
  }, [located, catalogue, flying])

  useEffect(() => { if (!flying) engineRef.current?.setMode(mode) }, [mode])
  useEffect(() => { engineRef.current?.setShowLabels(showLabels) }, [showLabels, flying])
  useEffect(() => { engineRef.current?.setShowCatalogue(showCatalogue) }, [showCatalogue, flying])
  useEffect(() => { engineRef.current?.setShowConstellations(showConstellations) }, [showConstellations, flying])
  useEffect(() => { engineRef.current?.setPanMode(panMode) }, [panMode, flying])
  useEffect(() => {
    engineRef.current?.setGalaxyBrightness(brightness)
    try { localStorage.setItem(BRIGHTNESS_KEY, String(brightness)) } catch { /* storage unavailable */ }
  }, [brightness, flying])

  useEffect(() => {
    if (!fullscreen) return
    const onKey = e => { if (e.key === 'Escape') setFullscreen(false) }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = '' }
  }, [fullscreen])

  const choose = (t, { scroll = true } = {}) => {
    if (scroll) stageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    if (flying && (t.solar ? BODY.has(t.id) : t.distanceLy)) { flyRef.current?.(t.id); return }
    // Outside Explore, planets only exist in the sky view; far galaxies don't fit the Milky Way view
    if ((t.solar || flying) && mode !== 'sky') setMode('sky')
    else if (mode === 'galaxy' && (t.distanceLy || 0) > GALAXY_LIMIT) setMode('universe')
    setTimeout(() => engineRef.current?.select(t.id), 0)
  }

  const presentGroups = useMemo(() => {
    const keys = new Set(located.map(t => t.group.key))
    return TYPE_GROUPS.filter(g => keys.has(g.key))
  }, [located])

  const maxLog = Math.max(70, ...located.map(t => (t.solar ? 0 : logR(t.distanceLy || 100))))
  const modeInfo = MODES.find(m => m.key === mode)
  const galaxyHidden = mode === 'galaxy' ? located.filter(t => !t.solar && t.distanceLy > GALAXY_LIMIT).length : 0

  return (
    <div className="skymap-page">
      <div className="sm-intro">
        <div>
          <h2 className="sm-title">Sky Map</h2>
          <p className="sm-sub">
            {loading ? 'Loading your observations…'
              : located.length ? `${located.length} of your targets plotted at their real positions and distances`
                : 'Add observations to see your targets on the map'}
          </p>
        </div>
        <div className="sm-modes" role="tablist">
          {MODES.map(m => (
            <button key={m.key} role="tab" aria-selected={mode === m.key}
              className={`sm-mode ${mode === m.key ? 'active' : ''}`} onClick={() => setMode(m.key)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div ref={stageRef} className={`sm-stage ${flying ? 'fly' : ''} ${fullscreen ? 'fullscreen' : ''}`}>
        {flying && (
          <FlyThrough located={located} fullscreen={fullscreen} setFullscreen={setFullscreen} onOpenPhotos={onOpenPhotos}
            onSelected={setSelectedId} apiRef={flyRef}
            modes={(
              <div className="sm-modes sm-modes-compact">
                {MODES.map(m => (
                  <button key={m.key} className={`sm-mode ${mode === m.key ? 'active' : ''}`} onClick={() => setMode(m.key)}>{m.label}</button>
                ))}
              </div>
            )} />
        )}
        {!flying && <><div className="sm-host" ref={hostRef} />
        {webglError && <div className="sm-error">3D graphics (WebGL) aren't available on this device or browser.</div>}

        <div className="sm-toolbar">
          {fullscreen && (
            <div className="sm-modes sm-modes-compact">
              {MODES.map(m => (
                <button key={m.key} className={`sm-mode ${mode === m.key ? 'active' : ''}`} onClick={() => setMode(m.key)}>{m.label}</button>
              ))}
            </div>
          )}
          <div className="sm-tools">
            <button className={`sm-tool ${showLabels ? 'on' : ''}`} onClick={() => setShowLabels(v => !v)} title="Labels">Labels</button>
            {mode === 'sky' && (
              <button className={`sm-tool ${showConstellations ? 'on' : ''}`} onClick={() => setShowConstellations(v => !v)} title="Constellations">Lines</button>
            )}
            <button className={`sm-tool ${showCatalogue ? 'on' : ''}`} onClick={() => setShowCatalogue(v => !v)} title="Show catalogue objects you haven't imaged">To-do</button>
            {mode !== 'sky' && (
              <button className={`sm-tool ${panMode ? 'on' : ''}`} onClick={() => setPanMode(v => !v)}
                title="When on, one finger (or the left mouse button) moves the view instead of rotating it">
                {panMode ? 'Pan on' : 'Pan'}
              </button>
            )}
            {mode !== 'sky' && <button className="sm-tool" onClick={() => engineRef.current?.focusHome()} title="Centre on the Sun">{mode === 'galaxy' ? 'Sun' : 'Earth'}</button>}
            <button className="sm-tool" onClick={() => engineRef.current?.resetView()} title="Reset view">Reset</button>
            <button className="sm-tool" onClick={() => setFullscreen(v => !v)} title="Fullscreen">{fullscreen ? 'Close' : 'Full'}</button>
            {mode !== 'sky' && (
              <label className="sm-tool sm-slider" title="Milky Way brightness">
                <span>Glow</span>
                <input type="range" min="0.05" max="1.2" step="0.05" value={brightness}
                  onChange={e => setBrightness(parseFloat(e.target.value))} aria-label="Milky Way brightness" />
              </label>
            )}
          </div>
        </div>

        <div className="sm-hint">
          {modeInfo.hint}
          {galaxyHidden > 0 && <> · <button className="sm-link" onClick={() => setMode('universe')}>{galaxyHidden} galax{galaxyHidden === 1 ? 'y lies' : 'ies lie'} far beyond — see Universe</button></>}
        </div>

        {presentGroups.length > 0 && (
          <div className="sm-legend">
            {presentGroups.map(g => (
              <span key={g.key} className="sm-legend-item"><i style={{ background: g.color, boxShadow: `0 0 8px ${g.color}` }} />{g.label}</span>
            ))}
          </div>
        )}

        {selected && (
          <div className="sm-card" key={selected.id}>
            <button className="sm-card-close" onClick={() => engineRef.current?.select(null, { fly: false })} aria-label="Close">✕</button>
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
              {selected.solar && <div className="sm-card-note">Distance and position on {fmtDate(selected.positionDate)}{selected.approxPosition ? ' (shown at its planet’s position)' : ''}</div>}
              {lightTravel(selected) && <div className="sm-card-light">{lightTravel(selected)}</div>}
              {selected.catalogueOnly
                ? <div className="sm-card-note">Not imaged yet — a target for a future night.</div>
                : (
                  <button className="sm-card-btn" onClick={() => onOpenPhotos(selected.observations)}>
                    {selected.observations.length} photo{selected.observations.length > 1 ? 's' : ''} · last {fmtDate(selected.observations[0].capture_date)} →
                  </button>
                )}
            </div>
          </div>
        )}
        </>}
      </div>

      {located.length > 0 && (
        <div className="sm-list-section">
          <h3 className="stats-section-title">Your targets by distance</h3>
          <div className="sm-scale">
            <span>Earth</span><span>1,000 ly</span><span>1 Mly</span><span>1 Bly</span>
          </div>
          <div className="sm-list">
            {located.map(t => {
              const pct = t.solar ? 1.5 : Math.max(2, (logR(t.distanceLy || 100) / maxLog) * 100)
              return (
                <button key={t.id} className={`sm-row ${t.id === selectedId ? 'active' : ''}`} onClick={() => choose(t)}>
                  <span className="sm-row-name">
                    <i style={{ background: t.group.color, boxShadow: `0 0 6px ${t.group.color}` }} />
                    <b>{t.common || t.name}</b>
                    {t.common && <em>{t.name}</em>}
                  </span>
                  <span className="sm-row-bar"><span style={{ width: `${pct}%`, background: `linear-gradient(90deg, transparent, ${t.group.color})` }} /></span>
                  <span className="sm-row-dist">{formatDistanceShort(t)}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {unlocated.length > 0 && (
        <div className="sm-list-section">
          <h3 className="stats-section-title">Not on the map</h3>
          <p className="sm-sub" style={{ marginBottom: 10 }}>
            These objects aren't in the built-in catalogue, so their position and distance aren't known.
          </p>
          <div className="sm-unlocated">
            {unlocated.map(t => <span key={t.id} className="obs-badge">{t.name}</span>)}
          </div>
        </div>
      )}

      <p className="sm-credits">
        Positions: OpenNGC (CC BY-SA 4.0) · Stars &amp; constellation lines: d3-celestial / Yale Bright Star Catalogue ·
        Planets: astronomy-engine · Distances are commonly cited published values and can be uncertain by 10–30% ·
        Explore: Milky Way map NASA/JPL-Caltech/R. Hurt (SSC/Caltech) · All-sky view ESA/Gaia/DPAC (CC BY-SA 3.0 IGO) ·
        Star distances: HYG database (CC BY-SA 4.0) · Position, distance and size are real; a photo can't record
        depth, so your photos' shape along the line of sight is an estimate. Close-up 3D models start from the images credited below, with stars
        removed and depth added from published measurements where they exist (each object's card says which).
      </p>
      <p className="sm-credits">
        Solar System: sizes, distances and today's positions are to scale (astronomy-engine; other moons from IAU rotation formulas, within about 3°) ·
        Planet, Moon and Saturn ring maps: Solar System Scope (CC BY 4.0, colours adjusted) · Large moons and Pluto: USGS Astrogeology / NASA mosaics, tinted ·
        Small moons and those of Uranus: NASA 3D Resources · Ground no spacecraft has photographed, the Sun's surface, Uranus's fine rings and the
        asteroid and Kuiper belts are illustrative · Background galaxies: OpenNGC, with most distances estimated from how fast they are receding.
      </p>
      <details className="sm-credits">
        <summary>Image credits for the 3D models</summary>
        <p>Images from NOIRLab, ESA/Hubble and ESO are used under CC BY 4.0 and were changed: stars removed, reprojected and given depth.</p>
        <ul>{MODEL_CREDITS.map(c => <li key={c}>{c}</li>)}</ul>
      </details>
    </div>
  )
}
