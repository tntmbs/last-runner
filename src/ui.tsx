import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'

/** Runs an action, showing a busy state and any error. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return { busy, error, run, setError }
}
export const Problem = ({ children }: { children?: ComponentChildren }) => (children ? <p class="problem" role="alert">{children}</p> : null)

export function Sheet({ title, onClose, children }: { title: string; onClose?: () => void; children: ComponentChildren }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose?.()
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [onClose])
  return <div class="shade" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
    <section class="sheet" role="dialog" aria-modal="true" aria-label={title}>
      <header><h2>{title}</h2>{onClose && <button class="text" onClick={onClose}>Close</button>}</header>
      {children}
    </section>
  </div>
}

/** Opens the phone's share menu, or copies the text where there is none. Says whether it copied. */
export async function share(text: string, url: string): Promise<boolean> {
  if (navigator.share) { try { await navigator.share({ title: 'Last Runner', text, url }) } catch { /* closed the share menu */ } return false }
  await navigator.clipboard.writeText(`${text}\n${url}`)
  return true
}
/** A button that shares a link, and says so when it copied it instead. */
export function Share({ text, url, children }: { text: string; url: string; children: string }) {
  const [copied, setCopied] = useState(false), { error, run } = useAction()
  return <><button class="plain" onClick={() => run(async () => { if (await share(text, url)) { setCopied(true); setTimeout(() => setCopied(false), 2000) } })}>{copied ? 'Copied' : children}</button><Problem>{error}</Problem></>
}

export const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`
}
