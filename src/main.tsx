import '@fontsource/barlow-condensed/700.css'
import '@fontsource/barlow-condensed/800-italic.css'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/600.css'
import './style.css'
import type { Session } from '@supabase/supabase-js'
import { render } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { call, Offline, SITE_URL, supabase, type Game, type GameSummary } from './api'
import { Account, Auth, NewPassword, Ring } from './Auth'
import { follow, isApp, onReturn, type Fix } from './geo'
import { Lobby } from './Lobby'
import { Play } from './Play'
import { Results } from './Results'
import { Scan } from './Scan'
import { Setup } from './Setup'
import { Problem, Share, useAction } from './ui'
import { Update } from './Update'

const path = () => (location.hash.startsWith('#/') ? location.hash.slice(2) : '').split('/')
const go = (p: string) => { location.hash = `#/${p}` }

function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined), [resetting, setResetting] = useState(false)
  const [route, setRoute] = useState(path()), [me, setMe] = useState<{ id: string; nickname: string } | null>(null)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((event, s) => { if (event === 'PASSWORD_RECOVERY') setResetting(true); setSession(s) })
    const f = () => { setRoute(path()); scrollTo(0, 0) }
    addEventListener('hashchange', f)
    return () => { data.subscription.unsubscribe(); removeEventListener('hashchange', f) }
  }, [])
  const uid = session?.user.id
  useEffect(() => { setMe(null); if (uid) call<{ id: string; nickname: string }>('my_profile').then(setMe).catch(() => setMe({ id: uid, nickname: session!.user.user_metadata.nickname ?? 'Player' })) }, [uid])

  const [page, arg] = route
  if (session === undefined) return <Loading />
  if (resetting) return <NewPassword done={() => { setResetting(false); go('') }} />
  if (!session) return <Auth joining={page === 'join' && arg ? arg.toUpperCase() : null} />
  if (page === 'game' && arg) return <GameScreen key={arg} id={arg} />
  if (page === 'join' && arg) return <Join code={arg} />
  if (page === 'new') return <Setup onDone={(g) => go(`game/${g.id}`)} back={() => go('')} />
  if (page === 'account' && me) return <Account nickname={me.nickname} onNickname={(nickname) => setMe({ ...me, nickname })} back={() => go('')} />
  return <Home nickname={me?.nickname ?? ''} />
}

const Loading = () => <main class="loading"><div role="status" aria-label="Loading"><Ring /></div></main>

function Join({ code }: { code: string }) {
  const { error, run } = useAction()
  useEffect(() => { void run(async () => { const g = await call<Game>('join_game', { p_code: code }); location.replace(`#/game/${g.id}`) }) }, [code])
  return error ? <main class="page"><h1>Can’t join {code.toUpperCase()}</h1><Problem>{error}</Problem><button class="main" onClick={() => go('')}>Go home</button></main> : <Loading />
}

