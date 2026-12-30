// A local Postgres (PGlite) with just enough of Supabase's setup to load the real schema.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

export async function openDb(dir) {
  const db = new PGlite(dir)
  await db.exec(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname='anon') then create role anon; create role authenticated; end if;
    end $$;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text unique, password text, raw_user_meta_data jsonb default '{}');
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
  `)
  await db.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'))
  return db
}

// Calls a public function the way the Supabase API would: as the "authenticated" role.
export async function rpc(db, uid, fn, args = {}) {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('bad function')
  const keys = Object.keys(args)
  if (keys.some((k) => !/^[a-z_]+$/.test(k))) throw new Error('bad argument')
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? ''])
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`)
    const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ')
    const { rows } = await tx.query(`select public.${fn}(${list}) as r`, keys.map((k) => (args[k] && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])))
    return rows[0]?.r ?? null
  })
}
