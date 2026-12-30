import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
// @ts-ignore plain JS helper
import { openDb, rpc } from '../dev/pg.mjs'

let db: any, u: string[] = [], T = 0
const at = async (sec: number) => { T = sec; await db.query(`select set_config('test.now', $1, false)`, [new Date(Date.UTC(2027, 0, 1) + sec * 1000).toISOString()]) }
const C = { lat: 32.08, lng: 34.78 }
const north = (m: number) => ({ p_lat: C.lat + m / 111195, p_lng: C.lng, p_acc: 5 })
const call = (i: number, fn: string, a = {}) => rpc(db, u[i], fn, a)

beforeAll(async () => {
  db = await openDb()
  await db.exec(`create or replace function app.clock() returns timestamptz language sql stable as $$ select current_setting('test.now')::timestamptz $$`)
}, 60000)
beforeEach(async () => {
  await db.exec('delete from auth.users')
  await at(0)
  u = []
  for (let i = 0; i < 6; i++) u.push((await db.query(`insert into auth.users(email, raw_user_meta_data) values ($1, $2) returning id`, [`p${i}@x`, JSON.stringify({ nickname: 'P' + i })])).rows[0].id)
})

const base = { roles: 'pick', head_start_s: 60, ping_every_s: 60, ping_visible_s: 20, move_centre: false, duration_min: 30, shrink: 'off' }
// player 0 hosts and hunts; everyone else runs
async function game(n: number, s: object = {}, start = true) {
  const g = await call(0, 'create_game', { p_name: 'Test', p_settings: { ...base, ...s }, p_lat: C.lat, p_lng: C.lng })
  const t0 = T
  for (let i = 1; i < n; i++) { await at(t0 + i / 100); await call(i, 'join_game', { p_code: g.code.toLowerCase() }) }
  await at(t0)
  await call(0, 'pick_role', { p_game: g.id, p_player: u[0], p_role: 'hunter' })
  if (start) await call(0, 'start_game', { p_game: g.id })
  return g.id as string
}
const sync = (i: number, g: string, pos = {}) => call(i, 'sync', { p_game: g, ...pos })
const seen = (v: any, i: number) => v.players.find((p: any) => p.id === u[i])

describe('settings', () => {
  it('clamps hostile values and fills defaults', async () => {
    const g = await call(0, 'create_game', { p_name: '', p_settings: { radius_m: -5, final_radius_m: 1e12, ping_every_s: 'x', win: 'cheat', duration_min: 5, shrink_start_min: 400, max_players: 1.6 }, p_lat: 1, p_lng: 1 })
    expect(g.settings).toMatchObject({ radius_m: 50, final_radius_m: 50, ping_every_s: 180, win: 'last_runner', duration_min: 5, shrink_start_min: 4, shrink_end_min: 5, max_players: 2 })
    expect(g.name).toBe("P0's game")
  })
  it('accepts settings that are not an object', async () => {
    expect((await call(0, 'create_game', { p_name: 'a', p_settings: [1], p_lat: 1, p_lng: 1 })).settings.radius_m).toBe(500)
  })
  it('takes any number of players, or no limit', async () => {
    const most = async (n: unknown) => (await call(0, 'create_game', { p_name: 'a', p_settings: { max_players: n }, p_lat: 1, p_lng: 1 })).settings.max_players
    expect([await most(137), await most(0), await most(1), await most(-4), await most(undefined)]).toEqual([137, 0, 2, 0, 20])
    await game(6, { max_players: 0 })
  })
  it('refuses a bad centre', async () => { await expect(call(0, 'create_game', { p_name: 'a', p_settings: {}, p_lat: 200, p_lng: 1 })).rejects.toThrow(/map/) })
})

describe('access', () => {
  it('refuses signed-out callers, outsiders, and direct table reads', async () => {
    const g = await game(3)
    await expect(rpc(db, null, 'my_games')).rejects.toThrow(/permission/)
    await expect(sync(5, g)).rejects.toThrow(/not in this game/)
    await expect(db.transaction(async (tx: any) => { await tx.exec('set local role authenticated'); await tx.query('select * from app.players') })).rejects.toThrow(/permission/)
  })
  it('keeps host controls for the host', async () => {
    const g = await game(3, {}, false)
    for (const [fn, a] of [['start_game', {}], ['end_game', {}], ['rematch', {}], ['kick_player', { p_player: u[0] }], ['pick_role', { p_player: u[1], p_role: 'hunter' }], ['update_game', { p_name: 'x', p_settings: {}, p_lat: 1, p_lng: 1 }]] as const)
      await expect(call(1, fn, { p_game: g, ...a })).rejects.toThrow(/Only the host/)
  })
  it('fills up, and closes once started', async () => {
    const g = await call(0, 'create_game', { p_name: 'a', p_settings: { ...base, max_players: 2 }, p_lat: 1, p_lng: 1 })
    await call(1, 'join_game', { p_code: g.code })
    await expect(call(2, 'join_game', { p_code: g.code })).rejects.toThrow(/full/)
    await call(0, 'pick_role', { p_game: g.id, p_player: u[0], p_role: 'hunter' }); await call(0, 'start_game', { p_game: g.id })
    await expect(call(2, 'join_game', { p_code: g.code })).rejects.toThrow(/started/)
    expect((await call(1, 'join_game', { p_code: g.code })).status).toBe('headstart')
    await expect(call(2, 'join_game', { p_code: 'NOPE1' })).rejects.toThrow(/No game/)
  })
})

