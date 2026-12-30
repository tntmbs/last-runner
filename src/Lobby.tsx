import QRCode from 'qrcode'
import { useEffect, useState } from 'preact/hooks'
import { call, SITE_URL, type Game } from './api'
import { Rules, Setup } from './Setup'
import { Problem, Sheet, useAction } from './ui'

export function Lobby({ game, onGame, leave }: { game: Game; onGame: (g: Game) => void; leave: () => Promise<void> }) {
  const [editing, setEditing] = useState(false), [rules, setRules] = useState(false), [qr, setQr] = useState(''), [copied, setCopied] = useState(false)
  const { busy, error, run } = useAction()
  const link = `${SITE_URL}#/join/${game.code}`, host = game.host === game.me.id, picking = game.settings.roles === 'pick'
  useEffect(() => { QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: '#0b0c0a', light: '#efff1f' } }).then(setQr) }, [link])
  const share = async () => {
    const text = `Join my Last Runner game "${game.name}". Code: ${game.code}`
    if (navigator.share) { try { await navigator.share({ title: 'Last Runner', text, url: link }) } catch { /* closed the share menu */ } return }
    await navigator.clipboard.writeText(`${text}\n${link}`); setCopied(true); setTimeout(() => setCopied(false), 2000)
  }
  if (editing) return <Setup game={game} onDone={(g) => { onGame(g); setEditing(false) }} back={() => setEditing(false)} />
  return <main class="page">
    <header class="bar"><button class="text" onClick={() => (location.hash = '#/')}>Back</button><h1>{game.name}</h1></header>
    <section class="invite">
      {qr && <img src={qr} alt={`QR code to join game ${game.code}`} width={132} height={132} />}
      <div><span>Game code</span><strong class="code">{game.code}</strong><button class="plain" onClick={() => run(share)}>{copied ? 'Copied' : 'Invite friends'}</button></div>
    </section>
    <section class="group"><h2>Players <span class="count">{game.players.length}{game.settings.max_players ? ` of ${game.settings.max_players}` : ''}</span></h2>
      <ul class="people">{game.players.map((p) => <li key={p.id}>
        <span class={`dot ${p.online ? 'on' : ''}`} title={p.online ? 'Here' : 'Away'} /><b>{p.nickname}</b>{p.id === game.host && <em>Host</em>}
        {picking && (host
          ? <button class={`role ${p.picked}`} disabled={busy} aria-label={`${p.nickname} is a ${p.picked}. Switch`} onClick={() => run(async () => onGame(await call<Game>('pick_role', { p_game: game.id, p_player: p.id, p_role: p.picked === 'hunter' ? 'runner' : 'hunter' })))}>{p.picked === 'hunter' ? 'Hunter' : 'Runner'}</button>
          : <span class={`role ${p.picked}`}>{p.picked === 'hunter' ? 'Hunter' : 'Runner'}</span>)}
        {host && p.id !== game.me.id && <button class="text quiet" disabled={busy} onClick={() => run(async () => onGame(await call<Game>('kick_player', { p_game: game.id, p_player: p.id })))}>Remove</button>}
      </li>)}</ul>
      {!picking && <p class="aside">Hunters are drawn at random when the game starts.</p>}
    </section>
    <div class="pair"><button class="plain" onClick={() => setRules(true)}>See the rules</button>{host && <button class="plain" onClick={() => setEditing(true)}>Change settings</button>}</div>
    <button class="text quiet" disabled={busy} onClick={() => run(leave)}>Leave game</button>
    <footer class="stick"><Problem>{error}</Problem>
      <p class="aside">Watch for traffic, stay off private property, and never chase anyone who isn’t playing.</p>
      {host ? <button class="main" disabled={busy || game.players.length < 2} onClick={() => run(async () => onGame(await call<Game>('start_game', { p_game: game.id })))}>{game.players.length < 2 ? 'Waiting for players' : 'Start game'}</button>
        : <p class="waiting" role="status">Waiting for the host to start</p>}
    </footer>
    {rules && <Sheet title="Rules for this game" onClose={() => setRules(false)}><Rules s={game.settings} /></Sheet>}
  </main>
}
