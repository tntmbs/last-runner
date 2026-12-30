import { useEffect, useRef, useState } from 'preact/hooks'
import { call, type Game, type Settings } from './api'
import { type Area, measure, pair, trim } from './area'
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
  const [drawn, setDrawn] = useState(!!game?.settings.area), circle = useRef(game?.settings.area ? { radius_m: defaults.radius_m, final_radius_m: defaults.final_radius_m } : { radius_m: s.radius_m, final_radius_m: s.final_radius_m })
  const twice = s.shrink !== 'off'
  const { busy, error, run, setError } = useAction()
  const find = () => run(async () => { const f = await locateOnce(); setSpot({ lat: f.lat, lng: f.lng }) })
  useEffect(() => { if (!game) void find() }, [])
  const set = (k: string, v: any) => setS((o) => tidy({ ...o, [k]: v }))
  const useCircle = () => { setDrawn(false); setS(({ area, final_area, ...o }) => tidy({ ...o, ...circle.current })) }
  const useDrawing = () => { if (!s.area) circle.current = { radius_m: s.radius_m, final_radius_m: s.final_radius_m }; setDrawn(true) }
  const onDraw = (area: Area, which: 'area' | 'final') => {
    if (which === 'final') {
      const final_area = trim(area, s.area!)
      if (!final_area || measure(final_area).size < 300) { setError(final_area ? 'That final area is too small. Zoom in or draw a bigger one.' : 'Draw the final area inside the starting area.'); return }
      setError(''); setS((o) => ({ ...o, final_area })); return
    }
    const { r, size } = measure(area)
    if (size < 1000 || r > 10000) { setError(size < 1000 ? 'That area is too small. Zoom in or draw a bigger one.' : 'That area is too big. Draw a smaller one.'); return }
    setError(''); setS(({ final_area: f, ...o }) => { const final_area = f && trim(f, area); return tidy({ ...o, area, radius_m: r, ...(final_area && measure(final_area).size >= 300 ? { final_area } : {}) }) }) // keeps the final area if it still fits
  }
  const save = () => {
    if (drawn && !s.area) { setError(twice ? 'Draw the starting area on the map first.' : 'Draw your area on the map first.'); return }
    if (drawn && twice && !s.final_area) { setError('Now draw the final area, where the zone ends.'); return }
    if (!spot && !drawn) { setError('Move the map to where you’ll play.'); return }
    run(async () => {
      const { final_area, ...rest } = s, [area, final] = drawn && twice ? pair(s.area!, final_area!) : [s.area]
      const args = { p_name: name, p_settings: { ...rest, area, final_area: final }, p_lat: spot?.lat ?? 0, p_lng: spot?.lng ?? 0 }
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
      <ZonePicker value={spot} radius={Number(s.radius_m)} drawn={drawn} area={s.area} final={twice ? s.final_area : undefined} twice={twice} onMove={setSpot} onDraw={onDraw} />
      <button class="plain" onClick={find} disabled={busy}>{busy && !spot ? 'Finding you' : 'Use my location'}</button>
      {drawn ? <p class="note">{!s.area ? 'Move the map to your area, then draw around it.' : !twice ? `Your area is about ${ground(measure(s.area).size)}.` : !s.final_area ? `The game starts with about ${ground(measure(s.area).size)}. Now draw where the zone ends.` : `The zone shrinks from about ${ground(measure(s.area).size)} to ${ground(measure(s.final_area).size)}, the dashed line.`}</p>
        : <Stops label="Zone size" hint="Distance from the middle to the edge" stops={RADII} value={Number(s.radius_m)} format={metres} onChange={(v) => set('radius_m', v)} />}
    </section>
    {groups.map((g) => <section class="group" key={g.title}><h2>{g.title}</h2>
      {g.fields.filter((f) => (!f.when || f.when(s)) && !(drawn && f.circle)).map((f) => <Control key={f.key} f={f} s={s} set={set} />)}</section>)}
    <footer class="stick"><Problem>{error}</Problem><button class="main" onClick={save} disabled={busy}>{game ? 'Save settings' : 'Create game'}</button></footer>
  </main>
}

export const Rules = ({ s }: { s: Settings }) => <dl class="rules">
  <div><dt>{s.area ? 'Drawn area' : 'Zone size'}</dt><dd>{s.area ? ground(measure(s.area).size) : metres(Number(s.radius_m))}</dd></div>
  {s.final_area && <div><dt>Final area</dt><dd>{ground(measure(s.final_area).size)}</dd></div>}
  {groups.flatMap((g) => g.fields).filter((f) => (!f.when || f.when(s)) && !(s.final_area && f.circle)).map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{describe(f, s)}</dd></div>)}
</dl>
