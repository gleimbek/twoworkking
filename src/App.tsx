
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { supabase, configured, appUrl, inviteUrl, pendingInvite, parseChecklist, checklistToText, splitItemUrl, joinItemUrl } from './lib'
import { RichText, FormatToolbar, renderInline } from './richtext'
import { L, getLang, setLang, errText, formatDate, formatDateTime } from './i18n'
import type { Lang } from './i18n'
import { announce, unlockAudio, soundPref, requestNotifications, notificationsSupported } from './notify'
import type { Project, Comment, ProjectFile, InstructionCheck } from './lib'
import {
  ArrowDown, ArrowLeftRight, ArrowUp, Bell, BellOff, CheckCircle2, ChevronLeft, ChevronRight, Pencil, CircleHelp, CloudUpload, Download, ExternalLink, File, Globe,
  FileImage, FileText, Film, FolderPlus, Link2, LogOut, MessageSquare, Plus,
  RefreshCw, RotateCcw, Send, ShieldCheck, Trash2, Users, X
} from 'lucide-react'

// Recuerda el proyecto abierto para volver a él al regresar a la app o recargar.
const ACTIVE_KEY = 'twoworkking:active-project'
const activeMemory = {
  get: () => { try { return localStorage.getItem(ACTIVE_KEY) || '' } catch { return '' } },
  set: (id: string) => { try { localStorage.setItem(ACTIVE_KEY, id) } catch { /* sin almacenamiento */ } },
  clear: () => { try { localStorage.removeItem(ACTIVE_KEY) } catch { /* sin almacenamiento */ } }
}

const hostname = (url: string) => {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}

// Última persona elegida al crear un proyecto ('none' = solo yo).
const PARTNER_KEY = 'twoworkking:partner'
const partnerMemory = {
  get: () => { try { return localStorage.getItem(PARTNER_KEY) || '' } catch { return '' } },
  set: (v: string) => { try { localStorage.setItem(PARTNER_KEY, v) } catch { /* sin almacenamiento */ } }
}

type Partner = { user_id: string; email: string }

type DraftItem = { id: string; text: string; url: string; showUrl: boolean; original?: string }

// Quita ?invite= de la barra de direcciones sin recargar.
function clearInviteFromUrl() {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('invite')) return
  url.searchParams.delete('invite')
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

type SessionUser = { id: string; email?: string }