describe('roles', () => {
  it('splits half and half at random, or uses an exact number', async () => {
    for (const [s, n, h] of [[{ hunters: 'half' }, 5, 2], [{ hunters: 'count', hunter_count: 40 }, 4, 3], [{ hunters: 'count', hunter_count: 1 }, 6, 1]] as const) {
      const g = await game(n, { ...s, roles: 'random' })
      expect((await sync(0, g)).players.filter((p: any) => p.role === 'hunter').length).toBe(h)
    }
  })
  it('needs both roles when the host picks', async () => {
    const g = await game(2, {}, false)
    await call(0, 'pick_role', { p_game: g, p_player: u[0], p_role: 'runner' })
    await expect(call(0, 'start_game', { p_game: g })).rejects.toThrow(/at least one hunter/)
  })
})

describe('pings and hiding', () => {
  it('shows runners only during a ping, at the pinged spot', async () => {
    const g = await game(3)
    await sync(1, g, north(100)); await sync(2, g, north(50)); await sync(0, g, north(0))
    let h = await sync(0, g)
    expect(h.status).toBe('headstart'); expect(seen(h, 1).lat).toBeUndefined()
    await at(60)
    h = await sync(0, g)
    expect(h.status).toBe('active'); expect(seen(h, 1)).toMatchObject({ seen: 'ping' }); expect(seen(h, 1).lat).toBeCloseTo(north(100).p_lat, 6)
    await at(65); await sync(1, g, north(200))
    expect(seen(await sync(0, g), 1).lat).toBeCloseTo(north(100).p_lat, 6)
    await at(81)
    h = await sync(0, g)
    expect(JSON.stringify(h.players)).not.toContain('"lat"')
    const r = await sync(1, g)
    expect(JSON.stringify(r.players)).not.toContain('"lat"')
  })
  it('catches up with a single ping after silence', async () => {
    const g = await game(3); await sync(1, g, north(10)); await at(60 + 60 * 7 + 5)
    const h = await sync(0, g)
    expect(h.events.filter((e: any) => e.kind === 'ping').length).toBe(1)
    expect(new Date(h.next_ping_at).getTime()).toBe(Date.UTC(2027, 0, 1) + 540000)
  })
  it('can ping hunters and let runners see each other', async () => {
    const g = await game(3, { ping_hunters: true, runners_see_runners: true })
    await sync(0, g, north(5)); await sync(2, g, north(9)); await at(60)
    const r = await sync(1, g)
    expect(seen(r, 0).seen).toBe('ping'); expect(seen(r, 2).seen).toBe('live')
  })
})

