import { useEffect, useRef, useState } from 'preact/hooks'
import { call, type Game, type Settings } from './api'
import { measure } from './area'
import { locateOnce } from './geo'
import { ZonePicker } from './map'
import { defaults, describe, ground, groups, metres, NO_LIMIT, RADII, tidy, type Field } from './settings'
import { Problem, useAction } from './ui'

type StopsProps = { label: string; hint?: string; stops: number[]; value: number; format: (n: number) => string; onChange: (n: number) => void; typed?: { min: number; max: number; empty?: string } }
/** A slider over sensible values. With `typed`, any number can be written as well; leaving it empty means `empty`. */
function Stops({ label, hint, stops, value, format, onChange, typed }: StopsProps) {
  const exact = stops.indexOf(value), at = exact >= 0 ? exact : stops.reduce((b, s, i) => (s && Math.abs(s - value) < Math.abs(stops[b] - value) ? i : b), 0)
  const write = (e: { currentTarget: HTMLInputElement }) => {
    const box = e.currentTarget, n = Math.round(Number(box.value))
    const next = box.value === '' ? (typed!.empty && !box.validity.badInput ? NO_LIMIT : value) : Math.min(typed!.max, Math.max(typed!.min, n))
    box.value = next === NO_LIMIT ? '' : String(next)
    onChange(next)
  }
  return <div class="field stops"><span>{label}{typed
    ? <input class="typed" type="number" inputMode="numeric" aria-label={`${label}, type a number`} min={typed.min} max={typed.max} placeholder={typed.empty} value={value === NO_LIMIT ? '' : value} onChange={write} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    : <output>{format(value)}</output>}</span>
    <input type="range" aria-label={label} min={0} max={stops.length - 1} step={1} value={at} aria-valuetext={format(value)} style={{ '--at': `${(at / (stops.length - 1)) * 100}%` }} onInput={(e) => onChange(stops[+e.currentTarget.value])} />
    {hint && <small>{hint}</small>}</div>
}
function Control({ f, s, set }: { f: Field; s: Settings; set: (k: string, v: any) => void }) {
  if (f.kind === 'steps') return <Stops label={f.label} hint={f.hint} stops={f.stops} value={Number(s[f.key])} format={f.format} typed={f.typed} onChange={(v) => set(f.key, v)} />
  if (f.kind === 'switch') return <label class="field toggle"><span>{f.label}</span><input type="checkbox" role="switch" checked={!!s[f.key]} onChange={(e) => set(f.key, e.currentTarget.checked)} /></label>
  return <fieldset class="field"><legend>{f.label}</legend><div class="choices">
    {f.options.map(([v, text]) => <label key={v}><input type="radio" name={f.key} checked={s[f.key] === v} onChange={() => set(f.key, v)} /><span>{text}</span></label>)}
  </div></fieldset>
}

/** Creates a game, or edits one that hasn't started. */
export function Setup({ game, onDone, back }: { game?: Game; onDone: (g: Game) => void; back: () => void }) {
  const [name, setName] = useState(game?.name ?? ''), [s, setS] = useState<Settings>(game?.settings ?? defaults)
  const [spot, setSpot] = useState<{ lat: number; lng: number } | null>(game ? { lat: game.lat, lng: game.lng } : null)
  const [drawn, setDrawn] = useState(!!game?.settings.area), circle = useRef(game?.settings.area ? Number(defaults.radius_m) : Number(s.radius_m))
  const { busy, error, run, setError } = useAction()
  const find = () => run(async () => { const f = await locateOnce(); setSpot({ lat: f.lat, lng: f.lng }) })
  useEffect(() => { if (!game) void find() }, [])
  const set = (k: string, v: any) => setS((o) => tidy({ ...o, [k]: v }))
  const useCircle = () => { setDrawn(false); setS(({ area, ...o }) => tidy({ ...o, radius_m: circle.current })) }
  const useDrawing = () => { if (!s.area) circle.current = Number(s.radius_m); setDrawn(true) }
  const onDraw = (area: NonNullable<Settings['area']>) => {
    const { r, size } = measure(area)
    if (size < 1000 || r > 10000) { setError(size < 1000 ? 'That area is too small. Zoom in or draw a bigger one.' : 'That area is too big. Draw a smaller one.'); return }
    setError(''); setS((o) => tidy({ ...o, area, radius_m: r }))
  }
  const save = () => {
    if (drawn && !s.area) { setError('Draw your area on the map first.'); return }
    if (!spot && !drawn) { setError('Move the map to where you’ll play.'); return }
    run(async () => {
      const args = { p_name: name, p_settings: s, p_lat: spot?.lat ?? 0, p_lng: spot?.lng ?? 0 }
      onDone(game ? await call<Game>('update_game', { p_game: game.id, ...args }) : await call<Game>('create_game', args))
    })
  }
  return <main class="page setup">
    <header class="bar"><button class="text" onClick={back}>Back</button><h1>{game ? 'Game settings' : 'New game'}</h1></header>
    <label>Game name<input maxLength={40} placeholder="Friday night" value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
    <section class="group"><h2>Where you play</h2>
      <div class="choices">
        <label><input type="radio" name="area" checked={!drawn} onChange={useCircle} /><span>Circle</span></label>
        <label><input type="radio" name="area" checked={drawn} onChange={useDrawing} /><span>Draw it</span></label>
      </div>
      <ZonePicker value={spot} radius={Number(s.radius_m)} drawn={drawn} area={s.area} onMove={setSpot} onDraw={onDraw} />
      <button class="plain" onClick={find} disabled={busy}>{busy && !spot ? 'Finding you' : 'Use my location'}</button>
      {drawn ? <p class="note">{s.area ? `Your area is about ${ground(measure(s.area).size)}. The zone shrinks inside it.` : 'Move the map to your area, then draw around it.'}</p>
        : <Stops label="Zone size" hint="Distance from the middle to the edge" stops={RADII} value={Number(s.radius_m)} format={metres} onChange={(v) => set('radius_m', v)} />}
    </section>
    {groups.map((g) => <section class="group" key={g.title}><h2>{g.title}</h2>
      {g.fields.filter((f) => !f.when || f.when(s)).map((f) => <Control key={f.key} f={f} s={s} set={set} />)}</section>)}
    <footer class="stick"><Problem>{error}</Problem><button class="main" onClick={save} disabled={busy}>{game ? 'Save settings' : 'Create game'}</button></footer>
  </main>
}

export const Rules = ({ s }: { s: Settings }) => <dl class="rules">
  <div><dt>{s.area ? 'Drawn area' : 'Zone size'}</dt><dd>{s.area ? ground(measure(s.area).size) : metres(Number(s.radius_m))}</dd></div>
  {groups.flatMap((g) => g.fields).filter((f) => !f.when || f.when(s)).map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{describe(f, s)}</dd></div>)}
</dl>
