import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { useEffect, useState } from 'preact/hooks'
import { SITE_URL } from './api'
import { isApp, onReturn } from './geo'
import { Problem, useAction } from './ui'

interface Updater {
  version(): Promise<{ code: number; name: string }>
  install(o: { url: string; sha256: string }): Promise<void>
  addListener(event: 'progress', on: (p: { percent: number }) => void): Promise<PluginListenerHandle>
}
const Updater = registerPlugin<Updater>('Updater')
/** The newest app, as listed in public/app.json on the website. */
interface Release { code: number; name: string; url: string; sha256: string }

async function newest(): Promise<Release> {
  const r = await fetch(`${SITE_URL}app.json?t=${Date.now()}`)
  if (!r.ok) throw new Error('Can’t check for updates right now.')
  return r.json()
}

/** Offers a newer Android app. On the home screen it stays out of sight until there is one; the website is always up to date. */
export function Update({ always = false }: { always?: boolean }) {
  const [mine, setMine] = useState<{ code: number; name: string }>(), [found, setFound] = useState<Release>(), [percent, setPercent] = useState<number | null>(null), [checked, setChecked] = useState(false)
  const { busy, error, run } = useAction()
  const check = async () => { const [v, r] = await Promise.all([Updater.version(), newest()]); setMine(v); setFound(r.code > v.code ? r : undefined) }
  useEffect(() => {
    if (!isApp) return
    void Updater.version().then(setMine).catch(() => {})
    void check().catch(() => {})
    return onReturn(() => void check().catch(() => {}))
  }, [])
  const install = () => run(async () => {
    const l = await Updater.addListener('progress', (p) => setPercent(p.percent))
    setPercent(0)
    try { await Updater.install({ url: found!.url, sha256: found!.sha256 }) } catch { throw new Error('The update didn’t download. Check your internet and try again.') } finally { void l.remove(); setPercent(null) }
  })
  if (!isApp || (!found && !always)) return null
  return <section class="update">
    {found ? <><p><b>Version {found.name} is out</b>{mine && ` You have ${mine.name}.`}</p>
      <button class="main" disabled={busy} onClick={install}>{percent === null ? 'Update now' : `Downloading ${percent}%`}</button></>
      : <><p>{mine && `Version ${mine.name}`}{checked && !busy && !error && '. You have the newest version.'}</p>
        <button class="plain" disabled={busy} onClick={() => run(async () => { await check(); setChecked(true) })}>Check for updates</button></>}
    <Problem>{error}</Problem>
  </section>
}