describe('catching', () => {
  it('confirm: runner says yes and becomes a hunter; last runner wins', async () => {
    const g = await game(3); await at(61)
    await expect(call(1, 'claim_catch', { p_game: g, p_runner: u[2] })).rejects.toThrow(/Only hunters/)
    await call(0, 'claim_catch', { p_game: g, p_runner: u[1] })
    const r = await sync(1, g); expect(r.claim_on_me.by).toBe('P0')
    await call(1, 'answer_catch', { p_game: g, p_claim: r.claim_on_me.id, p_yes: true })
    const v = await sync(0, g)
    expect(seen(v, 1).role).toBe('hunter'); expect(seen(v, 0).catches).toBe(1)
    expect(v).toMatchObject({ status: 'ended', winner: 'runners', winners: [u[2]] })
    expect((await db.query('select count(*)::int n from app.players where lat is not null')).rows[0].n).toBe(0)
  })
  it('confirm: silence never counts, a no is respected', async () => {
    const g = await game(4); await at(61)
    await call(0, 'claim_catch', { p_game: g, p_runner: u[1] })
    let r = await sync(1, g)
    await call(1, 'answer_catch', { p_game: g, p_claim: r.claim_on_me.id, p_yes: false })
    expect((await sync(0, g)).my_claim.status).toBe('denied')
    await expect(call(0, 'claim_catch', { p_game: g, p_runner: u[1] })).rejects.toThrow(/said no/)
    await call(0, 'claim_catch', { p_game: g, p_runner: u[2] }); await at(180)
    let v = await sync(0, g); expect(seen(v, 2).role).toBe('runner'); expect(v.my_claim.status).toBe('pending')
    await at(182); v = await sync(0, g); expect(seen(v, 2).role).toBe('runner'); expect(v.my_claim.status).toBe('expired')
    expect((await sync(2, g)).claim_on_me).toBeNull(); await call(0, 'claim_catch', { p_game: g, p_runner: u[2] })
  })
  it('confirm: a runner can report it, and the hunter has to agree', async () => {
    const g = await game(4); await at(61)
    await expect(call(1, 'give_up', { p_game: g })).rejects.toThrow(/Choose the hunter/); await expect(call(1, 'give_up', { p_game: g, p_hunter: u[2] })).rejects.toThrow(/Choose the hunter/)
    await call(1, 'give_up', { p_game: g, p_hunter: u[0] }); let v = await sync(0, g)
    expect(seen(v, 1).role).toBe('runner'); expect(v.claim_on_me).toMatchObject({ by: 'P1', by_runner: true }); expect((await sync(1, g)).claim_on_me).toBeNull()
    await call(1, 'answer_catch', { p_game: g, p_claim: v.claim_on_me.id, p_yes: true }); expect(seen(await sync(0, g), 1).role).toBe('runner') // not their own report
    await call(0, 'answer_catch', { p_game: g, p_claim: v.claim_on_me.id, p_yes: false }); expect((await sync(1, g)).my_claim.status).toBe('denied')
    await call(1, 'give_up', { p_game: g, p_hunter: u[0] }); v = await sync(0, g)
    await call(0, 'answer_catch', { p_game: g, p_claim: v.claim_on_me.id, p_yes: true }); v = await sync(0, g)
    expect(seen(v, 1).role).toBe('hunter'); expect(seen(v, 0).catches).toBe(1)
  })
  it('confirm: both reporting it is enough, in either order', async () => {
    const g = await game(5); await at(61)
    await call(1, 'give_up', { p_game: g, p_hunter: u[0] }); expect(seen(await call(0, 'claim_catch', { p_game: g, p_runner: u[1] }), 1).role).toBe('hunter')
    await call(0, 'claim_catch', { p_game: g, p_runner: u[2] }); expect((await call(2, 'give_up', { p_game: g, p_hunter: u[0] })).me.role).toBe('hunter')
  })
  it('only the claimed runner can answer', async () => {
    const g = await game(4); await at(61); await call(0, 'claim_catch', { p_game: g, p_runner: u[1] })
    const id = (await sync(1, g)).claim_on_me.id
    await call(2, 'answer_catch', { p_game: g, p_claim: id, p_yes: true })
    expect(seen(await sync(0, g), 1).role).toBe('runner')
  })
  it('code: right code catches, three wrong ones lock', async () => {
    const g = await game(4, { catch_check: 'code', caught: 'out' }); await at(61)
    const code = (await sync(1, g)).me.catch_code; expect(code).toMatch(/^\d{4}$/)
    expect((await sync(0, g)).me.catch_code).toBeNull()
    const bad = String((+code + 1) % 10000).padStart(4, '0')
    for (let i = 0; i < 3; i++) expect((await call(0, 'claim_catch', { p_game: g, p_runner: u[1], p_code: bad })).error).toMatch(/Wrong/)
    expect((await call(0, 'claim_catch', { p_game: g, p_runner: u[1], p_code: code })).error).toMatch(/Too many/)
    await at(125)
    expect(seen(await call(0, 'claim_catch', { p_game: g, p_runner: u[1], p_code: code }), 1).role).toBe('out')
  })
})

