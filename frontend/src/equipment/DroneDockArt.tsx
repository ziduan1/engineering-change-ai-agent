import { useId } from 'react'

/**
 * Original illustration of a drone battery-swap dock in a fixed three-quarter view.
 *
 * Pure artwork: it knows where its parts are and how to draw a state, nothing about a particular project. Counts, labels
 * and states arrive through props that the desk computes from records. It is a document-based schematic, not
 * measured geometry, CAD collision detection or a release decision.
 */

export type ArtMode = 'existing' | 'proposed'
export type PartState = 'conflict' | 'omission' | 'aligned' | 'stale' | 'unknown'

export interface ArtPart { id: string; state: PartState }

export interface BayFacts {
  /** Positions in the existing design (from the design record), if a count could be read. */
  existing?: number
  /** Positions the change requires (from the requirement record), if a count could be read. */
  proposed?: number
  /** Verbatim term found in the bound design section naming what occupies the space beside the bay. */
  zoneTerm?: string
  /** True when the bound design section talks about arm travel, so the rail extension is drawn. */
  travel: boolean
}

export interface DroneDockArtProps {
  mode: ArtMode
  parts: ArtPart[]
  selected?: string
  bay: BayFacts
  title: string
  description: string
}

/** Pin positions of every part in viewBox units (640 × 420), placed beside the part so they never cover it. */
export const DOCK_ANCHORS: Record<string, [number, number]> = {
  bay: [262, 205],
  seal: [146, 148],
  heater: [262, 338],
  climate: [570, 80],
  power: [568, 306],
  envelope: [262, 404],
}
export const DOCK_VIEWBOX = { w: 640, h: 420 }

const PITCH = 45
const UNIT_W = 38
const BAY_X = 128
const WINDOW_R = 404
const MAX_UNITS = 6