const state = { lobby: 'Waiting to start', headstart: 'Starting', active: 'Being played', ended: 'Finished' }
function Home({ nickname }: { nickname: string }) {
  const [code, setCode] = useState(''), [games, setGames] = useState<GameSummary[]>(), [scanning, setScanning] = useState(false)
  const { busy, error, run } = useAction()
  useEffect(() => { void run(async () => setGames(await call<GameSummary[]>('my_games'))) }, [])
  return <main class="page home">
    <header class="bar"><span class="logo"><Ring />Last Runner</span><button class="text" onClick={() => go('account')}>{nickname || 'Account'}</button></header>
    <Update />
    <button class="main big" onClick={() => go('new')}>Create a game</button>
    <form class="join" onSubmit={(e) => { e.preventDefault(); if (code.length === 5) go(`join/${code}`) }}>
      <label>Join with a code<input class="code" maxLength={5} autocapitalize="characters" autocomplete="off" spellcheck={false} placeholder="ABCDE" value={code} onInput={(e) => setCode(e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /></label>
      <button class="plain" disabled={code.length < 5}>Join</button>
    </form>
    <button class="plain scan" onClick={() => setScanning(true)}>Scan QR code</button>
    {scanning && <Scan onCode={(c) => go(`join/${c}`)} onClose={() => setScanning(false)} />}
    <Problem>{error}</Problem>
    {!!games?.length && <section class="group"><h2>Your games</h2><ul class="games">{games.map((g) => <li key={g.id}><a href={`#/game/${g.id}`}><b>{g.name}</b><span>{g.status === 'ended' && g.won ? 'You won' : state[g.status]}, {g.players} {g.players === 1 ? 'player' : 'players'}</span></a></li>)}</ul></section>}
    {games && !games.length && !busy && <ol class="how"><li><b>Pick a zone</b>Choose where you play, how big it is and how fast it shrinks.</li><li><b>Invite friends</b>Send the link or let them scan the code.</li><li><b>Run or hunt</b>Runners are pinged every few minutes. Get caught and you become a hunter.</li></ol>}
    {isApp && <section class="site"><div><b>Last Runner website</b><a href={SITE_URL} target="_blank" rel="noopener">{SITE_URL.replace(/^https:\/\/|\/$/g, '')}</a></div><Share text="Play Last Runner with me, a real-life chase on the map." url={SITE_URL}>Share</Share></section>}
  </main>
}

function GameScreen({ id }: { id: string }) {
  const [game, setGame] = useState<Game | null>(null), [offline, setOffline] = useState(false), [gone, setGone] = useState('')
  const [fix, setFix] = useState<Fix | null>(null), [problem, setProblem] = useState('')
  const skew = useRef(0), latest = useRef<Fix | null>(null), last = useRef(0), busy = useRef(false), newest = useRef('')
  // Answers can arrive out of order; never go back to an older one.
  const take = useCallback((g: Game) => { if (g.now < newest.current) return; newest.current = g.now; skew.current = new Date(g.now).getTime() - Date.now(); setGame(g) }, [])
  const sync = useCallback(async () => {
    if (busy.current) return
    busy.current = true; last.current = Date.now()
    const p = latest.current && Date.now() - latest.current.at < 30000 ? latest.current : null
    try {
      take(await Promise.race([call<Game>('sync', { p_game: id, p_lat: p?.lat ?? null, p_lng: p?.lng ?? null, p_acc: p?.acc ?? null }),
        new Promise<never>((_, no) => setTimeout(() => no(new Offline()), 12000))]))
      setOffline(false)
    } catch (e) { if (/not in this game/.test((e as Error).message)) setGone('You’re not in this game any more.'); else setOffline(true) } finally { busy.current = false }
  }, [id])
  const playing = game?.status === 'headstart' || game?.status === 'active'
  useEffect(() => {
    if (gone) return
    void sync()
    const t = setInterval(sync, 3000), off = onReturn(sync)
    return () => { clearInterval(t); off() }
  }, [sync, gone])
  // Location is followed only while a game is being played.
  useEffect(() => {
    if (!playing || gone) return
    const stop = follow((f) => { latest.current = f; setFix(f); setProblem(''); if (Date.now() - last.current > 2500) void sync() }, setProblem)
    return () => { stop(); latest.current = null; setFix(null) }
  }, [playing, gone, sync])
  const leave = async () => { await call('leave_game', { p_game: id }); go('') }

  if (gone) return <main class="page"><h1>Game closed</h1><p>{gone}</p><button class="main" onClick={() => go('')}>Go home</button></main>
  if (!game) return offline ? <main class="page"><h1>No connection</h1><p>Trying again. Check your internet.</p><button class="plain" onClick={() => go('')}>Go home</button></main> : <Loading />
  if (game.status === 'lobby') return <Lobby game={game} onGame={take} leave={leave} />
  if (game.status === 'ended') return <Results game={game} onGame={take} leave={leave} />
  return <Play game={game} onGame={take} fix={fix} problem={problem} offline={offline} skew={skew.current} leave={leave} />
}

render(<App />, document.getElementById('app')!)
