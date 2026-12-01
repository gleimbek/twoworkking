// Avisos de mensajes y archivos nuevos: sonido, contador en la pestaña y
// notificación del sistema cuando la app no está a la vista.

const SOUND_KEY = 'twoworkking:sound'

export const soundPref = {
  get: () => { try { return localStorage.getItem(SOUND_KEY) !== 'off' } catch { return true } },
  set: (on: boolean) => { try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off') } catch { /* sin almacenamiento */ } }
}

let audioCtx: AudioContext | null = null

// Los navegadores solo dejan reproducir audio después de una interacción del usuario;
// se llama en el primer clic o tecla para dejar el sonido listo.
export function unlockAudio() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext
    if (!Ctx) return
    audioCtx ??= new Ctx()
    if (audioCtx.state === 'suspended') audioCtx.resume()
  } catch { /* sin audio */ }
}

// Dos notas cortas generadas en el navegador (no hace falta archivo de audio).
export function playChime() {
  if (!soundPref.get()) return
  try {
    unlockAudio()
    const ctx = audioCtx
    if (!ctx) return
    const now = ctx.currentTime
    ;[880, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const t = now + i * 0.13
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
      osc.connect(gain).connect(ctx.destination)
      osc.start(t)
      osc.stop(t + 0.4)
    })
  } catch { /* sin audio */ }
}

// Contador "(2) TwoWorkking" en la pestaña mientras la app está oculta.
const BASE_TITLE = document.title
let unread = 0
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    unread = 0
    document.title = BASE_TITLE
  }
})

export const notificationsSupported = () => 'Notification' in window

export async function requestNotifications() {
  if (!notificationsSupported()) return 'denied' as NotificationPermission
  if (Notification.permission !== 'default') return Notification.permission
  return Notification.requestPermission()
}

export async function announce(title: string, body: string) {
  playChime()

  if (!document.hidden) return

  unread += 1
  document.title = `(${unread}) ${BASE_TITLE}`

  if (!notificationsSupported() || Notification.permission !== 'granted') return
  const options: NotificationOptions = { body, icon: `${import.meta.env.BASE_URL}icon.svg`, tag: 'twoworkking' }
  try {
    // En la app instalada (y en Android) las notificaciones deben pasar por el service worker.
    const reg = await navigator.serviceWorker?.getRegistration()
    if (reg) await reg.showNotification(title, options)
    else new Notification(title, options)
  } catch { /* el navegador no permitió la notificación */ }
}
