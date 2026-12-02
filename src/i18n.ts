// Idioma de la app. Inglés primero (idioma por defecto), español después.
// Cada texto se escribe en el código como L('English', 'Español').

export type Lang = 'en' | 'es'

const KEY = 'twoworkking:lang'

function readLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'en' || saved === 'es') return saved
  } catch { /* sin almacenamiento */ }
  return 'en'
}

let current: Lang = readLang()
document.documentElement.lang = current

export const getLang = () => current

export function setLang(lang: Lang) {
  current = lang
  document.documentElement.lang = lang
  try { localStorage.setItem(KEY, lang) } catch { /* sin almacenamiento */ }
}

export const L = (en: string, es: string) => (current === 'en' ? en : es)

const locale = () => (current === 'en' ? 'en-US' : 'es-MX')
export const formatDateTime = (iso: string) => new Date(iso).toLocaleString(locale())
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString(locale())

// Mensajes de error conocidos (de Supabase o de las funciones SQL) en los dos idiomas.
const ERRORS: [string, string][] = [
  ["You don't have access to this project", 'No tienes acceso a este proyecto'],
  ['Sign in before accepting an invitation', 'Inicia sesión antes de aceptar una invitación'],
  ['The invitation is not valid, has expired or was already used', 'La invitación no es válida, ha caducado o ya fue utilizada'],
  ['This project already has its two participants', 'Este proyecto ya tiene sus dos participantes'],
  ['Invalid login credentials', 'Correo o contraseña incorrectos'],
  ['User already registered', 'Ese correo ya tiene una cuenta'],
  ['Email not confirmed', 'Confirma tu correo antes de iniciar sesión'],
  ['Password should be at least 6 characters', 'La contraseña debe tener al menos 6 caracteres'],
  ['Failed to fetch', 'No hay conexión con el servidor. Revisa tu internet'],
  ['You can only add someone you already share a project with', 'Solo puedes agregar a alguien con quien ya compartes un proyecto'],
  ['Sign in to create a project', 'Inicia sesión para crear un proyecto'],
  ['The project needs a name', 'El proyecto necesita un nombre']
]

export function errText(message?: string) {
  if (!message) return L('Something went wrong.', 'Algo salió mal.')
  const hit = ERRORS.find(([en, es]) => message.includes(en) || message.includes(es))
  return hit ? L(hit[0], hit[1]) : message
}
