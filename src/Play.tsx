import { useEffect, useRef, useState } from 'preact/hooks'
import { call, type Game, type GameEvent } from './api'
import { alertPlayer, askToNotify } from './alerts'
import { isApp, keepAwake, LOCATION_OFF, openSettings, type Fix } from './geo'
import { GameMap } from './map'
import { Rules } from './Setup'
import { clock, Problem, Sheet, useAction } from './ui'

const when = (s: string | null) => (s ? new Date(s).getTime() : 0)

function tell(e: GameEvent, g: Game): string | null {
  switch (e.kind) {
    case 'released': return g.me.role === 'hunter' ? 'Go! The hunt is on.' : 'The hunters are coming.'
    case 'ping': return g.me.role === 'runner' ? 'You were just pinged. Move!' : 'Ping! Runners are on the map.'
    case 'caught': return e.by ? `${e.by} caught ${e.who}` : `${e.who} was caught`
    case 'zone': return `${e.who} stayed outside the zone and is caught`
    case 'gave_up': return `${e.who} was caught`
    case 'left': return `${e.who} left the game`
    case 'host_runner': return `The host made ${e.who} a runner`
    case 'host_hunter': return `The host made ${e.who} a hunter`
    case 'host_out': return `The host took ${e.who} out`
    default: return null
  }
}

