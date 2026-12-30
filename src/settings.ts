import type { Settings } from './api'

export const metres = (m: number) => (m >= 1000 ? `${+(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`)
export const ground = (m2: number) => (m2 < 10000 ? `${Math.round(m2 / 100) * 100} m²` : `${+(m2 / 1e6).toPrecision(2)} km²`)
export const span = (s: number) => (s === 0 ? 'None' : s < 60 ? `${s} sec` : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} sec` : `${s / 60} min`)
const mins = (m: number) => (m === 0 ? 'Right away' : m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`)
const plain = String

type Base = { /** Only for a circle, not for drawn areas. */ circle?: boolean; key: string; label: string; hint?: string; when?: (s: Settings) => boolean }
export type Field = Base & ({ kind: 'steps'; stops: number[]; format: (n: number) => string; typed?: { min: number; max: number; empty?: string } } | { kind: 'choice'; options: [string, string][] } | { kind: 'switch' })

export const defaults: Settings = {
  radius_m: 500, final_radius_m: 40, shrink: 'steps', shrink_steps: 4, shrink_start_min: 5, shrink_end_min: 45, move_centre: true,
  outside: 'reveal', outside_grace_s: 30, max_players: 20, hunters: 'half', hunter_count: 1, roles: 'random', head_start_s: 120,
  duration_min: 60, ping_every_s: 180, ping_visible_s: 30, ping_hunters: false, runners_see_runners: false,
  caught: 'hunter', catch_check: 'confirm', win: 'last_runner',
}

/** For the number of players. */
export const NO_LIMIT = 0
const MOST = 100000
const shrinks = (s: Settings) => s.shrink !== 'off'
export const RADII = [50, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000]

export const groups: { title: string; fields: Field[] }[] = [
  { title: 'Zone', fields: [
    { key: 'shrink', label: 'Shrinking', kind: 'choice', options: [['steps', 'In steps'], ['smooth', 'Non-stop'], ['off', 'Off']] },
    { key: 'shrink_steps', label: 'Number of steps', kind: 'steps', stops: [1, 2, 3, 4, 5, 6, 8, 10, 12], format: plain, when: (s) => s.shrink === 'steps' },
    { key: 'final_radius_m', circle: true, label: 'Final size', hint: 'Distance from the middle to the edge', kind: 'steps', stops: [10, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 1000], format: metres, when: shrinks },
    { key: 'shrink_start_min', label: 'Starts shrinking after', kind: 'steps', stops: [0, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120], format: mins, when: shrinks },
    { key: 'shrink_end_min', label: 'Reaches final size after', kind: 'steps', stops: [3, 5, 10, 15, 20, 25, 30, 45, 60, 90, 120, 180, 240, 360, 480], format: mins, when: shrinks },
    { key: 'move_centre', circle: true, label: 'Zone drifts to a random spot', kind: 'switch', when: shrinks },
    { key: 'outside', label: 'Runner stays outside the zone', kind: 'choice', options: [['reveal', 'Shown live'], ['caught', 'Caught'], ['none', 'Nothing']] },
    { key: 'outside_grace_s', label: 'Time to get back in', kind: 'steps', stops: [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300], format: span, when: (s) => s.outside !== 'none' },
  ] },
  { title: 'Players', fields: [
    { key: 'max_players', label: 'Most players allowed', kind: 'steps', stops: [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 75, 100, 200, NO_LIMIT], format: (n) => (n === NO_LIMIT ? 'Unlimited' : plain(n)), typed: { min: 2, max: MOST, empty: 'Unlimited' } },
    { key: 'roles', label: 'Who hunts first', kind: 'choice', options: [['random', 'Random'], ['pick', 'Host picks']] },
    { key: 'hunters', label: 'Hunters at the start', kind: 'choice', options: [['half', 'Half the group'], ['count', 'Exact number']], when: (s) => s.roles === 'random' },
    { key: 'hunter_count', label: 'Number of hunters', kind: 'steps', stops: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 50, 100], format: plain, typed: { min: 1, max: MOST }, when: (s) => s.roles === 'random' && s.hunters === 'count' },
  ] },
  { title: 'Time', fields: [
    { key: 'head_start_s', label: 'Head start for runners', kind: 'steps', stops: [0, 15, 30, 60, 90, 120, 180, 300, 420, 600, 900, 1200, 1800, 3600], format: span },
    { key: 'duration_min', label: 'Longest game', hint: 'Counted after the head start', kind: 'steps', stops: [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480], format: mins },
  ] },
  { title: 'Pings', fields: [
    { key: 'ping_every_s', label: 'Runners pinged every', kind: 'steps', stops: [15, 30, 45, 60, 90, 120, 180, 240, 300, 420, 600, 900, 1200, 1800, 3600], format: span },
    { key: 'ping_visible_s', label: 'Ping stays on the map for', kind: 'steps', stops: [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300], format: span },
    { key: 'ping_hunters', label: 'Ping hunters to runners too', kind: 'switch' },
    { key: 'runners_see_runners', label: 'Runners see each other', kind: 'switch' },
  ] },
  { title: 'Catching and winning', fields: [
    { key: 'caught', label: 'A caught runner', kind: 'choice', options: [['hunter', 'Becomes a hunter'], ['out', 'Is out']] },
    { key: 'catch_check', label: 'Proving a catch', kind: 'choice', options: [['confirm', 'Both confirm'], ['code', 'Runner’s code'], ['instant', 'Trust hunters']] },
    { key: 'win', label: 'The game ends', kind: 'choice', options: [['last_runner', 'One runner left'], ['survivors', 'Time runs out']] },
  ] },
]

/** Keeps times that depend on each other sensible; the database applies the same limits. */
export function tidy(s: Settings): Settings {
  const n = { ...s } as Record<string, any>
  n.final_radius_m = Math.min(n.final_radius_m, n.radius_m)
  n.ping_visible_s = Math.min(n.ping_visible_s, n.ping_every_s)
  n.shrink_start_min = Math.min(n.shrink_start_min, n.duration_min - 1)
  n.shrink_end_min = Math.max(n.shrink_start_min + 1, Math.min(n.shrink_end_min, n.duration_min))
  return n
}

export function describe(f: Field, s: Settings): string {
  const v = s[f.key]
  if (f.kind === 'switch') return v ? 'Yes' : 'No'
  if (f.kind === 'choice') return f.options.find((o) => o[0] === v)?.[1] ?? String(v)
  return f.format(Number(v))
}