describe('zone', () => {
  it('shrinks in steps to the final size', async () => {
    const g = await game(3, { shrink: 'steps', shrink_steps: 2, shrink_start_min: 0, shrink_end_min: 10, radius_m: 500, final_radius_m: 100 })
    const r = async (min: number) => { await at(60 + min * 60); const v = await sync(0, g); return [Math.round(v.zone.r), Math.round(v.next_zone.r)] }
    expect(await r(0)).toEqual([500, 300]); expect(await r(2.5)).toEqual([500, 300]); expect(await r(3.75)).toEqual([400, 300])
    expect(await r(5)).toEqual([300, 100]); expect(await r(10)).toEqual([100, 100]); expect(await r(20)).toEqual([100, 100])
  })
  it('keeps the final circle inside the first one', async () => {
    const g = await game(3, { shrink: 'smooth', move_centre: true, radius_m: 1000, final_radius_m: 50, shrink_start_min: 0, shrink_end_min: 10 })
    await at(60 + 600); const z = (await sync(0, g)).zone
    const d = Math.hypot((z.lat - C.lat) * 111195, (z.lng - C.lng) * 111195 * Math.cos(C.lat * Math.PI / 180))
    expect(z.r).toBeCloseTo(50); expect(d + 50).toBeLessThan(1000)
  })
  it('reveals a runner who stays outside, and hides them once back', async () => {
    const g = await game(3, { outside_grace_s: 30 }); await at(60); await sync(1, g, north(700)); await at(85)
    expect(seen(await sync(0, g), 1).seen).toBeUndefined()
    expect((await sync(1, g)).me.outside_since).toBeTruthy()
    await at(91); expect(seen(await sync(0, g), 1).seen).toBe('outside')
    await sync(1, g, north(100)); expect(seen(await sync(0, g), 1).seen).toBeUndefined()
  })
  it('can catch a runner who stays outside', async () => {
    const g = await game(4, { outside: 'caught', outside_grace_s: 30 }); await at(60); await sync(1, g, north(700)); await at(91)
    expect(seen(await sync(0, g), 1).role).toBe('hunter')
  })
})

describe('ending', () => {
  it('a two-player game does not end at once; the timer ends it', async () => {
    const g = await game(2); await at(61); expect((await sync(0, g)).status).toBe('active')
    await at(60 + 1800); expect(await sync(0, g)).toMatchObject({ status: 'ended', winner: 'runners', winners: [u[1]] })
  })
  it('hunters win when everyone is caught', async () => {
    const g = await game(3, { win: 'survivors', catch_check: 'code' }); await at(61)
    await call(1, 'give_up', { p_game: g }); expect((await sync(0, g)).status).toBe('active')
    await call(2, 'give_up', { p_game: g }); expect((await sync(0, g))).toMatchObject({ status: 'ended', winner: 'hunters' })
  })
  it('leaving hands over the host, and the host can referee and rematch', async () => {
    const g = await game(4); await at(61)
    await call(0, 'pick_role', { p_game: g, p_player: u[1], p_role: 'hunter' })
    await call(0, 'leave_game', { p_game: g })
    let v = await sync(1, g); expect(v.host).toBe(u[1]); expect(v.status).toBe('active')
    v = await call(1, 'kick_player', { p_game: g, p_player: u[2] }); expect(v.status).toBe('ended')
    v = await call(1, 'rematch', { p_game: g }); expect(v.status).toBe('lobby'); expect(v.players.length).toBe(2)
  })
  it('deletes an account and keeps the game going for others', async () => {
    const g = await game(3, {}, false); await call(0, 'delete_account')
    expect((await sync(1, g)).host).toBe(u[1])
  })
})