const formatSize = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`

const initials = (email = '?') => email.slice(0, 1).toUpperCase()

// Manual en el idioma activo: inglés (-en) o español (nombre original).
const manualUrl = () => `${import.meta.env.BASE_URL}${getLang() === 'en' ? 'manual-twoworkking-en.pdf' : 'manual-twoworkking.pdf'}`
const STUDIO_URL = 'https://leimbekwebstudio.com'
const YEAR = new Date().getFullYear()

// Crédito de la empresa: barra lateral y pantalla de inicio de sesión.
function StudioCredit({ variant }: { variant: 'in-sidebar' | 'in-auth' }) {
  return (
    <div className={`studio-credit ${variant}`}>
      <div className="access-badge">
        <ShieldCheck size={15} />
        <span>{L('Private and shared access', 'Acceso privado y compartido')}</span>
      </div>
      <a className="studio-link" href={STUDIO_URL} target="_blank" rel="noreferrer noopener">
        {L('An app by', 'Una app de')} <strong>Leimbek Web Studio</strong>
      </a>
      <small>© {YEAR} Leimbek Web Studio · {L('All rights reserved', 'Todos los derechos reservados')}</small>
    </div>
  )
}

// Selector de idioma: EN primero, ES después.
function LangToggle({ lang, onChange }: { lang: Lang; onChange: (l: Lang) => void }) {
  return (
    <div className="lang-toggle" role="group" aria-label="Language / Idioma">
      {(['en', 'es'] as Lang[]).map(l => (
        <button
          key={l}
          type="button"
          className={lang === l ? 'on' : ''}
          aria-pressed={lang === l}
          title={l === 'en' ? 'English' : 'Español'}
          onClick={() => onChange(l)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

export default function App() {
  const [lang, setLangState] = useState<Lang>(getLang())
  const changeLang = (l: Lang) => {
    setLang(l)
    setLangState(l)
  }
  const [user, setUser] = useState<SessionUser | null>(null)
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authMessage, setAuthMessage] = useState('')
  const [projects, setProjects] = useState<Project[]>([])
  const [active, setActive] = useState<Project | null>(null)
  const [comments, setComments] = useState<Comment[]>([])
  const [files, setFiles] = useState<ProjectFile[]>([])
  const [checks, setChecks] = useState<Set<string>>(new Set())
  const [editingInstr, setEditingInstr] = useState(false)
  // original = texto del punto antes de editar, para conservar su marca si se reescribe
  const [draftItems, setDraftItems] = useState<DraftItem[]>([])
  const instrFieldRef = useRef<HTMLInputElement | null>(null)
  const [instrFocusId, setInstrFocusId] = useState('')
  const commentRef = useRef<HTMLTextAreaElement | null>(null)
  const newInstrRef = useRef<HTMLTextAreaElement | null>(null)
  const [toast, setToast] = useState('')
  // Vista previa de imágenes: URLs firmadas (el bucket es privado) y la imagen ampliada.
  const [thumbs, setThumbs] = useState<Record<string, { url: string; at: number }>>({})
  const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set())
  const [preview, setPreview] = useState<ProjectFile | null>(null)
  const [soundOn, setSoundOn] = useState(soundPref.get())
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    notificationsSupported() ? Notification.permission : 'denied'
  )
  const userIdRef = useRef('')
  const [comment, setComment] = useState('')
  const [projectTitle, setProjectTitle] = useState('')
  const [instructions, setInstructions] = useState('')
  const [showNew, setShowNew] = useState(false)
  // Personas con las que ya compartes proyectos: se pueden agregar al crear uno nuevo.
  const [partners, setPartners] = useState<Partner[]>([])
  const [partnerId, setPartnerId] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [inviteInput, setInviteInput] = useState('')
  const [inviteMessage, setInviteMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [installPrompt, setInstallPrompt] = useState<any>(null)

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e)
    }

    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  useEffect(() => {
    if (!supabase) return

    supabase.auth.getSession().then(({ data }) => {
      setUser(
        data.session?.user
          ? { id: data.session.user.id, email: data.session.user.email }
          : null
      )
    })

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      const next = session?.user
        ? { id: session.user.id, email: session.user.email }
        : null

      // Renovar el token o volver a la pestaña no debe sacarte del proyecto abierto:
      // solo se reinicia la vista cuando cambia la persona o se cierra la sesión.
      setUser(prev => (prev?.id === next?.id ? prev : next))
      if (event === 'SIGNED_OUT') {
        activeMemory.clear()
        setActive(null)
      }
    })

    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    userIdRef.current = user?.id || ''
    if (user) {
      loadProjects().then(rows => {
        // Reabre el proyecto que estaba abierto (salvo que se esté aceptando una invitación).
        const savedId = activeMemory.get()
        const saved = rows.find(p => p.id === savedId)
        if (saved && !pendingInvite.get()) openProject(saved)
      })
    } else {
      setProjects([])
      setActive(null)
    }
  }, [user?.id])

  async function loadPartners() {
    if (!supabase || !user) return
    const { data, error } = await supabase.rpc('list_partners')
    // Sin la migración 005 la función no existe: se sigue usando la invitación por enlace.
    if (error || !data) {
      setPartners([])
      setPartnerId('')
      return
    }
    const list = (data as Partner[]).filter(x => x.user_id !== user.id)
    setPartners(list)
    const saved = partnerMemory.get()
    setPartnerId(prev => {
      if (prev && list.some(x => x.user_id === prev)) return prev
      if (saved === 'none') return ''
      return list.find(x => x.user_id === saved)?.user_id ?? list[0]?.user_id ?? ''
    })
  }

  useEffect(() => {
    if (showNew) loadPartners()
  }, [showNew])

  // Cuando la otra persona crea un proyecto contigo, aparece al instante en tu lista.
  useEffect(() => {
    const client = supabase
    if (!client || !user) return
    const me = user.id
    const channel = client
      .channel(`members-${me}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'project_members', filter: `user_id=eq.${me}` }, async payload => {
        const projectId = (payload.new as { project_id?: string }).project_id
        const rows = await loadProjects()
        const added = rows.find(x => x.id === projectId)
        if (added && added.created_by !== me) {
          setToast(`${L('You were added to a new project', 'Te agregaron a un proyecto nuevo')}: ${added.title}`)
          announce(L('New project', 'Proyecto nuevo'), added.title)
        }
      })
      .subscribe()
    return () => { client.removeChannel(channel) }
  }, [user?.id])

  async function loadProjects(): Promise<Project[]> {
    if (!supabase || !user) return []

    // Solo mis membresías: cada miembro puede ver la fila del otro participante,
    // y sin este filtro el proyecto compartido aparecía dos veces.
    const { data, error } = await supabase
      .from('project_members')
      .select('project:projects(id,title,instructions,created_at,created_by,status,completed_at)')
      .eq('user_id', user.id)

    if (error) {
      setNotice(errText(error.message))
      return []
    }

    const rows = (data || [])
      .map((r: any) => r.project)
      .filter(Boolean) as Project[]

    const unique = Array.from(new Map(rows.map(p => [p.id, p])).values())
    unique.sort((a, b) => b.created_at.localeCompare(a.created_at))
    setProjects(unique)
    return unique
  }

  function closeProject() {
    activeMemory.clear()
    setActive(null)
  }

  async function openProject(project: Project) {
    if (!supabase) return

    activeMemory.set(project.id)
    setActive(project)
    setNotice('')

    setChecks(new Set())
    setEditingInstr(false)

    await loadProjectData(project.id)
  }

  // Trae comentarios, archivos y marcas del proyecto (también al volver a la app,
  // por si llegaron cambios mientras la conexión en vivo estaba dormida).
  async function loadProjectData(projectId: string) {
    if (!supabase) return

    const [
      { data: c, error: ce },
      { data: f, error: fe },
      { data: k }
    ] = await Promise.all([
      supabase
        .from('comments')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at'),
      supabase
        .from('project_files')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false }),
      // Si aún no existe la tabla (migración 003 sin ejecutar), la checklist queda sin marcas.
      supabase
        .from('instruction_checks')
        .select('item')
        .eq('project_id', projectId)
    ])

    if (ce || fe) {
      setNotice(ce || fe ? errText(ce?.message || fe?.message) : L('The project could not be loaded.', 'No se pudo cargar el proyecto.'))
    }

    setComments(c || [])
    setFiles(f || [])
    setChecks(new Set((k || []).map(r => r.item as string)))
  }

  function startEditInstructions() {
    setDraftItems(
      checklist.length
        ? checklist.map(item => {
            const { text, url } = splitItemUrl(item)
            return { id: crypto.randomUUID(), text, url, showUrl: Boolean(url), original: item }
          })
        : [{ id: crypto.randomUUID(), text: '', url: '', showUrl: false }]
    )
    setEditingInstr(true)
  }

  const updateDraft = (id: string, text: string) =>
    setDraftItems(prev => prev.map(d => d.id === id ? { ...d, text } : d))

  const updateDraftUrl = (id: string, url: string) =>
    setDraftItems(prev => prev.map(d => d.id === id ? { ...d, url } : d))

  const toggleDraftUrl = (id: string) =>
    setDraftItems(prev => prev.map(d => d.id === id ? { ...d, showUrl: !d.showUrl || Boolean(d.url) } : d))

  const removeDraft = (id: string) =>
    setDraftItems(prev => prev.filter(d => d.id !== id))

  const addDraft = (at: number) =>
    setDraftItems(prev => [...prev.slice(0, at), { id: crypto.randomUUID(), text: '', url: '', showUrl: false }, ...prev.slice(at)])

  const moveDraft = (index: number, dir: -1 | 1) =>
    setDraftItems(prev => {
      const next = [...prev]
      const target = index + dir
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })

  async function saveInstructions() {
    if (!supabase || !user || !active) return

    const cleaned = draftItems
      .filter(d => d.text.trim())
      .map(d => ({ ...d, text: joinItemUrl(d.text, d.url) }))
    const items = Array.from(new Set(cleaned.map(d => d.text)))
    const text = checklistToText(items)

    setBusy(true)
    setNotice('')

    const { data, error } = await supabase
      .from('projects')
      .update({ instructions: text })
      .eq('id', active.id)
      .select()
      .single()

    if (error) {
      setBusy(false)
      setNotice(`${L('The instructions could not be saved', 'No se pudieron guardar las instrucciones')}: ${errText(error.message)}`)
      return
    }

    // Un punto marcado que se reescribió conserva su marca con el texto nuevo.
    const carried = cleaned
      .filter(d => d.original && d.original !== d.text && checks.has(d.original) && !checks.has(d.text))
      .map(d => ({ project_id: active.id, item: d.text, checked_by: user.id }))
    if (carried.length) {
      await supabase
        .from('instruction_checks')
        .upsert(carried, { onConflict: 'project_id,item', ignoreDuplicates: true })
    }

    // Borra las marcas de puntos que ya no existen.
    const orphans = Array.from(checks).filter(item => !items.includes(item))
    if (orphans.length) {
      await supabase
        .from('instruction_checks')
        .delete()
        .eq('project_id', active.id)
        .in('item', orphans)
    }

    setChecks(prev => {
      const next = new Set(Array.from(prev).filter(item => items.includes(item)))
      carried.forEach(c => next.add(c.item))
      return next
    })

    setActive(data as Project)
    setProjects(prev => prev.map(p => p.id === active.id ? data as Project : p))
    setEditingInstr(false)
    setBusy(false)
  }

  async function toggleCheck(item: string) {
    if (!supabase || !user || !active) return

    const wasChecked = checks.has(item)
    const apply = (checked: boolean) => setChecks(prev => {
      const next = new Set(prev)
      if (checked) next.add(item)
      else next.delete(item)
      return next
    })

    apply(!wasChecked) // se marca al instante; si falla, se revierte

    const { error } = wasChecked
      ? await supabase
          .from('instruction_checks')
          .delete()
          .eq('project_id', active.id)
          .eq('item', item)
      : await supabase
          .from('instruction_checks')
          .upsert(
            { project_id: active.id, item, checked_by: user.id },
            { onConflict: 'project_id,item', ignoreDuplicates: true }
          )

    if (error) {
      apply(wasChecked)
      setNotice(`${L('The check mark could not be saved', 'No se pudo guardar la marca')}: ${errText(error.message)}`)
    }
  }

  useEffect(() => {
    const client = supabase
    if (!client || !active) return
    const projectId = active.id
    const fromOther = (uid?: string) => Boolean(uid) && uid !== userIdRef.current

    // Nombre único por apertura: Supabase reutiliza un canal con el mismo nombre si el
    // anterior aún no termina de cerrarse, y añadirle escuchas a ese canal lanza un error.
    // Los borrados (DELETE) van sin filtro porque Supabase no permite filtrarlos; solo
    // traen la clave del registro y se aplican si coincide con algo de este proyecto.
    const channel = client
      .channel(`project-${projectId}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'comments', filter: `project_id=eq.${projectId}` }, payload => {
        const c = payload.new as Comment
        setComments(prev => prev.some(x => x.id === c.id) ? prev : [...prev, c])
        if (fromOther(c.user_id)) {
          setToast(L('New comment from the other participant', 'Nueva observación del otro participante'))
          announce(L('New comment', 'Nueva observación'), c.body.slice(0, 140))
        }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'comments', filter: `project_id=eq.${projectId}` }, payload => {
        const c = payload.new as Comment
        setComments(prev => prev.map(x => x.id === c.id ? c : x))
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'comments' }, payload => {
        const id = (payload.old as { id?: string }).id
        setComments(prev => prev.filter(x => x.id !== id))
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'project_files', filter: `project_id=eq.${projectId}` }, payload => {
        const f = payload.new as ProjectFile
        setFiles(prev => prev.some(x => x.id === f.id) ? prev : [f, ...prev])
        if (fromOther(f.user_id)) {
          setToast(`${L('New file', 'Nuevo archivo')}: ${f.name}`)
          announce(L('New file', 'Nuevo archivo'), f.name)
        }
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'project_files' }, payload => {
        const id = (payload.old as { id?: string }).id
        setFiles(prev => prev.filter(x => x.id !== id))
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'projects', filter: `id=eq.${projectId}` }, payload => {
        const updated = payload.new as Project
        setActive(prev => prev && prev.id === updated.id ? { ...prev, ...updated } : prev)
        setProjects(prev => prev.map(p => p.id === updated.id ? { ...p, ...updated } : p))
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'instruction_checks', filter: `project_id=eq.${projectId}` }, payload => {
        const item = (payload.new as InstructionCheck).item
        setChecks(prev => new Set(prev).add(item))
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'instruction_checks' }, payload => {
        const old = payload.old as Partial<InstructionCheck>
        if (old.project_id !== projectId || !old.item) return
        setChecks(prev => {
          const next = new Set(prev)
          next.delete(old.item!)
          return next
        })
      })
      .subscribe()

    // Al volver a la app, se recargan los datos por si la conexión estuvo dormida.
    const onVisible = () => {
      if (!document.hidden) loadProjectData(projectId)
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      client.removeChannel(channel)
    }
  }, [active?.id])

  // El navegador solo permite sonido después de un clic o tecla del usuario.
  useEffect(() => {
    const unlock = () => unlockAudio()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 4500)
    return () => clearTimeout(t)
  }, [toast])

  async function authenticate(e: FormEvent) {
    e.preventDefault()
    if (!supabase) return

    setBusy(true)
    setAuthMessage('')

    const result =
      authMode === 'signup'
        ? await supabase.auth.signUp({
            email,
            password,
            // El correo de confirmación vuelve a la app (con /twoworkking/) y conserva la invitación.
            options: {
              emailRedirectTo: pendingInvite.get() ? inviteUrl(pendingInvite.get()) : appUrl()
            }
          })
        : await supabase.auth.signInWithPassword({ email, password })

    setBusy(false)

    setAuthMessage(
      result.error
        ? errText(result.error.message)
        : authMode === 'signup'
          ? L('Account created. If email confirmation is on, check your inbox.', 'Cuenta creada. Si está activada la confirmación por correo, revisa tu bandeja.')
          : L('Signed in.', 'Sesión iniciada.')
    )
  }

  async function createProject(e: FormEvent) {
    e.preventDefault()
    if (!supabase || !user || !projectTitle.trim()) return

    setBusy(true)
    setNotice('')

    let created: Project | null = null
    let failure = ''

    if (partnerId) {
      // Crea el proyecto y agrega a la otra persona en un solo paso (migración 005).
      const { data, error } = await supabase.rpc('create_project_with_partner', {
        p_title: projectTitle.trim(),
        p_instructions: instructions.trim(),
        p_partner: partnerId
      })
      if (error || !data) failure = error ? errText(error.message) : ''
      else created = data as Project
    } else {
      const { data, error } = await supabase
        .from('projects')
        .insert({
          title: projectTitle.trim(),
          instructions: instructions.trim(),
          created_by: user.id
        })
        .select()
        .single()

      if (error || !data) {
        failure = error ? errText(error.message) : ''
      } else {
        const { error: memberError } = await supabase
          .from('project_members')
          .insert({ project_id: data.id, user_id: user.id })
        if (memberError) failure = errText(memberError.message)
        else created = data as Project
      }
    }

    setBusy(false)

    if (!created) {
      setNotice(failure || L('The project could not be created.', 'No se pudo crear el proyecto.'))
      return
    }

    partnerMemory.set(partnerId || 'none')
    const partner = partners.find(x => x.user_id === partnerId)
    setShowNew(false)
    setProjectTitle('')
    setInstructions('')
    await loadProjects()
    openProject(created)
    if (partner) {
      setToast(`${L('Project shared with', 'Proyecto compartido con')} ${partner.email}`)
    }
  }

  async function makeInvite() {
    if (!supabase || !active) return

    setBusy(true)
    setInviteMessage('')

    const { data, error } = await supabase.rpc(
      'create_project_invite',
      { p_project_id: active.id }
    )

    setBusy(false)

    if (error) {
      setInviteMessage(errText(error.message))
      return
    }

    const code = String(data)
    setInviteCode(code)

    const invitationUrl = inviteUrl(code)

    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(invitationUrl)
        setInviteMessage(L('Invitation link created and copied. Share it with the other person.', 'Enlace de invitación creado y copiado. Compártelo con la otra persona.'))
      } else {
        setInviteMessage(L('Invitation created. Press Copy link to share it.', 'Invitación creada. Pulsa Copiar enlace para compartirla.'))
      }
    } catch {
      setInviteMessage(L('Invitation created. Press Copy link to share it.', 'Invitación creada. Pulsa Copiar enlace para compartirla.'))
    }
  }

  async function joinWithCode(code: string) {
    if (!supabase) return

    setBusy(true)
    setInviteMessage('')

    const { data, error } = await supabase.rpc(
      'join_project_invite',
      { p_code: code }
    )

    setBusy(false)
    pendingInvite.clear()
    clearInviteFromUrl()

    if (error) {
      setInviteMessage(errText(error.message))
      setInviteInput(code)
    } else {
      setInviteMessage(L('You joined the project.', 'Te has unido al proyecto.'))
      loadPartners()
      setInviteInput('')
      await loadProjects()

      const project = data as Project | null
      if (project?.id) {
        openProject(project)
      }
    }
  }

  // Al abrir un enlace de invitación, guarda el código para usarlo después del login.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('invite')
    if (code) {
      pendingInvite.set(code)
      setInviteInput(code)
    }
  }, [])

  // En cuanto hay sesión y una invitación pendiente, se une automáticamente.
  useEffect(() => {
    if (!user) return
    const code = pendingInvite.get()
    if (!code) return
    pendingInvite.clear() // evita un segundo intento con el mismo código de un solo uso
    joinWithCode(code)
  }, [user?.id])

  async function setProjectStatus(project: Project, status: Project['status']) {
    if (!supabase) return

    setBusy(true)
    setNotice('')

    const { data, error } = await supabase
      .from('projects')
      .update({
        status,
        completed_at: status === 'completed' ? new Date().toISOString() : null
      })
      .eq('id', project.id)
      .select()
      .single()

    setBusy(false)

    if (error) {
      setNotice(error.message)
      return
    }

    setActive(data as Project)
    await loadProjects()
  }

  async function deleteProject(project: Project) {
    if (!supabase || !user) return

    const ok = window.confirm(
      L(
        `Delete "${project.title}"?\n\nIts files, comments and invitations will be deleted for both participants. This cannot be undone.`,
        `¿Eliminar "${project.title}"?\n\nSe borrarán para ambos participantes los archivos, comentarios e invitaciones. Esta acción no se puede deshacer.`
      )
    )
    if (!ok) return

    setBusy(true)
    setNotice('')

    // Primero los archivos del bucket; los registros se borran en cascada con el proyecto.
    const { data: rows } = await supabase
      .from('project_files')
      .select('storage_path')
      .eq('project_id', project.id)

    const paths = (rows || []).map(r => r.storage_path as string)
    if (paths.length) {
      const { error: storageError } = await supabase.storage
        .from('project-files')
        .remove(paths)

      if (storageError) {
        setBusy(false)
        setNotice(`${L('The files could not be deleted', 'No se pudieron borrar los archivos')}: ${errText(storageError.message)}`)
        return
      }
    }

    const { error } = await supabase
      .from('projects')
      .delete()
      .eq('id', project.id)

    setBusy(false)

    if (error) {
      setNotice(error.message)
      return
    }

    closeProject()
    setInviteCode('')
    setInviteMessage('')
    await loadProjects()
  }

  const checklist = useMemo(() => parseChecklist(active?.instructions ?? null), [active?.instructions])
  const activeProjects = projects.filter(p => p.status !== 'completed')
  const completedProjects = projects.filter(p => p.status === 'completed')

  async function sendComment(e: FormEvent) {
    e.preventDefault()

    if (!supabase || !user || !active || !comment.trim()) return

    const body = comment.trim()
    setComment('')

    const { data, error } = await supabase
      .from('comments')
      .insert({
        project_id: active.id,
        user_id: user.id,
        body
      })
      .select()
      .single()

    if (error) {
      setNotice(error.message)
      setComment(body)
    } else {
      setComments(prev =>
        prev.some(c => c.id === data.id)
          ? prev
          : [...prev, data as Comment]
      )
    }
  }

  // Enter envía; Shift + Enter hace un salto de línea.
  function onCommentKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      e.currentTarget.form?.requestSubmit()
    }
  }

  async function deleteComment(c: Comment) {
    if (!supabase) return
    if (!window.confirm(L('Delete this comment? It will also disappear for the other participant.', '¿Eliminar este comentario? También desaparecerá para el otro participante.'))) return

    setComments(prev => prev.filter(x => x.id !== c.id))
    const { error } = await supabase.from('comments').delete().eq('id', c.id)

    if (error) {
      setComments(prev => [...prev, c].sort((a, b) => a.created_at.localeCompare(b.created_at)))
      setNotice(`${L('The comment could not be deleted', 'No se pudo eliminar el comentario')}: ${errText(error.message)}`)
    }
  }

  async function uploadFiles(list: FileList | null) {
    if (!supabase || !user || !active || !list?.length) return

    setBusy(true)
    setNotice('')

    for (const file of Array.from(list)) {
      const safeName = file.name.replace(/[^\w.\-() ]/g, '_')
      const path = `${active.id}/${crypto.randomUUID()}-${safeName}`

      const { error: uploadError } = await supabase.storage
        .from('project-files')
        .upload(path, file)

      if (uploadError) {
        setNotice(`${L('Error uploading', 'Error al subir')} ${file.name}: ${errText(uploadError.message)}`)
        continue
      }

      const { error: rowError } = await supabase
        .from('project_files')
        .insert({
          project_id: active.id,
          user_id: user.id,
          name: file.name,
          storage_path: path,
          mime_type: file.type || null,
          size: file.size
        })

      if (rowError) {
        setNotice(`${L('File uploaded, but its record was not saved', 'Archivo subido, pero no se guardó su registro')}: ${errText(rowError.message)}`)
      }
    }

    const { data } = await supabase
      .from('project_files')
      .select('*')
      .eq('project_id', active.id)
      .order('created_at', { ascending: false })

    setFiles(data || [])
    setBusy(false)
  }

  // Descarga el archivo a la computadora. En Chrome/Edge de escritorio pregunta dónde
  // guardarlo; en los demás navegadores va a la carpeta de descargas.
  async function downloadFile(file: ProjectFile) {
    if (!supabase) return
    setNotice('')

    // El selector debe abrirse antes de esperar la descarga: el navegador solo lo
    // permite justo después del clic.
    let handle: any = null
    const picker = (window as any).showSaveFilePicker
    if (typeof picker === 'function') {
      try {
        handle = await picker({ suggestedName: file.name })
      } catch (err: any) {
        if (err?.name === 'AbortError') return // la persona canceló
        handle = null
      }
    }

    const { data, error } = await supabase.storage
      .from('project-files')
      .download(file.storage_path)

    if (error || !data) {
      setNotice(`${L('Could not download', 'No se pudo descargar')} ${file.name}: ${error ? errText(error.message) : L('no data', 'sin datos')}`)
      return
    }

    if (handle) {
      try {
        const writable = await handle.createWritable()
        await writable.write(data)
        await writable.close()
        setToast(`${file.name} ${L('saved', 'guardado')}`)
        return
      } catch { /* si falla, se usa la descarga normal */ }
    }

    const url = URL.createObjectURL(data)
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  const isImage = (f: ProjectFile) => Boolean(f.mime_type?.startsWith('image/'))
  const markBroken = (id: string) => setBrokenImages(prev => new Set(prev).add(id))

  // Pide (o renueva) las URLs firmadas de las imágenes. Duran 1 hora; se renuevan a los 50 min.
  useEffect(() => {
    const client = supabase
    if (!client) return
    const now = Date.now()
    const missing = files.filter(f => isImage(f) && (!thumbs[f.id] || now - thumbs[f.id].at > 50 * 60 * 1000))
    if (!missing.length) return

    let cancelled = false
    const idByPath = new Map(missing.map(f => [f.storage_path, f.id]))
    client.storage
      .from('project-files')
      .createSignedUrls(missing.map(f => f.storage_path), 3600)
      .then(({ data }) => {
        if (cancelled || !data) return
        setThumbs(prev => {
          const next = { ...prev }
          data.forEach(d => {
            const id = d.path ? idByPath.get(d.path) : undefined
            if (id && d.signedUrl) next[id] = { url: d.signedUrl, at: Date.now() }
          })
          return next
        })
      })
    return () => { cancelled = true }
  }, [files])

  const imageFiles = files.filter(isImage)

  function stepPreview(dir: -1 | 1) {
    if (!preview || imageFiles.length < 2) return
    const i = imageFiles.findIndex(f => f.id === preview.id)
    setPreview(imageFiles[(i + dir + imageFiles.length) % imageFiles.length])
  }

  // Teclado en la vista ampliada: Esc cierra, flechas cambian de imagen.
  useEffect(() => {
    if (!preview) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setPreview(null)
      if (e.key === 'ArrowLeft') stepPreview(-1)
      if (e.key === 'ArrowRight') stepPreview(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview, files])

  // Si la imagen abierta se borra (también desde el otro dispositivo), se cierra la vista.
  useEffect(() => {
    if (preview && !files.some(f => f.id === preview.id)) setPreview(null)
  }, [files, preview])

  async function deleteFile(file: ProjectFile) {
    if (!supabase) return
    if (!window.confirm(L(`Delete "${file.name}"? It will be deleted for both participants.`, `¿Eliminar "${file.name}"? Se borrará para ambos participantes.`))) return

    setBusy(true)
    setNotice('')

    const { error: storageError } = await supabase.storage
      .from('project-files')
      .remove([file.storage_path])

    if (storageError) {
      setBusy(false)
      setNotice(`${L('Could not delete', 'No se pudo eliminar')} ${file.name}: ${errText(storageError.message)}`)
      return
    }

    const { error } = await supabase.from('project_files').delete().eq('id', file.id)
    setBusy(false)

    if (error) {
      setNotice(`${L('The file was deleted, but not its record', 'El archivo se borró, pero no su registro')}: ${errText(error.message)}`)
      return
    }

    setFiles(prev => prev.filter(f => f.id !== file.id))
  }

  async function toggleSound() {
    const next = !soundOn
    setSoundOn(next)
    soundPref.set(next)
    unlockAudio()
  }

  async function enableNotifications() {
    setNotifPerm(await requestNotifications())
  }

  async function installApp() {
    if (!installPrompt) return

    installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }

  const fileIcon = (mime: string | null) =>
    mime?.startsWith('image/')
      ? <FileImage />
      : mime?.startsWith('video/')
        ? <Film />
        : mime?.includes('pdf') || mime?.includes('text')
          ? <FileText />
          : <File />

  const commentsSorted = useMemo(() => comments, [comments])

  if (!configured) return <SetupScreen />

  if (!user) {
    return (
      <main className="auth-wrap">
        <div className="auth-lang"><LangToggle lang={lang} onChange={changeLang} /></div>
        <div className="brand">
          <div className="brand-mark"><ArrowLeftRight /></div>
          <div>
            <h1>TwoWorkking</h1>
            <p>{L('Two people. One workspace. Better results.', 'Dos personas. Un espacio. Mejores resultados.')}</p>
          </div>
        </div>

        <section className="auth-card">
          <div className="eyebrow">{L('COLLABORATIVE WORKSPACE', 'ESPACIO DE TRABAJO COLABORATIVO')}</div>
          <h2>{authMode === 'login' ? L('Welcome back', 'Bienvenido de nuevo') : L('Create account', 'Crear cuenta')}</h2>
          <p className="muted">{L('Open your shared projects and work in real time.', 'Accede a tus proyectos compartidos y trabaja en tiempo real.')}</p>

          {inviteInput && (
            <p className="notice">
              {L('You were invited to a project. Sign in or create an account and you will join automatically.', 'Te invitaron a un proyecto. Inicia sesión o crea una cuenta y te unirás automáticamente.')}
            </p>
          )}

          <form onSubmit={authenticate} className="stack">
            <label>
              {L('Email', 'Correo electrónico')}
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder={L('you@email.com', 'tu@correo.com')}
              />
            </label>

            <label>
              {L('Password', 'Contraseña')}
              <input
                type="password"
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                minLength={6}
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder={L('At least 6 characters', 'Mínimo 6 caracteres')}
              />
            </label>

            <button className="primary" disabled={busy}>
              {busy
                ? L('Working…', 'Procesando…')
                : authMode === 'login'
                  ? L('Sign in', 'Iniciar sesión')
                  : L('Create account', 'Crear cuenta')}
            </button>
          </form>

          {authMessage && <p className="notice">{authMessage}</p>}

          <p className="switch-auth">
            {authMode === 'login' ? L('First time here?', '¿Primera vez aquí?') : L('Already have an account?', '¿Ya tienes una cuenta?')}{' '}
            <button
              className="text-button"
              onClick={() => {
                setAuthMode(authMode === 'login' ? 'signup' : 'login')
                setAuthMessage('')
              }}
            >
              {authMode === 'login' ? L('Create account', 'Crear cuenta') : L('Sign in', 'Iniciar sesión')}
            </button>
          </p>
        </section>

        <footer>
          {L('Private by invitation · Both participants have the same permissions', 'Privado por invitación · Los dos participantes tienen los mismos permisos')}
        </footer>
        <StudioCredit variant="in-auth" />
      </main>
    )
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${active ? 'sidebar-hidden-mobile' : ''}`}>
        <div className="brand compact">
          <div className="brand-mark"><ArrowLeftRight /></div>
          <div>
            <h1>TwoWorkking</h1>
            <p>{L('Shared workspace', 'Workspace compartido')}</p>
          </div>
        </div>

        <div className="profile">
          <div className="avatar">{initials(user.email)}</div>
          <div className="profile-info">
            <strong>{user.email}</strong>
            <span>{L('Participant · Full access', 'Participante · Acceso completo')}</span>
          </div>
          <button
            title={L('Sign out', 'Cerrar sesión')}
            className="icon-button"
            onClick={() => supabase?.auth.signOut()}
          >
            <LogOut size={17} />
          </button>
        </div>

        <div className="sidebar-heading">
          <span>{L('YOUR PROJECTS', 'TUS PROYECTOS')}</span>
          <button
            className="icon-button"
            onClick={() => setShowNew(true)}
            title={L('New project', 'Nuevo proyecto')}
          >
            <Plus size={18} />
          </button>
        </div>

        <div className="project-list">
          {activeProjects.map(p => (
            <button
              key={p.id}
              className={`project-link ${active?.id === p.id ? 'selected' : ''}`}
              onClick={() => openProject(p)}
            >
              <span className="project-dot" />
              <span>{p.title}</span>
              <ChevronRight size={15} />
            </button>
          ))}

          {!activeProjects.length && (
            <p className="empty-small">
              {completedProjects.length ? L('No projects in progress.', 'No tienes proyectos en curso.') : L('You have no projects yet.', 'Todavía no tienes proyectos.')}
            </p>
          )}
        </div>

        {completedProjects.length > 0 && (
          <>
            <div className="sidebar-heading">
              <span>{L('FINISHED', 'TERMINADOS')}</span>
            </div>
            <div className="project-list">
              {completedProjects.map(p => (
                <button
                  key={p.id}
                  className={`project-link completed ${active?.id === p.id ? 'selected' : ''}`}
                  onClick={() => openProject(p)}
                >
                  <CheckCircle2 size={13} className="project-check" />
                  <span>{p.title}</span>
                  <ChevronRight size={15} />
                </button>
              ))}
            </div>
          </>
        )}

        <button className="outline full" onClick={() => setShowNew(true)}>
          <FolderPlus size={17} /> {L('Create project', 'Crear proyecto')}
        </button>


        <StudioCredit variant="in-sidebar" />
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <span className="live-dot" />
            <span>{L('Real-time sync', 'Sincronización en tiempo real')}</span>
          </div>

          <div className="top-actions">
            <LangToggle lang={lang} onChange={changeLang} />
            {installPrompt && (
              <button className="secondary small" onClick={installApp}>
                {L('Install app', 'Instalar aplicación')}
              </button>
            )}
            {notifPerm === 'default' && (
              <button className="secondary small" onClick={enableNotifications}>
                {L('Turn on notifications', 'Activar notificaciones')}
              </button>
            )}
            <button
              className={`icon-button sound-toggle ${soundOn ? 'on' : ''}`}
              title={soundOn ? L('Alert sound on (click to mute)', 'Sonido de avisos activado (clic para silenciar)') : L('Alert sound muted (click to turn on)', 'Sonido de avisos silenciado (clic para activar)')}
              aria-label={soundOn ? L('Mute alerts', 'Silenciar avisos') : L('Turn on alert sound', 'Activar sonido de avisos')}
              onClick={toggleSound}
            >
              {soundOn ? <Bell size={18} /> : <BellOff size={18} />}
            </button>
            <a
              className="icon-button help"
              href={manualUrl()}
              target="_blank"
              rel="noopener"
              title={L('User guide (PDF)', 'Manual de uso (PDF)')}
              aria-label={L('Open the user guide in PDF', 'Abrir el manual de uso en PDF')}
            >
              <CircleHelp size={18} />
            </a>
          </div>
        </header>

        {!active ? (
          <section className="welcome">
            <div className="welcome-icon"><Users size={30} /></div>
            <div className="eyebrow">{L('COLLABORATION WITHOUT BARRIERS', 'COLABORACIÓN SIN BARRERAS')}</div>
            <h2>
              {L('A space to create,', 'Un espacio para crear,')}<br />
              <span>{L('review and improve together.', 'revisar y mejorar juntos.')}</span>
            </h2>
            <p>
              {L(
                'Upload files, share instructions and turn every comment into an improvement. Both participants can do the same things.',
                'Suban archivos, compartan instrucciones y conviertan cada observación en una mejora. Los dos participantes tienen las mismas capacidades.'
              )}
            </p>

            <div className="welcome-actions">
              <button className="primary" onClick={() => setShowNew(true)}>
                <Plus size={18} /> {L('Create project', 'Crear proyecto')}
              </button>
            </div>

            {inviteMessage && <div className="notice">{inviteMessage}</div>}

            <div className="feature-row">
              <div>
                <CloudUpload />
                <strong>{L('Share files', 'Compartir archivos')}</strong>
                <span>{L('Documents, images and videos', 'Documentos, imágenes y videos')}</span>
              </div>
              <div>
                <MessageSquare />
                <strong>{L('Comment live', 'Comentar en vivo')}</strong>
                <span>{L('Synced comments', 'Observaciones sincronizadas')}</span>
              </div>
              <div>
                <RefreshCw />
                <strong>{L('Improve together', 'Mejorar juntos')}</strong>
                <span>{L('History and follow-up', 'Historial y seguimiento')}</span>
              </div>
            </div>
          </section>
        ) : (
          <section className="workspace">
            <div className="workspace-head">
              <button className="back-button" onClick={closeProject} title={L('Close the project and go back to the list', 'Cerrar el proyecto y volver a la lista')}>
                <ArrowLeftRight size={16} /> {L('Projects', 'Proyectos')}
              </button>

              <div className="project-title-row">
                <div>
                  <div className="eyebrow">
                    {active.status === 'completed' ? L('FINISHED PROJECT', 'PROYECTO TERMINADO') : L('SHARED SPACE', 'ESPACIO COMPARTIDO')}
                  </div>
                  <h2>{active.title}</h2>
                  {active.status === 'completed' && active.completed_at && (
                    <span className="completed-badge">
                      <CheckCircle2 size={13} /> {L('Finished on', 'Terminado el')} {formatDate(active.completed_at)}
                    </span>
                  )}
                </div>

                <div className="project-actions">
                  {active.status !== 'completed' && (
                    <button className="secondary" onClick={makeInvite} disabled={busy}>
                      <Users size={17} /> {L('Invite participant', 'Invitar participante')}
                    </button>
                  )}

                  {active.status === 'completed' ? (
                    <button
                      className="secondary"
                      onClick={() => setProjectStatus(active, 'active')}
                      disabled={busy}
                    >
                      <RotateCcw size={17} /> {L('Reopen', 'Reabrir')}
                    </button>
                  ) : (
                    <button
                      className="secondary"
                      onClick={() => setProjectStatus(active, 'completed')}
                      disabled={busy}
                    >
                      <CheckCircle2 size={17} /> {L('Mark as finished', 'Marcar como terminado')}
                    </button>
                  )}

                  {active.created_by === user.id && (
                    <button
                      className="danger"
                      onClick={() => deleteProject(active)}
                      disabled={busy}
                      title={L('Only the person who created the project can delete it', 'Solo quien creó el proyecto puede eliminarlo')}
                    >
                      <Trash2 size={17} /> {L('Delete', 'Eliminar')}
                    </button>
                  )}
                </div>
              </div>

              <div className="instructions">
                <div className="instructions-icon"><FileText size={19} /></div>
                <div className="instructions-body">
                  <div className="instructions-head">
                    <strong>{L('Review instructions', 'Instrucciones de revisión')}</strong>
                    {!editingInstr && (
                      <button className="text-button" onClick={startEditInstructions}>
                        <Pencil size={13} /> {checklist.length ? L('Edit', 'Editar') : L('Add', 'Agregar')}
                      </button>
                    )}
                  </div>

                  {editingInstr ? (
                    <div className="instr-editor">
                      <FormatToolbar
                        target={instrFieldRef}
                        onChange={value => instrFocusId && updateDraft(instrFocusId, value)}
                      />
                      {draftItems.map((d, i) => (
                        <div className="instr-item" key={d.id}>
                        <div className="instr-row">
                          <span className="instr-num">{i + 1}</span>
                          <input
                            value={d.text}
                            autoFocus={!d.text}
                            placeholder={L('Write the item to review', 'Escribe el punto a revisar')}
                            onFocus={e => {
                              instrFieldRef.current = e.currentTarget
                              setInstrFocusId(d.id)
                            }}
                            onChange={e => updateDraft(d.id, e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                addDraft(i + 1)
                              }
                            }}
                          />
                          <button
                            className={`icon-button ${d.url ? 'has-url' : ''}`}
                            title={d.url ? L('Edit site address', 'Editar dirección del sitio') : L('Add the address of the site to review', 'Agregar dirección del sitio a revisar')}
                            onClick={() => toggleDraftUrl(d.id)}
                          >
                            <Globe size={15} />
                          </button>
                          <button className="icon-button" title={L('Move up', 'Subir')} disabled={i === 0} onClick={() => moveDraft(i, -1)}>
                            <ArrowUp size={15} />
                          </button>
                          <button className="icon-button" title={L('Move down', 'Bajar')} disabled={i === draftItems.length - 1} onClick={() => moveDraft(i, 1)}>
                            <ArrowDown size={15} />
                          </button>
                          <button className="icon-button remove" title={L('Delete item', 'Borrar punto')} onClick={() => removeDraft(d.id)}>
                            <Trash2 size={15} />
                          </button>
                        </div>
                        {(d.showUrl || d.url) && (
                          <div className="instr-url">
                            <Globe size={13} />
                            <input
                              type="url"
                              inputMode="url"
                              value={d.url}
                              autoFocus={d.showUrl && !d.url}
                              placeholder={L('https://site-to-review.com/page', 'https://sitio-a-revisar.com/pagina')}
                              onChange={e => updateDraftUrl(d.id, e.target.value)}
                            />
                            {d.url && (
                              <button className="icon-button remove" title={L('Remove address', 'Quitar dirección')} onClick={() => {
                                updateDraftUrl(d.id, '')
                                toggleDraftUrl(d.id)
                              }}>
                                <X size={14} />
                              </button>
                            )}
                          </div>
                        )}
                        </div>
                      ))}

                      <button className="text-button add-item" onClick={() => addDraft(draftItems.length)}>
                        <Plus size={14} /> {L('Add item', 'Agregar punto')}
                      </button>

                      <div className="instr-actions">
                        <button className="secondary small" onClick={() => setEditingInstr(false)} disabled={busy}>
                          {L('Cancel', 'Cancelar')}
                        </button>
                        <button className="primary small" onClick={saveInstructions} disabled={busy}>
                          {busy ? L('Saving…', 'Guardando…') : L('Save instructions', 'Guardar instrucciones')}
                        </button>
                      </div>
                    </div>
                  ) : checklist.length ? (
                    <>
                      <span className="checklist-progress">
                        {checklist.filter(i => checks.has(i)).length} {L('of', 'de')} {checklist.length} {L('reviewed', 'revisados')}
                      </span>
                      <ul className="checklist">
                        {checklist.map(item => {
                          const { text, url } = splitItemUrl(item)
                          return (
                            <li key={item}>
                              <label className={checks.has(item) ? 'done' : ''}>
                                <input
                                  type="checkbox"
                                  checked={checks.has(item)}
                                  onChange={() => toggleCheck(item)}
                                />
                                <span>{renderInline(text, item)}</span>
                              </label>
                              {url && (
                                <a className="item-link" href={url} target="_blank" rel="noreferrer noopener" title={url}>
                                  <Globe size={12} /> {hostname(url)} <ExternalLink size={11} />
                                </a>
                              )}
                            </li>
                          )
                        })}
                      </ul>
                    </>
                  ) : (
                    <p>{L('No instructions have been added to this project.', 'No se han añadido instrucciones para este proyecto.')}</p>
                  )}
                </div>
              </div>

              {inviteMessage && (
                <div className="notice">
                  {inviteMessage}{' '}
                  {inviteCode && (
                    <button
                      className="text-button"
                      onClick={async () => {
                        const invitationUrl = inviteUrl(inviteCode)

                        try {
                          await navigator.clipboard.writeText(invitationUrl)
                          setInviteMessage(L('Link copied. You can share it now.', 'Enlace copiado. Ya puedes compartirlo.'))
                        } catch {
                          setInviteMessage(`${L('Copy this link', 'Copia este enlace')}: ${invitationUrl}`)
                        }
                      }}
                    >
                      {L('Copy link', 'Copiar enlace')}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="workspace-grid">
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h3>{L('Shared files', 'Archivos compartidos')}</h3>
                    <p>{files.length} {L('item(s) · visible to both', 'elemento(s) · visibles para ambos')}</p>
                  </div>

                  <label className="upload-button">
                    <CloudUpload size={17} /> {L('Upload files', 'Subir archivos')}
                    <input
                      type="file"
                      multiple
                      onChange={e => uploadFiles(e.target.files)}
                    />
                  </label>
                </div>

                <div className="file-list">
                  {files.map(f => (
                    <div className="file-row" key={f.id}>
                      {isImage(f) && thumbs[f.id] && !brokenImages.has(f.id) ? (
                        <button className="file-thumb" title={L('View image', 'Ver imagen')} onClick={() => setPreview(f)}>
                          <img src={thumbs[f.id].url} alt="" loading="lazy" onError={() => markBroken(f.id)} />
                        </button>
                      ) : (
                        <div className="file-icon">{fileIcon(f.mime_type)}</div>
                      )}
                      <div className="file-meta">
                        {isImage(f) ? (
                          <button className="file-name-link" onClick={() => setPreview(f)} title={L('View image', 'Ver imagen')}>
                            {f.name}
                          </button>
                        ) : (
                          <strong>{f.name}</strong>
                        )}
                        <span>
                          {formatSize(f.size)} · {formatDateTime(f.created_at)}
                        </span>
                      </div>
                      <button
                        className="icon-button"
                        title={L('Download to your computer', 'Descargar a la computadora')}
                        onClick={() => downloadFile(f)}
                      >
                        <Download size={18} />
                      </button>
                      <button
                        className="icon-button file-delete"
                        title={L('Delete file', 'Eliminar archivo')}
                        onClick={() => deleteFile(f)}
                        disabled={busy}
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                  ))}

                  {!files.length && (
                    <div className="empty-state">
                      <CloudUpload size={28} />
                      <strong>{L('No files yet', 'Aún no hay archivos')}</strong>
                      <span>
                        {L('Upload documents, images, videos or other materials to review them.', 'Sube documentos, imágenes, videos u otros materiales para revisarlos.')}
                      </span>
                    </div>
                  )}
                </div>
              </section>

              <section className="panel comments-panel">
                <div className="panel-head">
                  <div>
                    <h3>{L('Comments', 'Observaciones')}</h3>
                    <p>{comments.length} {L('comment(s) · live updates', 'comentario(s) · actualización en vivo')}</p>
                  </div>
                  <span className="live-pill">
                    <span className="live-dot" /> {L('Live', 'En vivo')}
                  </span>
                </div>

                <div className="comment-list">
                  {commentsSorted.map(c => (
                    <article
                      className={`comment ${c.user_id === user.id ? 'mine' : ''}`}
                      key={c.id}
                    >
                      <div className="comment-avatar">
                        {c.user_id === user.id ? initials(user.email) : '2'}
                      </div>

                      <div className="comment-body">
                        <div className="comment-by">
                          <strong>{c.user_id === user.id ? L('You', 'Tú') : L('Participant', 'Participante')}</strong>
                          <time>{formatDateTime(c.created_at)}</time>
                          {c.user_id === user.id && (
                            <button
                              className="icon-button comment-delete"
                              title={L('Delete comment', 'Eliminar comentario')}
                              onClick={() => deleteComment(c)}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                        <RichText text={c.body} />
                      </div>
                    </article>
                  ))}

                  {!comments.length && (
                    <div className="empty-state compact-empty">
                      <MessageSquare size={25} />
                      <strong>{L('Start the conversation', 'Inicien la conversación')}</strong>
                      <span>{L('Comments from both of you will appear here.', 'Las observaciones de ambos aparecerán aquí.')}</span>
                    </div>
                  )}
                </div>

                <form className="comment-form" onSubmit={sendComment}>
                  <FormatToolbar target={commentRef} onChange={setComment} allowList />
                  <textarea
                    ref={commentRef}
                    value={comment}
                    onChange={e => setComment(e.target.value)}
                    onKeyDown={onCommentKeyDown}
                    placeholder={L('Write a comment, correction or proposal…', 'Escribe una observación, corrección o propuesta…')}
                    rows={3}
                  />
                  <div>
                    <span>
                      {L('Enter to send · Shift + Enter for a new line', 'Enter para enviar · Shift + Enter para nueva línea')}
                    </span>
                    <button className="primary send" disabled={!comment.trim()}>
                      <Send size={16} /> {L('Send', 'Enviar')}
                    </button>
                  </div>
                </form>
              </section>
            </div>

            {notice && <div className="notice">{notice}</div>}
          </section>
        )}
      </main>

      {preview && (
        <div
          className="lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`${L('Preview of', 'Vista previa de')} ${preview.name}`}
          onMouseDown={e => { if (e.target === e.currentTarget) setPreview(null) }}
        >
          <div className="lightbox-bar">
            <div className="lightbox-title">
              <strong>{preview.name}</strong>
              <span>
                {formatSize(preview.size)}
                {imageFiles.length > 1 && ` · ${imageFiles.findIndex(f => f.id === preview.id) + 1} ${L('of', 'de')} ${imageFiles.length}`}
              </span>
            </div>
            <button className="lightbox-btn" title={L('Download to your computer', 'Descargar a la computadora')} onClick={() => downloadFile(preview)}>
              <Download size={18} />
            </button>
            <button className="lightbox-btn" title={L('Close (Esc)', 'Cerrar (Esc)')} onClick={() => setPreview(null)}>
              <X size={20} />
            </button>
          </div>

          {imageFiles.length > 1 && (
            <button className="lightbox-nav prev" title={L('Previous (←)', 'Anterior (←)')} onClick={() => stepPreview(-1)}>
              <ChevronLeft size={26} />
            </button>
          )}

          {brokenImages.has(preview.id) ? (
            <div className="lightbox-message">
              {L(
                'This image cannot be shown in the browser (for example, HEIC photos from an iPhone). Download it to view it.',
                'Esta imagen no se puede mostrar en el navegador (por ejemplo, fotos HEIC del iPhone). Descárgala para verla.'
              )}
            </div>
          ) : thumbs[preview.id] ? (
            <img
              className="lightbox-img"
              src={thumbs[preview.id].url}
              alt={preview.name}
              onError={() => markBroken(preview.id)}
            />
          ) : (
            <div className="lightbox-message">{L('Loading image…', 'Cargando imagen…')}</div>
          )}

          {imageFiles.length > 1 && (
            <button className="lightbox-nav next" title={L('Next (→)', 'Siguiente (→)')} onClick={() => stepPreview(1)}>
              <ChevronRight size={26} />
            </button>
          )}
        </div>
      )}

      {toast && (
        <div className="toast" role="status" onClick={() => setToast('')}>
          <Bell size={15} /> {toast}
        </div>
      )}

      {showNew && (
        <div
          className="modal-backdrop"
          onMouseDown={e => {
            if (e.target === e.currentTarget) setShowNew(false)
          }}
        >
          <section className="modal">
            <div className="modal-head">
              <div>
                <div className="eyebrow">{L('NEW WORKSPACE', 'NUEVO ESPACIO DE TRABAJO')}</div>
                <h2>{L('Create project', 'Crear proyecto')}</h2>
              </div>
              <button className="icon-button" onClick={() => setShowNew(false)}>
                <X />
              </button>
            </div>

            <form onSubmit={createProject} className="stack">
              <label>
                {L('Project name', 'Nombre del proyecto')}
                <input
                  required
                  autoFocus
                  value={projectTitle}
                  onChange={e => setProjectTitle(e.target.value)}
                  placeholder={L('E.g. Website review', 'Ej. Revisión de sitio web')}
                />
              </label>

              <label>
                {L('Work with', 'Trabajar con')}
                {partners.length > 0 ? (
                  <select value={partnerId} onChange={e => setPartnerId(e.target.value)}>
                    {partners.map(x => (
                      <option key={x.user_id} value={x.user_id}>{x.email}</option>
                    ))}
                    <option value="">{L('Only me (I will send an invitation later)', 'Solo yo (enviaré una invitación después)')}</option>
                  </select>
                ) : null}
                <small className="field-hint">
                  {partners.length > 0
                    ? L('The person you choose is added right away, with no invitation. Only people you have already shared a project with appear here.',
                        'La persona elegida queda agregada de inmediato, sin invitación. Solo aparecen personas con las que ya compartiste un proyecto.')
                    : L('The first time you work with someone, create the project and use Invite participant. After that, you can add them here directly.',
                        'La primera vez que trabajas con alguien, crea el proyecto y usa Invitar participante. Después podrás agregarlo aquí directamente.')}
                </small>
              </label>

              <label>
                {L('Review instructions', 'Instrucciones de revisión')}
                <FormatToolbar target={newInstrRef} onChange={setInstructions} />
                <textarea
                  ref={newInstrRef}
                  rows={4}
                  value={instructions}
                  onChange={e => setInstructions(e.target.value)}
                  placeholder={L('Write one item per line to see them as a checklist:\nCheck spelling\nTest links\nCheck on mobile', 'Escribe un punto por línea para verlos como checklist:\nRevisar ortografía\nComprobar enlaces\nValidar en celular')}
                />
                <small className="field-hint">{L('Each line becomes a checklist item. You can edit them later.', 'Cada línea será un punto de la lista de verificación. Después podrás editarlos.')}</small>
              </label>

              <button className="primary" disabled={busy}>
                {busy ? L('Creating…', 'Creando…') : L('Create shared project', 'Crear proyecto compartido')}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}

function SetupScreen() {
  return (
    <main className="auth-wrap">
      <div className="brand">
        <div className="brand-mark"><ArrowLeftRight /></div>
        <div>
          <h1>TwoWorkking</h1>
          <p>{L('Two people. One workspace. Better results.', 'Dos personas. Un espacio. Mejores resultados.')}</p>
        </div>
      </div>

      <section className="auth-card setup-card">
        <div className="welcome-icon"><ShieldCheck /></div>
        <h2>{L('Connect your workspace', 'Conecta tu espacio de trabajo')}</h2>
        <p className="muted">
          {L(
            'The app is ready. To turn on accounts, files and sync between devices, set up a free Supabase project.',
            'La aplicación está lista. Para activar cuentas, archivos y sincronización entre dispositivos, configura un proyecto gratuito de Supabase.'
          )}
        </p>

        <ol>
          <li>
            {L('Create a project at', 'Crea un proyecto en')}{' '}
            <a href="https://supabase.com" target="_blank" rel="noreferrer">
              supabase.com
            </a>.
          </li>
          <li>
            {L('In the SQL Editor, run the contents of', 'En el SQL Editor, ejecuta el contenido de')}{' '}
            <code>supabase/schema.sql</code> {L('included in this repository.', 'incluido en este repositorio.')}
          </li>
          <li>
            {L('That same SQL file also creates the storage bucket.', 'Crea un bucket de almacenamiento ejecutando también el SQL del archivo.')}
          </li>
          <li>
            {L('Copy the project URL and the anon/public key into a', 'Copia la URL del proyecto y la clave anon/public en un archivo')}{' '}
            <code>.env</code> {L('file, following', 'siguiendo')} <code>.env.example</code>.
          </li>
          <li>
            {L('Restart the app with', 'Reinicia la aplicación con')} <code>npm run dev</code>.
          </li>
        </ol>

        <div className="notice">
          {L('Never put the service_role key in the browser. Use only the anon/public key.', 'No pongas nunca la clave service_role en el navegador. Usa únicamente la clave anon/public.')}
        </div>
      </section>
    </main>
  )
}