export default function DroneDockArt({ mode, parts, selected, bay, title, description }: DroneDockArtProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const id = (name: string) => `dock-${uid}-${name}`
  const url = (name: string) => `url(#${id(name)})`
  const state = (partId: string) => parts.find((p) => p.id === partId)?.state
  const has = (partId: string) => parts.some((p) => p.id === partId)
  const proposed = mode === 'proposed'
  const emphasis = (partId: string) => (selected === partId ? 1 : 0.14)

  // Battery bay geometry from record counts. Unknown counts draw an empty bay without implying a number.
  const existing = bay.existing ? Math.min(bay.existing, MAX_UNITS) : 0
  const wanted = bay.proposed ? Math.min(bay.proposed, MAX_UNITS) : 0
  const bayEnd = existing ? BAY_X + existing * PITCH - (PITCH - UNIT_W) : WINDOW_R - 8
  const extra = proposed && wanted > existing ? wanted - existing : 0
  const removed = proposed && existing > wanted && wanted > 0 ? existing - wanted : 0
  const zoneX = bayEnd + 8
  const showZone = Boolean(bay.zoneTerm) && existing > 0 && zoneX < WINDOW_R - 30

  const amber = '#ffb35e'
  const teal = '#4fd6e8'

  return <svg viewBox={`0 0 ${DOCK_VIEWBOX.w} ${DOCK_VIEWBOX.h}`} role="img" aria-labelledby={`${id('t')} ${id('d')}`} className="block h-auto w-full select-none">
    <title id={id('t')}>{title}</title>
    <desc id={id('d')}>{description}</desc>
    <defs>
      <linearGradient id={id('front')} x1="0" y1="0" x2="0.18" y2="1"><stop offset="0" stopColor="#e6edf2" /><stop offset="0.55" stopColor="#c2cfda" /><stop offset="1" stopColor="#8fa3b5" /></linearGradient>
      <linearGradient id={id('side')} x1="0" y1="0" x2="0.8" y2="1"><stop offset="0" stopColor="#7f97ab" /><stop offset="1" stopColor="#3b556d" /></linearGradient>
      <linearGradient id={id('lid')} x1="0" y1="0" x2="0.7" y2="1"><stop offset="0" stopColor="#c9d6e0" /><stop offset="1" stopColor="#6d879d" /></linearGradient>
      <linearGradient id={id('unit')} x1="0" y1="0" x2="0.2" y2="1"><stop offset="0" stopColor="#eef3f7" /><stop offset="1" stopColor="#9cb0c0" /></linearGradient>
      <linearGradient id={id('cav')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0c1d30" /><stop offset="1" stopColor="#17314a" /></linearGradient>
      <pattern id={id('brush')} width="6" height="3" patternUnits="userSpaceOnUse"><path d="M0 1.5H6" stroke="#ffffff" strokeOpacity="0.09" strokeWidth="0.6" /></pattern>
      <pattern id={id('hatch')} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><rect width="7" height="7" fill="#ffb35e" fillOpacity="0.12" /><path d="M0 0V7" stroke="#ffb35e" strokeWidth="2.6" strokeOpacity="0.7" /></pattern>
      <radialGradient id={id('shadow')} cx="0.5" cy="0.5" r="0.5"><stop offset="0" stopColor="#000814" stopOpacity="0.55" /><stop offset="1" stopColor="#000814" stopOpacity="0" /></radialGradient>
      <g id={id('rotor')}><ellipse rx="31" ry="7" fill="#a8c6d6" fillOpacity="0.08" stroke="#a8c6d6" strokeOpacity="0.55" strokeWidth="0.8" /><path d="M-26 2 0 0 26 -2" stroke="#e6f4fb" strokeWidth="1.6" strokeLinecap="round" /><ellipse rx="4.5" ry="2.2" fill="#d5e4ed" /></g>
    </defs>

    {/* Construction lines: a quiet drafting grid tied to the object */}
    <g fill="none" stroke="#7fb0cf" strokeOpacity="0.18" strokeDasharray="3 6">
      <path d="M100 196V392M420 196V392M516 138V300M40 346H600M196 138V60" />
    </g>
    <ellipse cx="318" cy="352" rx="268" ry="34" fill={url('shadow')} />

    {/* Drone above the landing pad */}
    <g transform="translate(306 66)" opacity="0.95">
      <path d="M-58 -6 0 4 58 -6M-70 20 0 4 70 20" stroke="#1a3349" strokeWidth="8" fill="none" strokeLinecap="round" />
      <path d="M-58 -8 0 2 58 -8M-70 18 0 2 70 18" stroke="#9fb9cb" strokeWidth="3.2" fill="none" strokeLinecap="round" />
      <use href={`#${id('rotor')}`} x="-60" y="-12" /><use href={`#${id('rotor')}`} x="60" y="-12" />
      <use href={`#${id('rotor')}`} x="-72" y="14" /><use href={`#${id('rotor')}`} x="72" y="14" />
      <path d="M-24 0 -6 -9 26 -4 25 8 4 15 -22 10Z" fill="#45627b" stroke="#a8bfcd" strokeWidth="1" />
      <path d="M-24 0 -6 -9 26 -4 4 6Z" fill="#e9f3f9" />
      <rect x="-12" y="12" width="15" height="11" rx="3" fill="#6f90a8" /><circle cx="-4.5" cy="18" r="4" fill="#0c273d" stroke="#bed4df" strokeWidth="0.8" />
      <path d="M-16 12 -22 30M16 10 22 30M-28 30H-14M14 30H30" stroke="#9fb3c2" strokeWidth="1.8" fill="none" strokeLinecap="round" />
    </g>

    {/* Weather and temperature mast */}
    <g>
      <path d="M512 132V84" stroke="#9ab0c1" strokeWidth="3" />
      <rect x="500" y="72" width="24" height="14" rx="3" fill={url('lid')} stroke="#0b1d2f" strokeWidth="1.2" />
      <path d="M512 72V62M504 62H520" stroke="#9ab0c1" strokeWidth="1.6" />
      {has('climate') && <g opacity={emphasis('climate')}>
        {proposed && (state('climate') === 'conflict' || state('climate') === 'stale')
          ? <rect data-overlay="climate" x="494" y="66" width="36" height="26" rx="4" fill={url('hatch')} stroke={amber} strokeWidth="1.6" strokeDasharray="4 2" />
          : selected === 'climate' && <rect x="494" y="66" width="36" height="26" rx="4" fill="none" stroke={teal} strokeWidth="2" />}
      </g>}
    </g>

    {/* Enclosure: side, front and lid */}
    <path d="M420 196 516 138V288L420 346Z" fill={url('side')} stroke="#0b1d2f" strokeWidth="1.4" />
    <path d="M420 196 516 138V288L420 346Z" fill={url('brush')} />
    <g stroke="#29475f" strokeWidth="2" opacity="0.8">{[0, 1, 2, 3, 4, 5].map((i) => <path key={i} d={`M436 ${214 + i * 9} 468 ${195 + i * 9}`} />)}</g>
    <path d="M100 196H420V346H100Z" fill={url('front')} stroke="#0b1d2f" strokeWidth="1.4" />
    <path d="M100 196H420V346H100Z" fill={url('brush')} />
    <path d="M100 340H420V346H100ZM420 340 516 282V288L420 346Z" fill="#2a4359" />

    {/* Front cutaway window into the lower compartment */}
    <rect x="116" y="214" width={WINDOW_R - 116} height="118" rx="4" fill={url('cav')} stroke="#5f84a0" strokeWidth="1.6" />
    <path d="M120 220H400" stroke="#2a4c66" strokeWidth="2" />

    {/* Arm rail: it spans the existing positions only */}
    <g>
      <rect x="122" y="226" width={Math.max(24, bayEnd - 116)} height="6" rx="1.5" fill="#8aa6ba" stroke="#0b1d2f" strokeWidth="0.8" />
      <rect x={Math.max(122, bayEnd - 4)} y="223" width="8" height="12" rx="1" fill="#26445c" stroke="#9bb5c7" strokeWidth="0.8" />
      <rect x="140" y="222" width="22" height="14" rx="2" fill="#c7d5df" stroke="#0b1d2f" strokeWidth="0.8" />
      <path d="M151 236V244M146 244H156" stroke="#c7d5df" strokeWidth="2" />
    </g>

    {/* Neighbouring equipment zone, drawn only when the bound design section names it */}
    {showZone && <g>
      <rect x={zoneX} y="240" width={WINDOW_R - 8 - zoneX} height="86" rx="2" fill="#3f5d75" stroke="#7ea1b9" strokeWidth="1" />
      {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M${zoneX + 8} ${252 + i * 7}H${WINDOW_R - 16}`} stroke="#25445b" strokeWidth="2" />)}
      <path d={`M${zoneX + 10} 312H${zoneX + 24}`} stroke="#8fd3c9" strokeWidth="2.4" />
      <text x={(zoneX + WINDOW_R - 8) / 2} y="300" textAnchor="middle" className="art-label" fill="#e2ecf3">{bay.zoneTerm}</text>
    </g>}

    {/* Battery positions of the existing design */}
    {Array.from({ length: existing }, (_, i) => {
      const x = BAY_X + i * PITCH
      const gone = removed > 0 && i >= existing - removed
      return <g key={i} opacity={gone ? 0.35 : 1}>
        <rect x={x} y="246" width={UNIT_W} height="64" rx="3" fill="#5e7b91" stroke="#06172a" strokeWidth="1.4" />
        <rect x={x + 2.5} y="248.5" width={UNIT_W - 5} height="59" rx="2" fill={url('unit')} />
        <path d={`M${x + 7} 257H${x + 31}M${x + 7} 262H${x + 31}M${x + 7} 267H${x + 31}`} stroke="#4c6a80" strokeWidth="1.8" />
        <rect x={x + 9} y="278" width="20" height="11" rx="2" fill="#1f3a50" />
        <path d={`M${x + 12} 299H${x + 26}`} stroke="#14a090" strokeWidth="2.6" />
        {gone && <path d={`M${x} 246 ${x + UNIT_W} 310`} stroke={amber} strokeWidth="2" />}
      </g>
    })}
    {!existing && <rect x={BAY_X} y="246" width={WINDOW_R - 8 - BAY_X} height="64" rx="3" fill="none" stroke="#5f84a0" strokeDasharray="5 4" />}

    {/* Proposed positions and the travel they would need */}
    {extra > 0 && <g data-overlay="bay" opacity={emphasis('bay')}>
      {Array.from({ length: extra }, (_, i) => {
        const x = BAY_X + (existing + i) * PITCH
        return <rect key={i} x={x} y="246" width={UNIT_W} height="64" rx="3" fill={url('hatch')} stroke={amber} strokeWidth="2" strokeDasharray="5 2.5" />
      })}
      {bay.travel && <path d={`M${bayEnd + 4} 229H${BAY_X + (existing + extra) * PITCH - (PITCH - UNIT_W)}`} stroke={amber} strokeWidth="3" strokeDasharray="4 3" />}
    </g>}
    {has('bay') && selected === 'bay' && <rect x={BAY_X - 6} y="240" width={Math.max(existing, mode === 'proposed' ? wanted : 0, 1) * PITCH - (PITCH - UNIT_W) + 12} height="76" rx="5" fill="none" stroke={teal} strokeWidth="2" />}

    {/* Heater strip beneath the bay */}
    {has('heater') && (() => {
      const s = state('heater')
      const x2 = Math.max(bayEnd, BAY_X + 120)
      if (s === 'aligned') return <g><rect x="122" y="316" width={x2 - 118} height="10" rx="2" fill="#7b4a2a" stroke="#0b1d2f" strokeWidth="0.8" /><path d={zigzag(128, x2 - 2, 321)} stroke="#ffcf9a" strokeWidth="1.6" fill="none" />{selected === 'heater' && <rect x="118" y="312" width={x2 - 110} height="18" rx="3" fill="none" stroke={teal} strokeWidth="2" />}</g>
      if (!proposed) return selected === 'heater' ? <rect x="122" y="316" width={x2 - 118} height="10" rx="2" fill="none" stroke={teal} strokeWidth="1.6" strokeDasharray="2 3" /> : null
      return <g data-overlay="heater" opacity={emphasis('heater')}>
        <rect x="122" y="315" width={x2 - 118} height="12" rx="2" fill="none" stroke={amber} strokeWidth="2" strokeDasharray="6 3" />
        <path d={zigzag(128, x2 - 2, 321)} stroke={amber} strokeWidth="1.4" strokeDasharray="3 3" fill="none" />
      </g>
    })()}

    {/* Lid with sliding doors and landing pad */}
    <path d="M94 184 190 126H522L426 184Z" fill={url('lid')} stroke="#dbe7ef" strokeWidth="1.2" />
    <path d="M94 184H426V196H94ZM426 184 522 126V138L426 196Z" fill="#46637b" stroke="#0b1d2f" strokeWidth="1" />
    <path d="M260 184 356 126" stroke="#2b4a62" strokeWidth="2" />
    <ellipse cx="308" cy="155" rx="88" ry="20" fill="none" stroke="#e9f2f8" strokeOpacity="0.6" strokeDasharray="10 5" />
    <path d="M298 150V160M318 150V160M298 155H318" stroke="#e9f2f8" strokeOpacity="0.7" strokeWidth="2" />
    <path d="M108 190H142M378 190H412" stroke="#7fe3d4" strokeWidth="2.4" />
    {/* Side service door */}
    <path d="M440 214 492 183V252L440 283Z" fill="none" stroke="#1f3b52" strokeWidth="1.6" />
    <path d="M484 214V230" stroke="#0e2234" strokeWidth="3" strokeLinecap="round" />

    {/* Door seal perimeter: lid opening and service door */}
    {has('seal') && (() => {
      const s = state('seal')
      const changed = proposed && s !== 'aligned'
      const stroke = changed ? amber : selected === 'seal' ? teal : '#9cc7d6'
      const width = changed ? 4 : selected === 'seal' ? 3 : 1.2
      return <g data-overlay={changed ? 'seal' : undefined} opacity={changed ? emphasis('seal') : 1} fill="none" stroke={stroke} strokeWidth={width} strokeLinejoin="round" strokeDasharray={changed ? '8 3' : undefined}>
        <path d="M110 180 194 130H508L424 180Z" />
        <path d="M444 216 488 190V249L444 275Z" strokeWidth={Math.max(1, width - 1)} />
      </g>
    })()}

    {/* Power inlet on the side panel */}
    <g>
      <path d="M452 300 496 274V298L452 324Z" fill="#2c4a62" stroke="#a9c1d1" strokeWidth="1" />
      <path d="M462 306 470 301V311L462 316ZM476 298 484 293V303L476 308Z" fill="#d4e2ea" />
      {has('power') && (proposed && state('power') !== 'aligned'
        ? <path data-overlay="power" d="M448 300 500 269V299L448 330Z" fill={url('hatch')} stroke={amber} strokeWidth="1.8" strokeDasharray="4 2" opacity={emphasis('power')} />
        : selected === 'power' && <path d="M448 300 500 269V299L448 330Z" fill="none" stroke={teal} strokeWidth="2" />)}
    </g>

    {/* Plinth and envelope dimension */}
    <path d="M96 346H424V356H96Z" fill="#1d3247" stroke="#0b1d2f" />
    <path d="M110 356H130V362H110ZM390 356H410V362H390Z" fill="#62809a" />
    {has('envelope') && (() => {
      const changed = proposed && state('envelope') !== 'aligned'
      const stroke = changed ? amber : selected === 'envelope' ? teal : '#86aac2'
      return <g stroke={stroke} strokeWidth={changed || selected === 'envelope' ? 2 : 1.2} fill="none" opacity={changed ? emphasis('envelope') : 1}>
        <path d="M96 362V392M424 362V392" strokeDasharray="2 3" />
        <path d="M96 386H424" strokeDasharray={changed ? '6 3' : undefined} />
        <path d="M104 381 96 386 104 391M416 381 424 386 416 391" />
      </g>
    })()}
  </svg>
}

function zigzag(x1: number, x2: number, y: number): string {
  let d = `M${x1} ${y}`
  for (let x = x1 + 6, up = true; x <= x2; x += 6, up = !up) d += ` L${x} ${y + (up ? -3 : 3)}`
  return d
}