export function Play({ game, onGame, fix, problem, offline, skew, leave }: {
  game: Game; onGame: (g: Game) => void; fix: Fix | null; problem: string; offline: boolean; skew: number; leave: () => Promise<void>
}) {
  const [, tick] = useState(0), [sheet, setSheet] = useState<'catch' | 'caught' | 'players' | 'rules' | 'leave' | 'end' | null>(null)
  const [target, setTarget] = useState(''), [code, setCode] = useState(''), [toast, setToast] = useState('')
  const { busy, error, run, setError } = useAction()
  const now = Date.now() + skew, { me } = game, host = game.host === me.id, g = { p_game: game.id }
  const runners = game.players.filter((p) => p.role === 'runner' && !p.left), hunters = game.players.filter((p) => p.role === 'hunter' && !p.left), hunting = game.status === 'active'

  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t) }, [])
  useEffect(keepAwake, [])
  // Android shows one permission question at a time, so wait until the location one is answered.
  const located = !!(fix || problem)
  useEffect(() => { if (located) void askToNotify() }, [located])

  const claimed = game.claim_on_me ? `${game.claim_on_me.by} says ${game.claim_on_me.by_runner ? 'you caught them' : 'they caught you'}` : ''
  const lastEvent = useRef(game.events.at(-1)?.id ?? 0), role = useRef(me.role), was = useRef({ outside: false, claim: 0, mine: game.my_claim?.status }), hide = useRef(0)
  const say = (m: string) => { setToast(m); clearTimeout(hide.current); hide.current = window.setTimeout(() => setToast(''), 5000) }
  useEffect(() => {
    const fresh = game.events.filter((e) => e.id > lastEvent.current)
    lastEvent.current = game.events.at(-1)?.id ?? lastEvent.current
    let said = ''
    for (const e of fresh) said = tell(e, game) ?? said
    if (role.current !== me.role) {
      said = me.role === 'hunter' ? 'You’re a hunter now. Go get them.' : me.role === 'out' ? 'You’re out. You can still watch.' : 'You’re a runner now. Go!'
      role.current = me.role; setSheet(null)
    }
    if (said) { say(said); alertPlayer(fresh.some((e) => e.kind === 'ping') && me.role === 'runner' ? 'danger' : 'ping', said) }
    if (me.outside_since && !was.current.outside) alertPlayer('danger', 'You’re outside the zone. Get back in!')
    if (game.claim_on_me && was.current.claim !== game.claim_on_me.id) alertPlayer('danger', claimed)
    if (was.current.mine === 'pending' && game.my_claim?.status === 'denied') say(`${game.my_claim.who} said no, so it doesn’t count`)
    if (was.current.mine === 'pending' && game.my_claim?.status === 'expired') say(`${game.my_claim.who} didn’t answer, so it doesn’t count`)
    was.current = { outside: !!me.outside_since, claim: game.claim_on_me?.id ?? was.current.claim, mine: game.my_claim?.status }
  }, [game])

  const act = (fn: string, args: object = {}) => run(async () => {
    const r = await call<Game>(fn, { ...g, ...args }); onGame(r)
    if (r.error) throw new Error(r.error)
    setSheet(null); setTarget(''); setCode('')
  })
  const open = (s: typeof sheet) => { setError(''); setSheet(s) }
  const check = game.settings.catch_check, grace = Number(game.settings.outside_grace_s) * 1000
  const outsideLeft = me.outside_since ? when(me.outside_since) + grace - now : 0
  const outsideWarn = game.settings.outside === 'none' || me.role !== 'runner' ? 'Get back inside'
    : game.settings.outside === 'caught' ? `You’re caught in ${clock(outsideLeft)}`
    : outsideLeft > 0 ? `Everyone sees you in ${clock(outsideLeft)}` : 'Everyone can see you'

  return <main class={`play ${me.role} ${me.outside_since ? 'is-outside' : ''}`}>
    <GameMap game={game} me={fix} />
    <div class="hud">
      <div class="top">
        <span class={`badge ${me.role}`}>{me.role === 'hunter' ? 'Hunter' : me.role === 'runner' ? 'Runner' : 'Out'}</span>
        <div class="count-down">
          <span>{hunting ? 'Next ping' : me.role === 'hunter' ? 'Released in' : 'Hunters released in'}</span>
          <strong>{clock(when(game.next_ping_at) - now)}</strong>
        </div>
        <button class="badge open" onClick={() => open('players')}>{runners.length} running</button>
      </div>
      <p class="time">{hunting ? `Game ends in ${clock(when(game.ends_at) - now)}` : me.role === 'hunter' ? 'Give the runners time to get away' : 'Get away and stay in the zone'}</p>
      {me.outside_since && hunting && <div class="alarm" role="alert"><b>Outside the zone</b><span>{outsideWarn}</span></div>}
      {(offline || problem) && <div class="alarm soft" role="status">{offline ? 'No connection. Trying again.' : problem}{isApp && !offline && problem === LOCATION_OFF && <button class="plain solid" onClick={openSettings}>Open settings</button>}</div>}
      {toast && <div class="toast" role="status">{toast}</div>}
    </div>
    <div class="deck">
      {me.catch_code && <p class="my-code">Your catch code <b>{me.catch_code}</b><small>Show it only when you’re tagged</small></p>}
      {game.my_claim?.status === 'pending' && <p class="note">Waiting for {game.my_claim.who} to confirm</p>}
      {me.role === 'hunter' && <button class="main" disabled={!hunting || game.my_claim?.status === 'pending'} onClick={() => open('catch')}>I caught someone</button>}
      {me.role === 'runner' && <button class="plain solid" disabled={check === 'confirm' && !hunting} onClick={() => open('caught')}>I’ve been caught</button>}
      {!isApp && <small class="aside">Keep this page open with the screen on</small>}
    </div>

    {game.claim_on_me && <Sheet title={claimed}>
      <p>{game.claim_on_me.by_runner ? 'Did you tag them?' : 'Did they tag you?'} It only counts if you both confirm.</p><Problem>{error}</Problem>
      <div class="pair"><button class="plain" disabled={busy} onClick={() => act('answer_catch', { p_claim: game.claim_on_me!.id, p_yes: false })}>{game.claim_on_me.by_runner ? 'No, I didn’t' : 'No, they didn’t'}</button>
        <button class="main" disabled={busy} onClick={() => act('answer_catch', { p_claim: game.claim_on_me!.id, p_yes: true })}>{game.claim_on_me.by_runner ? 'Yes, I caught them' : 'Yes, I’m caught'}</button></div></Sheet>}
    {sheet === 'catch' && <Sheet title="Who did you catch?" onClose={() => setSheet(null)}>
      <div class="choices tall">{runners.map((p) => <label key={p.id}><input type="radio" name="who" checked={target === p.id} onChange={() => setTarget(p.id)} /><span>{p.nickname}</span></label>)}</div>
      {check === 'code' && <label>Code on their screen<input class="digits" inputMode="numeric" maxLength={4} value={code} onInput={(e) => setCode(e.currentTarget.value.replace(/\D/g, ''))} /></label>}
      <Problem>{error}</Problem>
      <button class="main" disabled={busy || !target || (check === 'code' && code.length < 4)} onClick={() => act('claim_catch', { p_runner: target, p_code: check === 'code' ? code : null })}>{check === 'confirm' ? 'Ask them to confirm' : 'Catch'}</button></Sheet>}
    {sheet === 'caught' && check === 'confirm' && <Sheet title="Who caught you?" onClose={() => setSheet(null)}>
      <div class="choices tall">{hunters.map((p) => <label key={p.id}><input type="radio" name="by" checked={target === p.id} onChange={() => setTarget(p.id)} /><span>{p.nickname}</span></label>)}</div>
      <p>It counts once they confirm it.</p><Problem>{error}</Problem>
      <button class="main" disabled={busy || !hunters.some((p) => p.id === target)} onClick={() => act('give_up', { p_hunter: target })}>Ask them to confirm</button></Sheet>}
    {sheet === 'caught' && check !== 'confirm' && <Sheet title="Have you been caught?" onClose={() => setSheet(null)}>
      <p>{game.settings.caught === 'hunter' ? 'You’ll join the hunters straight away.' : 'You’ll be out of the game.'}</p><Problem>{error}</Problem>
      <div class="pair"><button class="plain" onClick={() => setSheet(null)}>Keep running</button><button class="main" disabled={busy} onClick={() => act('give_up')}>Yes, I’m caught</button></div></Sheet>}
    {sheet === 'players' && <Sheet title="Players" onClose={() => setSheet(null)}>
      <ul class="people">{game.players.map((p) => <li key={p.id} class={p.left ? 'gone' : ''}>
        <span class={`dot ${p.online && p.gps ? 'on' : ''}`} /><b>{p.nickname}</b>
        <small>{p.left ? 'Left' : !p.online ? 'Phone not connected' : !p.gps ? 'No location' : p.catches ? `${p.catches} caught` : ''}</small>
        {host && !p.left ? <select aria-label={`Role of ${p.nickname}`} value={p.role} disabled={busy} onChange={(e) => act('pick_role', { p_player: p.id, p_role: e.currentTarget.value })}><option value="runner">Runner</option><option value="hunter">Hunter</option><option value="out">Out</option></select>
          : <span class={`role ${p.role}`}>{{ runner: 'Runner', hunter: 'Hunter', out: 'Out' }[p.role]}</span>}
      </li>)}</ul><Problem>{error}</Problem>
      <button class="plain" onClick={() => open('rules')}>See the rules</button>
      <div class="pair"><button class="text quiet" onClick={() => open('leave')}>Leave game</button>{host && <button class="text quiet" onClick={() => open('end')}>End game for everyone</button>}</div></Sheet>}
    {sheet === 'rules' && <Sheet title="Rules for this game" onClose={() => setSheet(null)}><Rules s={game.settings} /></Sheet>}
    {sheet === 'leave' && <Sheet title="Leave this game?" onClose={() => setSheet(null)}><p>You can’t come back once you leave.</p><Problem>{error}</Problem>
      <div class="pair"><button class="plain" onClick={() => setSheet(null)}>Stay</button><button class="danger" disabled={busy} onClick={() => run(leave)}>Leave game</button></div></Sheet>}
    {sheet === 'end' && <Sheet title="End the game for everyone?" onClose={() => setSheet(null)}><p>Nobody wins.</p><Problem>{error}</Problem>
      <div class="pair"><button class="plain" onClick={() => setSheet(null)}>Keep playing</button><button class="danger" disabled={busy} onClick={() => act('end_game')}>End game</button></div></Sheet>}
  </main>
}
