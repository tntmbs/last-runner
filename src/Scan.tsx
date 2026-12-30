import { useEffect, useRef, useState } from 'preact/hooks'
import { isApp } from './geo'
import { gameCode } from './invite'
import { Problem, Sheet } from './ui'

const reason = (e: unknown) => {
  const name = (e as Error)?.name
  if (name === 'NotAllowedError') return `The camera is blocked. Allow it for ${isApp ? 'Last Runner in your phone’s settings' : 'this website in your browser'}, then try again, or type the code.`
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera found. Type the code instead.'
  return 'The camera didn’t start. Close other apps that use it and try again, or type the code.'
}

/** Looks for a game's QR code through the camera. Pictures never leave the phone. */
export function Scan({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null), [error, setError] = useState(''), [other, setOther] = useState(false), [ready, setReady] = useState(false), [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let stream: MediaStream | undefined, timer = 0, over = false
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('No camera support')
      const [{ default: jsQR }, s] = await Promise.all([import('jsqr'), navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } }).then((s) => (stream = s))])
      if (over) return s.getTracks().forEach((t) => t.stop())
      const v = video.current!
      v.srcObject = s; await v.play(); if (over) return
      setReady(true)
      const canvas = document.createElement('canvas'), pen = canvas.getContext('2d', { willReadFrequently: true })!
      const look = () => {
        if (over) return
        // The square in the middle, which is the part on screen.
        const side = Math.min(v.videoWidth, v.videoHeight), size = Math.min(side, 640)
        if (side) {
          canvas.width = canvas.height = size
          pen.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, size, size)
          const found = jsQR(pen.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' })
          const code = found && gameCode(found.data)
          if (code) { navigator.vibrate?.(60); onCode(code); return }
          if (found?.data) setOther(true)
        }
        timer = window.setTimeout(look, 150)
      }
      look()
    }
    setError(''); setReady(false)
    start().catch((e) => { stream?.getTracks().forEach((t) => t.stop()); if (!over) setError(reason(e)) })
    addEventListener('appaway', onClose)
    return () => { over = true; clearTimeout(timer); removeEventListener('appaway', onClose); stream?.getTracks().forEach((t) => t.stop()) }
  }, [attempt])
  return <Sheet title="Scan a game’s QR code" onClose={onClose}>
    {error ? <><Problem>{error}</Problem><button class="plain" onClick={() => setAttempt((n) => n + 1)}>Try again</button></>
      : <><div class="finder"><video ref={video} playsInline muted aria-label="Camera" />{!ready && <span role="status">Starting the camera</span>}</div>
        <p class={other ? 'note' : ''}>{other ? 'That code isn’t from Last Runner. Point at the code in the host’s lobby.' : 'Point your camera at the code in the host’s lobby.'}</p></>}
  </Sheet>
}
