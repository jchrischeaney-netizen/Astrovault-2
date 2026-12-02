export const CONSTELLATIONS = {
  And: 'Andromeda', Ant: 'Antlia', Aps: 'Apus', Aqr: 'Aquarius', Aql: 'Aquila', Ara: 'Ara', Ari: 'Aries',
  Aur: 'Auriga', Boo: 'Boötes', Cae: 'Caelum', Cam: 'Camelopardalis', Cnc: 'Cancer', CVn: 'Canes Venatici',
  CMa: 'Canis Major', CMi: 'Canis Minor', Cap: 'Capricornus', Car: 'Carina', Cas: 'Cassiopeia', Cen: 'Centaurus',
  Cep: 'Cepheus', Cet: 'Cetus', Cha: 'Chamaeleon', Cir: 'Circinus', Col: 'Columba', Com: 'Coma Berenices',
  CrA: 'Corona Australis', CrB: 'Corona Borealis', Crv: 'Corvus', Crt: 'Crater', Cru: 'Crux', Cyg: 'Cygnus',
  Del: 'Delphinus', Dor: 'Dorado', Dra: 'Draco', Equ: 'Equuleus', Eri: 'Eridanus', For: 'Fornax', Gem: 'Gemini',
  Gru: 'Grus', Her: 'Hercules', Hor: 'Horologium', Hya: 'Hydra', Hyi: 'Hydrus', Ind: 'Indus', Lac: 'Lacerta',
  Leo: 'Leo', LMi: 'Leo Minor', Lep: 'Lepus', Lib: 'Libra', Lup: 'Lupus', Lyn: 'Lynx', Lyr: 'Lyra', Men: 'Mensa',
  Mic: 'Microscopium', Mon: 'Monoceros', Mus: 'Musca', Nor: 'Norma', Oct: 'Octans', Oph: 'Ophiuchus', Ori: 'Orion',
  Pav: 'Pavo', Peg: 'Pegasus', Per: 'Perseus', Phe: 'Phoenix', Pic: 'Pictor', Psc: 'Pisces', PsA: 'Piscis Austrinus',
  Pup: 'Puppis', Pyx: 'Pyxis', Ret: 'Reticulum', Sge: 'Sagitta', Sgr: 'Sagittarius', Sco: 'Scorpius', Scl: 'Sculptor',
  Sct: 'Scutum', Ser: 'Serpens', Ser1: 'Serpens', Ser2: 'Serpens', Sex: 'Sextans', Tau: 'Taurus', Tel: 'Telescopium',
  Tri: 'Triangulum', TrA: 'Triangulum Australe', Tuc: 'Tucana', UMa: 'Ursa Major', UMi: 'Ursa Minor', Vel: 'Vela',
  Vir: 'Virgo', Vol: 'Volans', Vul: 'Vulpecula',
}

const fmt = (n, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 })

export function formatDistance(t) {
  if (t.solar) {
    if (t.au < 0.01) return `${fmt(t.km)} km`
    return `${fmt(t.au, 2)} AU · ${fmt(t.km / 1e6, 0)} million km`
  }
  const d = t.distanceLy
  if (!d) return 'Distance unknown'
  if (d >= 1e9) return `${fmt(d / 1e9, 2)} billion ly`
  if (d >= 1e6) return `${fmt(d / 1e6, d >= 1e8 ? 0 : 1)} million ly`
  return `${fmt(d)} ly`
}

export function formatDistanceShort(t) {
  if (t.solar) return t.au < 0.01 ? `${fmt(t.km / 1000)}k km` : `${fmt(t.au, 1)} AU`
  const d = t.distanceLy
  if (!d) return '—'
  if (d >= 1e9) return `${fmt(d / 1e9, 1)} Bly`
  if (d >= 1e6) return `${fmt(d / 1e6, 1)} Mly`
  if (d >= 1e4) return `${fmt(d / 1e3, 1)}k ly`
  return `${fmt(d)} ly`
}

export function lightTravel(t) {
  if (t.solar) {
    const secs = t.distanceLy * 365.25 * 86400
    if (secs < 120) return `Light from here takes ${fmt(secs, 1)} seconds to reach you.`
    if (secs < 7200) return `Light from here takes ${fmt(secs / 60, 1)} minutes to reach you.`
    return `Light from here takes ${fmt(secs / 3600, 1)} hours to reach you.`
  }
  const d = t.distanceLy
  if (!d) return null
  const captureYear = new Date(String(t.observations?.[0]?.capture_date || Date.now()).slice(0, 10)).getFullYear() || new Date().getFullYear()
  const year = captureYear - d
  let when
  if (year > 0) when = `around AD ${fmt(Math.round(year))}`
  else if (d < 5500) when = `around ${fmt(Math.round(-year))} BC`
  else if (d < 12000) when = `around ${fmt(Math.round(-year / 100) * 100)} BC, as the last Ice Age was ending`
  else if (d < 100000) when = 'during the last Ice Age'
  else if (d < 300000) when = 'as the first modern humans were appearing'
  else if (d < 2.6e6) when = 'before modern humans existed'
  else if (d < 3.3e6) when = 'as early human ancestors were making the first stone tools'
  else if (d < 66e6) when = 'after the dinosaurs had died out'
  else if (d < 230e6) when = 'when dinosaurs roamed the Earth'
  else if (d < 420e6) when = 'before the dinosaurs, as the first forests and land animals spread'
  else when = 'when complex life lived only in the oceans'
  const ago = d >= 1e6 ? `${formatDistance({ distanceLy: d }).replace(' ly', '')} years` : `${fmt(Math.round(d))} years`
  return `The light in your photo left it ${ago} ago — ${when}.`
}
