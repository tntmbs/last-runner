import { createClient } from '@supabase/supabase-js'
import type { Area } from './area'

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY)
export const SITE_URL: string = import.meta.env.VITE_SITE_URL

export type Role = 'runner' | 'hunter' | 'out'
export type Settings = { area?: Area; final_area?: Area; [key: string]: number | string | boolean | Area | undefined }
export interface Zone { lat: number; lng: number; r: number; /** How far the shrink has got, 0 to 1. */ p?: number }
export interface Player {
  id: string; nickname: string; role: Role; picked: 'runner' | 'hunter'; left: boolean; online: boolean; gps: boolean
  catches: number; metres: number; caught_at: string | null
  lat?: number; lng?: number; at?: string; seen?: 'live' | 'ping' | 'outside'
}
export interface GameEvent { id: number; at: string; kind: string; who: string | null; by: string | null }
export interface Game {
  now: string; id: string; code: string; name: string; host: string; status: 'lobby' | 'headstart' | 'active' | 'ended'
  settings: Settings; lat: number; lng: number
  started_at: string | null; release_at: string | null; ends_at: string | null; ended_at: string | null; next_ping_at: string | null
  winner: 'hunters' | 'runners' | 'nobody' | null; winners: string[]
  zone: Zone; next_zone: Zone | null
  me: { id: string; role: Role; outside_since: string | null; catch_code: string | null; code_locked_until: string | null }
  claim_on_me: { id: number; by: string; at: string; by_runner: boolean } | null
  my_claim: { id: number; who: string; status: 'pending' | 'accepted' | 'denied' | 'cancelled' | 'expired' } | null
  players: Player[]; events: GameEvent[]; error?: string
}
export interface GameSummary { id: string; code: string; name: string; status: Game['status']; host: boolean; players: number; winner: string | null; won: boolean }

export class Offline extends Error {}

export async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (!error) return data as T
  // Rule messages come from the database with code P0001; anything without a code never reached it.
  if (!error.code) throw new Offline('No connection. Check your internet and try again.')
  if (error.code === 'P0001') throw new Error(error.message)
  console.error(error)
  throw new Error(import.meta.env.DEV ? error.message : 'Something went wrong. Please try again.')
}
