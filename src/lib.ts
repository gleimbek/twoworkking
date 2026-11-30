import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const configured = Boolean(url && key && !url.includes('YOUR-PROJECT'))
export const supabase = configured ? createClient(url!, key!, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
}) : null

export type Project = {
  id: string; title: string; instructions: string | null; created_at: string; created_by: string
}
export type Comment = {
  id: string; project_id: string; user_id: string; body: string; created_at: string
}
export type ProjectFile = {
  id: string; project_id: string; user_id: string; name: string; storage_path: string;
  mime_type: string | null; size: number; created_at: string
}
