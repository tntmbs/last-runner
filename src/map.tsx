import { useEffect, useRef, useState } from 'preact/hooks'
import * as maplibregl from 'maplibre-gl'
import type { Map as GlMap, Marker, GeoJSONSource } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Game, Player, Zone } from './api'
import { between, clip, measure, outline, type Area } from './area'
import type { Fix } from './geo'

maplibregl.setWorkerUrl(workerUrl)
const STYLE = 'https://tiles.openfreemap.org/styles/dark'
const YELLOW = '#efff1f'

function ring(z: Zone): [number, number][] {
  const pts: [number, number][] = []
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * 2 * Math.PI
    pts.push([z.lng + ((z.r * Math.sin(a)) / (111195 * Math.cos((z.lat * Math.PI) / 180))), z.lat + (z.r * Math.cos(a)) / 111195])
  }
  return pts
}
const WORLD: [number, number][] = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]
const shape = (coordinates: [number, number][][]) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates } })
const shapes = (lines: Area[]) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'MultiPolygon' as const, coordinates: lines.map((l) => [l]) } })
const nothing = { type: 'FeatureCollection' as const, features: [] }

function bounds(z: Zone) {
  const dLat = z.r / 111195, dLng = dLat / Math.cos((z.lat * Math.PI) / 180)
  return [[z.lng - dLng, z.lat - dLat], [z.lng + dLng, z.lat + dLat]] as [[number, number], [number, number]]
}

const zoneSources = Object.fromEntries(['outside', 'zone', 'next'].map((id) => [id, { type: 'geojson' as const, data: nothing }]))
const zoneLayers: any[] = [
  { id: 'outside', type: 'fill', source: 'outside', paint: { 'fill-color': '#ff4a1c', 'fill-opacity': 0.16 } },
  { id: 'glow', type: 'line', source: 'zone', paint: { 'line-color': YELLOW, 'line-width': 16, 'line-blur': 14, 'line-opacity': 0.75 } },
  { id: 'edge', type: 'line', source: 'zone', paint: { 'line-color': YELLOW, 'line-width': 3 } },
  { id: 'next', type: 'line', source: 'next', paint: { 'line-color': '#ffffff', 'line-width': 1.5, 'line-dasharray': [3, 3], 'line-opacity': 0.8 } },
]
/** The stock dark map is too faint to read outdoors. */
const bright = (l: any) =>
  l.type === 'line' && l['source-layer'] === 'transportation' ? { ...l, paint: { ...l.paint, 'line-color': '#565b4b' } }
  : l.type === 'symbol' && l.layout?.['text-field'] ? { ...l, paint: { ...l.paint, 'text-color': '#c4c8b7', 'text-halo-color': '#0b0c0a', 'text-halo-width': 1.2 } } : l

