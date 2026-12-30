// Local stand-in for Supabase: `npm run dev:backend`, then `npm run dev`. Development only.
import http from 'node:http'
import { openDb, rpc } from './pg.mjs'

const db = await openDb()
const uidOf = (req) => { try { return JSON.parse(Buffer.from((req.headers.authorization ?? '').split('.')[1], 'base64url')).sub } catch { return null } }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const session = (u) => {
  const user = { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: u.raw_user_meta_data, created_at: new Date().toISOString() }
  const exp = Math.floor(Date.now() / 1000) + 86400
  return { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: u.id, exp })}.x`, token_type: 'bearer', expires_in: 86400, expires_at: exp, refresh_token: u.id, user }
}
http.createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); res.end(JSON.stringify(body)) }
  if (req.method === 'OPTIONS') return send(200, {})
  let raw = ''; for await (const c of req) raw += c
  const url = new URL(req.url, 'http://x'), body = raw ? JSON.parse(raw) : {}
  try {
    if (url.pathname === '/auth/v1/signup') {
      const { rows } = await db.query('insert into auth.users(email, password, raw_user_meta_data) values ($1,$2,$3) on conflict do nothing returning *', [body.email.toLowerCase(), body.password, JSON.stringify(body.data ?? {})])
      return rows[0] ? send(200, session(rows[0])) : send(422, { code: 'user_already_exists', msg: 'User already registered' })
    }
    if (url.pathname === '/auth/v1/token') {
      const { rows } = url.searchParams.get('grant_type') === 'password'
        ? await db.query('select * from auth.users where email=$1 and password=$2', [body.email.toLowerCase(), body.password])
        : await db.query('select * from auth.users where id=$1', [body.refresh_token])
      return rows[0] ? send(200, session(rows[0])) : send(400, { code: 'invalid_credentials', msg: 'Invalid login credentials' })
    }
    if (url.pathname === '/auth/v1/logout') return send(200, {})
    const fn = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1]
    if (fn) return send(200, await rpc(db, uidOf(req), fn, body))
    send(404, { message: 'not found' })
  } catch (e) { send(400, { message: e.message, code: e.code }) }
}).listen(54399, () => console.log('local backend on http://localhost:54399'))
