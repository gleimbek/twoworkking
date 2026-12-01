import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const configured = Boolean(url && key && !url.includes('YOUR-PROJECT'))
export const supabase = configured ? createClient(url!, key!, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
}) : null

export type Project = {
  id: string; title: string; instructions: string | null; created_at: string; created_by: string
  status: 'active' | 'completed'; completed_at: string | null
}

export type InstructionCheck = {
  project_id: string; item: string; checked_by: string; checked_at: string
}

// Convierte las instrucciones en puntos de checklist.
// Cada línea es un punto; una línea que empieza con viñeta y trae varias
// ("- uno. - dos. - tres.") también se separa en puntos.
// Quita viñetas comunes al inicio ("-", "*", "•", "1.", "1)", "[ ]", "[x]").
export function parseChecklist(text: string | null) {
  if (!text) return []
  const items = text
    .split(/\r?\n/)
    .flatMap(line => /^\s*[-*•]\s/.test(line) ? line.split(/\s+[-*•]\s+/) : [line])
    // La viñeta exige un espacio después, para no confundir "*cursiva*" con una viñeta.
    .map(line => line.replace(/^\s*(?:[-*•]\s+)?(?:\d+[.)]\s+)?(?:\[[ xX]?\]\s*)?/, '').trim())
    .filter(Boolean)
  return Array.from(new Set(items))
}

// Texto que se guarda al editar: un punto por línea.
export const checklistToText = (items: string[]) => items.map(i => `- ${i}`).join('\n')

// Un punto puede llevar al final la dirección del sitio a revisar: "Revisar menú https://sitio.com".
const TRAILING_URL = /\s+(https?:\/\/\S+)$/i
export function splitItemUrl(item: string) {
  const match = item.match(TRAILING_URL)
  return match
    ? { text: item.slice(0, match.index).trim(), url: match[1] }
    : { text: item, url: '' }
}
export const joinItemUrl = (text: string, url: string) => {
  const cleanUrl = url.trim()
  const fullUrl = cleanUrl && !/^https?:\/\//i.test(cleanUrl) ? `https://${cleanUrl}` : cleanUrl
  return [text.trim(), fullUrl].filter(Boolean).join(' ')
}

// URL pública de la app, incluida la ruta base de GitHub Pages (/twoworkking/).
export function appUrl() {
  const base = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`
  return `${window.location.origin}${base}`
}

export const inviteUrl = (code: string) => `${appUrl()}?invite=${encodeURIComponent(code)}`

// Guarda el código de invitación mientras la persona se registra o confirma su correo,
// para no perderlo si Supabase la redirige a otra página.
const PENDING_KEY = 'twoworkking:pending-invite'
export const pendingInvite = {
  get: () => { try { return localStorage.getItem(PENDING_KEY) || '' } catch { return '' } },
  set: (code: string) => { try { localStorage.setItem(PENDING_KEY, code) } catch { /* sin almacenamiento */ } },
  clear: () => { try { localStorage.removeItem(PENDING_KEY) } catch { /* sin almacenamiento */ } }
}
export type Comment = {
  id: string; project_id: string; user_id: string; body: string; created_at: string
}
export type ProjectFile = {
  id: string; project_id: string; user_id: string; name: string; storage_path: string;
  mime_type: string | null; size: number; created_at: string
}
