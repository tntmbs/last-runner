import { LocalNotifications } from '@capacitor/local-notifications'
import { isApp } from './geo'

let audio: AudioContext | undefined
/** Browsers only allow sound after a tap, so this runs on the first one. */
export function readySound() { audio ??= new AudioContext(); void audio.resume() }
addEventListener('pointerdown', readySound, { once: true })

const tunes = { ping: [[880, 0], [1320, 0.12]], danger: [[440, 0], [330, 0.18], [440, 0.36]], good: [[660, 0], [880, 0.1], [1100, 0.2]] } as const

export async function askToNotify() { if (isApp) await LocalNotifications.requestPermissions().catch(() => {}) }

export function alertPlayer(tune: keyof typeof tunes, message: string) {
  navigator.vibrate?.(tune === 'danger' ? [300, 100, 300, 100, 300] : [150, 80, 150])
  if (audio?.state === 'running') for (const [hz, wait] of tunes[tune]) {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + wait
    o.frequency.value = hz; o.type = 'triangle'
    g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16)
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.18)
  }
  // Not "exact", or Android opens its alarm settings on top of the game.
  if (isApp && document.visibilityState !== 'visible')
    void LocalNotifications.schedule({ notifications: [{ id: Date.now() % 2147483647, title: 'Last Runner', body: message, isExactNotification: false }] }).catch(() => {})
}
