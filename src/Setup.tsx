import { useEffect, useState } from 'preact/hooks'
import { call, type Game, type Settings } from './api'
import { locateOnce } from './geo'
import { ZonePicker } from './map'
import { defaults, describe, groups, metres, RADII, tidy, type Field } from './settings'
import { Problem, useAction } from './ui'

function Stops({ label, hint, stops, value, format, onChange }: { label: string; hint?: string; stops: number[]; value: number; format: (n: number) => string; onChange: (n: number) => void }) {
  const at = stops.reduce((b, s, i) => (Math.abs(s - value) < Math.abs(stops[b] - value) ? i : b), 0)
  return <label class="field stops"><span>{label}<output>{format(value)}</output></span>
    <input type="range" aria-label={label} min={0} max={stops.length - 1} step={1} value={at} aria-valuetext={format(value)} style={{ '--at': `${(at / (stops.length - 1)) * 100}%` }} onInput={(e) => onChange(stops[+e.currentTarget.value])} />
    {hint && <small>{hint}</small>}</label>
}
function Control({ f, s, set }: { f: Field; s: Settings; set: (k: string, v: any) => void }) {
  if (f.kind === 'steps') return <Stops label={f.label} hint={f.hint} stops={f.stops} value={Number(s[f.key])} format={f.format} onChange={(v) => set(f.key, v)} />
  if (f.kind === 'switch') return <label class="field toggle"><span>{f.label}</span><input type="checkbox" role="switch" checked={!!s[f.key]} onChange={(e) => set(f.key, e.currentTarget.checked)} /></label>
  return <fieldset class="field"><legend>{f.label}</legend><div class="choices">
    {f.options.map(([v, text]) => <label key={v}><input type="radio" name={f.key} checked={s[f.key] === v} onChange={() => set(f.key, v)} /><span>{text}</span></label>)}
  </div></fieldset>
}

/** Creates a game, or edits one that hasn't started. */
export function Setup({ game, onDone, back }: { game?: Game; onDone: (g: Game) => void; back: () => void }) {
  const [name, setName] = useState(game?.name ?? ''), [s, setS] = useState<Settings>(game?.settings ?? defaults)
  const [spot, setSpot] = useState<{ lat: number; lng: number } | null>(game ? { lat: game.lat, lng: game.lng } : null)
  const { busy, error, run, setError } = useAction()
  const find = () => run(async () => { const f = await locateOnce(); setSpot({ lat: f.lat, lng: f.lng }) })
  useEffect(() => { if (!game) void find() }, [])
  const set = (k: string, v: any) => setS((o) => tidy({ ...o, [k]: v }))
  const save = () => {
    if (!spot) { setError('Move the map to where you’ll play.'); return }
    run(async () => {
      const args = { p_name: name, p_settings: s, p_lat: spot.lat, p_lng: spot.lng }
      onDone(game ? await call<Game>('update_game', { p_game: game.id, ...args }) : await call<Game>('create_game', args))
    })
  }
  return <main class="page setup">
    <header class="bar"><button class="text" onClick={back}>Back</button><h1>{game ? 'Game settings' : 'New game'}</h1></header>
    <label>Game name<input maxLength={40} placeholder="Friday night" value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
    <section class="group"><h2>Where you play</h2>
      <ZonePicker value={spot} radius={Number(s.radius_m)} onMove={setSpot} />
      <button class="plain" onClick={find} disabled={busy}>{busy && !spot ? 'Finding you' : 'Use my location'}</button>
      <Stops label="Zone size" hint="Distance from the middle to the edge" stops={RADII} value={Number(s.radius_m)} format={metres} onChange={(v) => set('radius_m', v)} />
    </section>
    {groups.map((g) => <section class="group" key={g.title}><h2>{g.title}</h2>
      {g.fields.filter((f) => !f.when || f.when(s)).map((f) => <Control key={f.key} f={f} s={s} set={set} />)}</section>)}
    <footer class="stick"><Problem>{error}</Problem><button class="main" onClick={save} disabled={busy}>{game ? 'Save settings' : 'Create game'}</button></footer>
  </main>
}

export const Rules = ({ s }: { s: Settings }) => <dl class="rules">
  <div><dt>Zone size</dt><dd>{metres(Number(s.radius_m))}</dd></div>
  {groups.flatMap((g) => g.fields).filter((f) => !f.when || f.when(s)).map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{describe(f, s)}</dd></div>)}
</dl>
