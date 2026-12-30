import { call, type Game } from './api'
import { metres } from './settings'
import { clock, Problem, useAction } from './ui'

export function Results({ game, onGame, leave }: { game: Game; onGame: (g: Game) => void; leave: () => Promise<void> }) {
  const { busy, error, run } = useAction()
  const host = game.host === game.me.id, won = game.winners.includes(game.me.id)
  const names = game.players.filter((p) => game.winners.includes(p.id)).map((p) => p.nickname)
  const start = new Date(game.release_at!).getTime(), end = new Date(game.ended_at!).getTime()
  const lasted = (at: string | null) => clock(Math.max(0, (at ? new Date(at).getTime() : end) - start))
  const title = game.winner === 'nobody' ? 'Game over' : game.winner === 'hunters' ? 'Hunters win' : names.length === 1 ? `${names[0]} wins` : 'Runners win'
  const order = [...game.players].sort((a, b) => +game.winners.includes(b.id) - +game.winners.includes(a.id) || b.catches - a.catches || (b.caught_at ?? '').localeCompare(a.caught_at ?? ''))
  return <main class="page results">
    <header class={won ? 'won' : ''}><p>{won ? 'You did it' : game.name}</p><h1>{title}</h1></header>
    <table><thead><tr><th>Player</th><th>Ran for</th><th>Caught</th><th>Moved</th></tr></thead>
      <tbody>{order.map((p) => <tr key={p.id} class={game.winners.includes(p.id) ? 'winner' : ''}><td>{p.nickname}</td><td>{p.role === 'runner' || p.caught_at ? lasted(p.caught_at) : 'Hunter'}</td><td>{p.catches}</td><td>{metres(p.metres)}</td></tr>)}</tbody></table>
    <footer class="stick"><Problem>{error}</Problem>
      {host ? <button class="main" disabled={busy} onClick={() => run(async () => onGame(await call<Game>('rematch', { p_game: game.id })))}>Play again</button> : <p class="waiting">The host can start another round here</p>}
      <div class="pair"><button class="text" onClick={() => (location.hash = '#/')}>Home</button><button class="text quiet" disabled={busy} onClick={() => run(leave)}>Leave group</button></div></footer>
  </main>
}
