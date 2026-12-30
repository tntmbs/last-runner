import { Capacitor, registerPlugin } from '@capacitor/core'
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation'

export const isApp = Capacitor.isNativePlatform()
const Background = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation')

// The app's page always counts as visible (see AwakeWebView), so the app reports this itself.
let away = false
if (isApp) { addEventListener('appaway', () => { away = true }); addEventListener('appback', () => { away = false }) }
/** Is the player looking at something else, or is the screen off? */
export const isAway = () => (isApp ? away : document.visibilityState !== 'visible')
/** Calls back each time the player returns to the game. Returns a stop function. */
export function onReturn(back: () => void): () => void {
  const target = isApp ? window : document, name = isApp ? 'appback' : 'visibilitychange', check = () => { if (!isAway()) back() }
  target.addEventListener(name, check)
  return () => target.removeEventListener(name, check)
}

export interface Fix { lat: number; lng: number; acc: number; heading: number | null; at: number }

export const LOCATION_OFF = 'Location is off, so the game can’t see you.'
let inSettings = false
export const openSettings = () => { inSettings = true; void Background.openSettings().catch(() => {}) }

/** Follows the phone's position. In the app this carries on while the screen is off. Returns a stop function. */
export function follow(onFix: (f: Fix) => void, onProblem: (message: string) => void): () => void {
  if (isApp) {
    let id: Promise<string> | undefined
    const start = () => {
      id = Background.addWatcher(
        { backgroundTitle: 'Last Runner is on', backgroundMessage: 'Sharing your location with the game', requestPermissions: true, stale: false, distanceFilter: 0 },
        (p, err) => {
          if (err) onProblem(err.code === 'NOT_AUTHORIZED' ? LOCATION_OFF : 'Can’t find your location yet.')
          else if (p) onFix({ lat: p.latitude, lng: p.longitude, acc: p.accuracy, heading: p.bearing, at: Date.now() })
        })
    }
    const stop = () => { id?.then((i) => Background.removeWatcher({ id: i })).catch(() => {}) }
    // Back from the phone's settings: try again.
    start()
    const off = onReturn(() => { if (inSettings) { inSettings = false; stop(); start() } })
    return () => { off(); stop() }
  }
  if (!navigator.geolocation) { onProblem('This browser can’t share your location.'); return () => {} }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, heading: p.coords.heading, at: Date.now() }),
    (e) => onProblem(e.code === 1 ? 'Location is blocked. Allow it for this site in your browser settings.' : 'Can’t find your location yet. Try moving outside.'),
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 })
  return () => navigator.geolocation.clearWatch(id)
}

export const locateOnce = () => new Promise<Fix>((ok, no) => {
  let stop = () => {}
  const timer = setTimeout(() => { stop(); no(new Error('Can’t find your location. Move the map to where you’ll play.')) }, isApp ? 45000 : 20000) // the app's timer also covers the permission question
  stop = follow((f) => { clearTimeout(timer); setTimeout(() => stop()); ok(f) }, (m) => { clearTimeout(timer); setTimeout(() => stop()); no(new Error(m)) })
})

/** Keeps the screen on while the website is open, because browsers stop sharing location when it goes dark. */
export function keepAwake(): () => void {
  let lock: any, on = true
  const get = () => { if (on && !isAway()) (navigator as any).wakeLock?.request('screen').then((l: any) => { if (on) lock = l; else l.release() }).catch(() => {}) }
  get()
  const off = onReturn(get)
  return () => { on = false; off(); lock?.release().catch(() => {}) }
}