describe('drawn area', () => {
  // an L: 400 m wide and tall, with the top right quarter missing
  const L = [[0, 0], [400, 0], [400, 200], [200, 200], [200, 400], [0, 400]]
  const deg = ([x, y]: number[]) => [C.lng + x / (111195 * Math.cos((C.lat * Math.PI) / 180)), C.lat + y / 111195]
  const pos = (x: number, y: number) => { const [p_lng, p_lat] = deg([x, y]); return { p_lat, p_lng, p_acc: 5 } }
  const area = L.map(deg)
  it('makes the circle around it the first zone', async () => {
    const v = await call(0, 'create_game', { p_name: 'a', p_settings: { area, radius_m: 9000 }, p_lat: 0, p_lng: 0 })
    expect(v.settings.area).toHaveLength(6); expect(v.settings.radius_m).toBeGreaterThan(282); expect(v.settings.radius_m).toBeLessThan(286)
    expect((v.lat - C.lat) * 111195).toBeCloseTo(200, 0)
  })
  it('counts the missing corner as outside, even inside the circle', async () => {
    const g = await game(3, { area, outside: 'reveal', outside_grace_s: 10, ping_every_s: 600 })
    await at(100); await sync(1, g, pos(100, 100)); await sync(2, g, pos(300, 300))
    expect((await sync(1, g)).me.outside_since).toBeNull(); expect((await sync(2, g)).me.outside_since).not.toBeNull()
    await sync(2, g, pos(203, 300)); expect((await sync(2, g)).me.outside_since).toBeNull() // within GPS accuracy of the edge
  })
  it('ends inside the drawn area, with room for the last circle', async () => {
    for (const move_centre of [true, false]) for (let i = 0; i < 8; i++) {
      const g = await game(3, { area, shrink: 'smooth', shrink_start_min: 0, shrink_end_min: 10, final_radius_m: 40, move_centre })
      await at(T + 60 + 900); const z = (await sync(1, g)).zone, x = (z.lng - C.lng) * 111195 * Math.cos((C.lat * Math.PI) / 180), y = (z.lat - C.lat) * 111195
      expect(z.r).toBeCloseTo(40); expect(Math.min(x, y)).toBeGreaterThan(39); expect(Math.min(Math.max(x, y), 400)).toBeLessThan(361)
      expect(Math.min(x, y)).toBeLessThan(201 - 27)
      await call(0, 'end_game', { p_game: g })
    }
  })
  // a square of 100 m in the bottom right arm, with the same number of corners as the L
  const F = [[250, 50], [350, 50], [350, 150], [300, 150], [250, 150], [250, 100]], final_area = F.map(deg)
  it('shrinks from the first drawing to the second', async () => {
    const g = await game(3, { area, final_area, shrink: 'smooth', shrink_start_min: 0, shrink_end_min: 10, outside: 'reveal', ping_every_s: 600 })
    const out = async (x: number, y: number) => { await sync(1, g, pos(x, y)); return (await sync(1, g)).me.outside_since !== null }
    await at(61); expect(await out(50, 350)).toBe(false); expect(await out(300, 100)).toBe(false); expect(await out(300, 300)).toBe(true)
    await at(60 + 300); let v = await sync(1, g); expect(v.zone.p).toBeCloseTo(0.5); expect(v.next_zone.p).toBe(1)
    expect(await out(50, 350)).toBe(true); expect(await out(300, 100)).toBe(false)
    await at(60 + 700); v = await sync(1, g); expect(v.zone.p).toBe(1); expect((v.zone.lng - C.lng) * 111195 * Math.cos((C.lat * Math.PI) / 180)).toBeCloseTo(300, 0); expect((v.zone.lat - C.lat) * 111195).toBeCloseTo(100, 0)
    expect(v.zone.r).toBeGreaterThan(70); expect(v.zone.r).toBeLessThan(74)
    expect(await out(260, 60)).toBe(false); expect(await out(240, 100)).toBe(true); expect(await out(100, 100)).toBe(true) // 10 m is over the 5 m accuracy
  })
  it('checks the final drawing', async () => {
    const make = (f: unknown, more = {}) => call(0, 'create_game', { p_name: 'a', p_settings: { area, final_area: f, ...more }, p_lat: 1, p_lng: 1 })
    expect((await make(final_area)).settings.final_area).toHaveLength(6)
    expect((await make(final_area, { shrink: 'off' })).settings.final_area).toBeUndefined()
    expect((await make(undefined)).settings.final_area).toBeUndefined()
    await expect(make(final_area.slice(1))).rejects.toThrow(/final area again/); await expect(make('x')).rejects.toThrow(/final area again/)
    await expect(make(F.map(([x, y]) => deg([x, y + 200])))).rejects.toThrow(/inside the starting/)
    await expect(make(F.map(([x, y]) => deg([300 + x / 100, 100 + y / 100])))).rejects.toThrow(/too small/)
  })
  it('can be changed back to a circle', async () => {
    const g = await game(2, { area }, false)
    const v = await call(0, 'update_game', { p_game: g, p_name: 'x', p_settings: { ...base, radius_m: 300 }, p_lat: C.lat, p_lng: C.lng })
    expect(v.settings.area).toBeUndefined(); expect(v.settings.radius_m).toBe(300)
    await call(0, 'start_game', { p_game: g }); await at(100); await sync(1, g, north(250)); expect((await sync(1, g)).me.outside_since).toBeNull()
  })
  it('refuses nonsense, specks and countries', async () => {
    const make = (a: unknown) => call(0, 'create_game', { p_name: 'a', p_settings: { area: a }, p_lat: 1, p_lng: 1 })
    for (const bad of [[], [[1, 1], [2, 2]], [[1, 1], ['x', 2], [3, 3]], [1, 2, 3], [[1e300, 1], [2, 2], [3, 3]], Array(201).fill([1, 1])]) await expect(make(bad)).rejects.toThrow(/again/)
    await expect(make([[0, 0], [10, 0], [10, 10]].map(deg))).rejects.toThrow(/too small/)
    await expect(make([[30, 30], [35, 30], [35, 35]])).rejects.toThrow(/too big/)
  })
})
