import { useState } from 'preact/hooks'
import { call, SITE_URL, supabase } from './api'
import { Problem, useAction } from './ui'
import { Update } from './Update'

const friendly = (m: string) =>
  /invalid login/i.test(m) ? 'That email and password don’t match.'
  : /already registered/i.test(m) ? 'That email already has an account. Log in instead.'
  : /not confirmed/i.test(m) ? 'Open the link we emailed you first, then log in.'
  : /rate limit/i.test(m) ? 'Too many tries. Wait a little and try again.'
  : /fetch/i.test(m) ? 'No connection. Check your internet and try again.' : m

export function Auth({ joining }: { joining: string | null }) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>(joining ? 'signup' : 'login')
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [nickname, setNickname] = useState(''), [note, setNote] = useState('')
  const { busy, error, run, setError } = useAction()
  const go = (m: typeof mode) => { setMode(m); setError(''); setNote('') }
  const submit = (e: Event) => {
    e.preventDefault()
    run(async () => {
      setNote('')
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw new Error(friendly(error.message))
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { nickname: nickname.trim() }, emailRedirectTo: SITE_URL } })
        if (error) throw new Error(friendly(error.message))
        if (!data.session) { setMode('login'); setNote('Almost there: open the link we emailed you, then log in.') }
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: SITE_URL })
        if (error) throw new Error(friendly(error.message))
        setNote('Check your email for a link to set a new password.')
      }
    })
  }
  return <main class="auth">
    <div class="brand"><Ring /><h1>Last<br />Runner</h1></div>
    <p class="lead">{joining ? <>You’re invited to game <b class="code">{joining}</b>. {mode === 'signup' ? 'Create an account to join.' : 'Log in to join.'}</> : 'Half of you hunt. Half of you run. The zone keeps shrinking.'}</p>
    <form onSubmit={submit}>
      {mode === 'signup' && <label>Nickname<input required maxLength={20} autocomplete="nickname" value={nickname} onInput={(e) => setNickname(e.currentTarget.value)} /></label>}
      <label>Email<input required type="email" autocomplete="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
      {mode !== 'forgot' && <label>Password<input required type="password" minLength={6} autocomplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onInput={(e) => setPassword(e.currentTarget.value)} />{mode === 'signup' && <small>At least 6 characters</small>}</label>}
      <Problem>{error}</Problem>{note && <p class="note" role="status">{note}</p>}
      <button class="main" disabled={busy}>{{ login: 'Log in', signup: 'Create account', forgot: 'Email me a link' }[mode]}</button>
    </form>
    <nav class="switch">
      {mode !== 'login' && <button class="text" onClick={() => go('login')}>I have an account</button>}
      {mode !== 'signup' && <button class="text" onClick={() => go('signup')}>Create an account</button>}
      {mode === 'login' && import.meta.env.VITE_EMAIL_READY && <button class="text" onClick={() => go('forgot')}>Forgot password</button>}
    </nav>
  </main>
}

export function NewPassword({ done }: { done: () => void }) {
  const [password, setPassword] = useState('')
  const { busy, error, run } = useAction()
  return <main class="auth"><h1>New password</h1>
    <form onSubmit={(e) => { e.preventDefault(); run(async () => { const { error } = await supabase.auth.updateUser({ password }); if (error) throw new Error(friendly(error.message)); done() }) }}>
      <label>New password<input required type="password" minLength={6} autocomplete="new-password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} /></label>
      <Problem>{error}</Problem><button class="main" disabled={busy}>Save password</button>
    </form></main>
}

export function Account({ nickname, onNickname, back }: { nickname: string; onNickname: (n: string) => void; back: () => void }) {
  const [name, setName] = useState(nickname), [sure, setSure] = useState(false), [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  return <main class="page">
    <header class="bar"><button class="text" onClick={back}>Back</button><h1>Your account</h1></header>
    <form onSubmit={(e) => { e.preventDefault(); run(async () => { onNickname((await call<{ nickname: string }>('set_nickname', { p_nickname: name })).nickname); setSaved(true) }) }}>
      <label>Nickname<input required maxLength={20} value={name} onInput={(e) => { setName(e.currentTarget.value); setSaved(false) }} /></label>
      <button class="main" disabled={busy || !name.trim() || name === nickname}>{saved ? 'Saved' : 'Save nickname'}</button>
    </form>
    <Problem>{error}</Problem>
    <Update always />
    <button class="plain" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Log out</button>
    {sure
      ? <div class="card"><p>This deletes your account and removes you from every game. It can’t be undone.</p>
        <div class="pair"><button class="plain" onClick={() => setSure(false)}>Keep it</button><button class="danger" disabled={busy} onClick={() => run(async () => { await call('delete_account'); await supabase.auth.signOut({ scope: 'local' }) })}>Delete account</button></div></div>
      : <button class="text quiet" onClick={() => setSure(true)}>Delete my account</button>}
  </main>
}

export const Ring = () => <svg class="ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" /><path d="M50 30l16 40-16-9-16 9z" /></svg>