/** Starts with just the zone, so it shows at once even on a bad connection. Streets are added underneath when they arrive. */
function makeMap(el: HTMLElement, centre: { lat: number; lng: number }, zoom: number, draw: () => void) {
  const map = new maplibregl.Map({
    container: el, center: [centre.lng, centre.lat], zoom, attributionControl: { compact: true }, pitchWithRotate: false,
    style: { version: 8, sources: zoneSources, layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#0b0c0a' } }, ...zoneLayers] },
  })
  map.touchZoomRotate.disableRotation(); map.dragRotate.disable()
  let stopped = false, retry = 0
  const streets = () => fetch(STYLE).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((s) => {
    if (stopped) return
    map.once('style.load', draw)
    map.setStyle({ ...s, sources: { ...s.sources, ...zoneSources }, layers: [...s.layers.map(bright), ...zoneLayers] }, { diff: false })
  }).catch(() => { if (!stopped) retry = window.setTimeout(streets, 5000) })
  map.once('style.load', () => { draw(); void streets() })
  map.on('remove', () => { stopped = true; clearTimeout(retry) })
  return map
}
/** The zone is a circle, the part of the drawn area inside that circle, or a shape on its way from the first drawing to the final one. */
function drawZone(map: GlMap, z: Zone | null, next: Zone | null, { area, final_area: final, goal }: { area?: Area; final_area?: Area; goal?: Area } = {}) {
  const set = (id: string, d: any) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(d)
  const edges = (c: Zone): Area[] => (!area ? [ring(c)] : (final ? between(area, final, c.p ?? 0) : [clip(area, ring(c))]).filter((a) => a.length).map((a) => [...a, a[0]]))
  const lines = z ? edges(z) : []
  set('outside', lines.length ? shape([WORLD, ...lines]) : nothing); set('zone', lines.length ? shapes(lines) : nothing)
  set('next', goal ? shapes([[...goal, goal[0]]]) : z && next && (final ? (next.p ?? 0) > (z.p ?? 0) : Math.abs(next.r - z.r) > 1) ? shapes(edges(next)) : nothing)
}

function pin(kind: string, label: string) {
  const el = document.createElement('div')
  el.className = `pin ${kind}`
  el.innerHTML = '<i class="wave"></i><svg viewBox="0 0 24 24"><path d="M12 2l8 20-8-5-8 5z"/></svg><b></b>'
  el.querySelector('b')!.textContent = label
  return el
}

export function GameMap({ game, me }: { game: Game; me: Fix | null }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<GlMap | undefined>(undefined), pins = useRef(new Map<string, { m: Marker; kind: string }>())
  const latest = useRef(game)
  latest.current = game
  useEffect(() => {
    const m = makeMap(box.current!, game.zone, 14, () => drawZone(m, latest.current.zone, latest.current.next_zone, latest.current.settings))
    m.fitBounds(bounds(game.zone), { padding: 30, duration: 0 })
    map.current = m
    return () => { m.remove(); pins.current.clear() }
  }, [])
  useEffect(() => drawZone(map.current!, game.zone, game.next_zone, game.settings), [game])
  useEffect(() => {
    const live = new Set<string>()
    const put = (id: string, lat: number, lng: number, kind: string, label: string, turn: number | null) => {
      live.add(id)
      let p = pins.current.get(id)
      if (p && p.kind !== kind) { p.m.remove(); p = undefined }
      if (!p) { p = { kind, m: new maplibregl.Marker({ element: pin(kind, label) }).setLngLat([lng, lat]).addTo(map.current!) }; pins.current.set(id, p) }
      p.m.setLngLat([lng, lat])
      p.m.getElement().querySelector('svg')!.style.transform = `rotate(${turn ?? 0}deg)`
    }
    for (const p of game.players as Player[]) if (p.lat != null && p.lng != null) put(p.id, p.lat, p.lng, `${p.role} ${p.seen}`, p.nickname, null)
    if (me) put('me', me.lat, me.lng, `${game.me.role} self`, 'You', me.heading)
    for (const [id, p] of pins.current) if (!live.has(id)) { p.m.remove(); pins.current.delete(id) }
  }, [game, me])
  return <div class="map-wrap">
    <div class="map" ref={box} />
    <div class="map-buttons">
      <button class="round" aria-label="Show the whole zone" onClick={() => map.current!.fitBounds(bounds(game.zone), { padding: 40 })}><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" /></svg></button>
      <button class="round" aria-label="Show where I am" disabled={!me} onClick={() => me && map.current!.easeTo({ center: [me.lng, me.lat], zoom: 17 })}><svg viewBox="0 0 24 24"><path d="M12 3l6.5 17L12 16l-6.5 4z" /></svg></button>
    </div>
  </div>
}

/**
 * Picks where to play. A circle stays in the middle of the picture and the player moves the map under it.
 * A drawn area is drawn with a finger over the map, and then stays where it is on the ground.
 */
export function ZonePicker({ value, radius, drawn, area, final, twice, onMove, onDraw }: {
  value: { lat: number; lng: number } | null; radius: number; drawn: boolean; area?: Area; final?: Area; /** Asks for a second drawing: where the zone ends. */ twice: boolean
  onMove: (p: { lat: number; lng: number }) => void; onDraw: (a: Area, which: 'area' | 'final') => void
}) {
  const box = useRef<HTMLDivElement>(null), map = useRef<GlMap | undefined>(undefined), now = useRef({ radius, drawn, area, final }), moved = useRef(onMove)
  const last = useRef<{ lat: number; lng: number } | null>(null), path = useRef<[number, number][]>([])
  const [drawing, setDrawing] = useState<'area' | 'final' | null>(null), [ink, setInk] = useState('')
  now.current = { radius, drawn, area, final }; moved.current = onMove
  const draw = () => {
    const m = map.current, { radius: r, drawn: d, area: a, final: f } = now.current
    if (!m) return
    if (d) return drawZone(m, a ? measure(a) : null, f ? { ...measure(f), p: 1 } : null, { area: a, goal: f })
    const c = m.getCenter(); drawZone(m, { lat: c.lat, lng: c.lng, r }, null)
  }
  const fit = (duration: number) => {
    const { radius: r, drawn: d, area: a } = now.current
    if (d && a) map.current!.fitBounds(bounds(measure(a)), { padding: 16, duration })
    else if (!d && last.current) map.current!.fitBounds(bounds({ ...last.current, r }), { padding: 24, duration })
  }
  useEffect(() => {
    const m = makeMap(box.current!, value ?? { lat: 25, lng: 15 }, value ? 14 : 1, () => { if (last.current || value || now.current.drawn) draw() })
    map.current = m
    m.on('move', draw)
    m.on('moveend', (e: any) => {
      const c = m.getCenter()
      if (e.originalEvent) { last.current = { lat: c.lat, lng: c.lng }; moved.current(last.current) }
    })
    if (value) { last.current = value; fit(0) }
    return () => m.remove()
  }, [])
  useEffect(() => {
    if (!value || !map.current) return
    if (last.current?.lat === value.lat && last.current?.lng === value.lng) return
    last.current = value
    map.current.fitBounds(bounds({ ...value, r: now.current.drawn ? 500 : now.current.radius }), { padding: 24, duration: 0 })
  }, [value])
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    if (!drawn) setDrawing(null)
    draw(); fit(200)
  }, [radius, drawn, area])
  useEffect(draw, [final])

  const spot = (e: PointerEvent): [number, number] => { const b = box.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] }
  const down = (e: PointerEvent) => { if (!e.isPrimary) return; (e.currentTarget as Element).setPointerCapture(e.pointerId); path.current = [spot(e)] }
  const move = (e: PointerEvent) => {
    if (!e.isPrimary || !path.current.length) return
    path.current.push(spot(e)); setInk(path.current.map((p) => p.join()).join(' '))
  }
  const up = (e: PointerEvent) => {
    if (!e.isPrimary || !path.current.length) return
    const corners = outline(path.current)
    path.current = []; setInk('')
    if (corners.length < 3) return // a tap, not a drawing
    const which = drawing!
    setDrawing(null)
    onDraw(corners.map((p) => { const { lng, lat } = map.current!.unproject(p); return [+lng.toFixed(6), +lat.toFixed(6)] }), which)
  }
  return <><div class="picker">
    <div class="map" ref={box} />
    {!drawn && <span class="cross" aria-hidden="true" />}
    {drawing && <svg class="ink" aria-label="Drawing area" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { path.current = []; setInk('') }}><polygon points={ink} /></svg>}
  </div>
  {drawn && (drawing ? <div class="pair pen"><b>{drawing === 'final' ? 'Drag around the final area' : 'Drag around the starting area'}</b><button class="plain" onClick={() => setDrawing(null)}>Cancel</button></div>
    : !area ? <button class="main" onClick={() => setDrawing('area')}>{twice ? '1. Draw the starting area' : 'Draw your area'}</button>
    : twice && !final ? <><button class="main" onClick={() => setDrawing('final')}>2. Draw the final area</button><button class="plain" onClick={() => setDrawing('area')}>Redraw start</button></>
    : <div class="pair"><button class="plain" onClick={() => setDrawing('area')}>Redraw start</button>{twice && <button class="plain" onClick={() => setDrawing('final')}>Redraw final</button>}</div>)}
  </>
}
