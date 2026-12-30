import { useEffect, useRef } from 'preact/hooks'
import * as maplibregl from 'maplibre-gl'
import type { Map as GlMap, Marker, GeoJSONSource } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Game, Player, Zone } from './api'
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
function drawZone(map: GlMap, z: Zone, next: Zone | null) {
  const set = (id: string, d: any) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(d)
  set('outside', shape([WORLD, ring(z)])); set('zone', shape([ring(z)]))
  set('next', next && Math.abs(next.r - z.r) > 1 ? shape([ring(next)]) : nothing)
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
    const m = makeMap(box.current!, game.zone, 14, () => drawZone(m, latest.current.zone, latest.current.next_zone))
    m.fitBounds(bounds(game.zone), { padding: 30, duration: 0 })
    map.current = m
    return () => { m.remove(); pins.current.clear() }
  }, [])
  useEffect(() => drawZone(map.current!, game.zone, game.next_zone), [game])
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

/** The zone stays in the middle of the picture; the player moves the map under it. */
export function ZonePicker({ value, radius, onMove }: { value: { lat: number; lng: number } | null; radius: number; onMove: (p: { lat: number; lng: number }) => void }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<GlMap | undefined>(undefined), size = useRef(radius), moved = useRef(onMove)
  const last = useRef<{ lat: number; lng: number } | null>(null)
  size.current = radius; moved.current = onMove
  const draw = () => { const m = map.current; if (!m) return; const c = m.getCenter(); drawZone(m, { lat: c.lat, lng: c.lng, r: size.current }, null) }
  useEffect(() => {
    const m = makeMap(box.current!, value ?? { lat: 25, lng: 15 }, value ? 14 : 1, () => { if (last.current || value) draw() })
    if (value) m.fitBounds(bounds({ ...value, r: radius }), { padding: 24, duration: 0 })
    m.on('move', draw)
    m.on('moveend', (e: any) => {
      const c = m.getCenter()
      if (e.originalEvent) { last.current = { lat: c.lat, lng: c.lng }; moved.current(last.current) }
    })
    map.current = m
    return () => m.remove()
  }, [])
  useEffect(() => {
    if (!value || !map.current) return
    if (last.current?.lat === value.lat && last.current?.lng === value.lng) return
    last.current = value
    map.current.fitBounds(bounds({ ...value, r: size.current }), { padding: 24, duration: 0 })
  }, [value])
  useEffect(() => {
    const m = map.current; if (!m || !last.current) return
    m.fitBounds(bounds({ ...last.current, r: radius }), { padding: 24, duration: 200 })
  }, [radius])
  return <div class="picker"><div class="map" ref={box} /><span class="cross" aria-hidden="true" /></div>
}
