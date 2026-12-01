
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { supabase, configured, appUrl, inviteUrl, pendingInvite, parseChecklist, checklistToText, splitItemUrl, joinItemUrl } from './lib'
import { RichText, FormatToolbar, renderInline } from './richtext'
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

const MANUAL_URL = `${import.meta.env.BASE_URL}manual-twoworkking.pdf`
const STUDIO_URL = 'https://leimbekwebstudio.com'
const YEAR = new Date().getFullYear()

// Crédito de la empresa: barra lateral y pantalla de inicio de sesión.
function StudioCredit({ variant }: { variant: 'in-sidebar' | 'in-auth' }) {
  return (
    <div className={`studio-credit ${variant}`}>
      <div className="access-badge">
        <ShieldCheck size={15} />
        <span>Acceso privado y compartido</span>
      </div>
      <a className="studio-link" href={STUDIO_URL} target="_blank" rel="noreferrer noopener">
        Una app de <strong>Leimbek Web Studio</strong>
      </a>
      <small>© {YEAR} Leimbek Web Studio · Todos los derechos reservados</small>
    </div>
  )
}

export default function App() {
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

  async function loadProjects(): Promise<Project[]> {
    if (!supabase || !user) return []

    // Solo mis membresías: cada miembro puede ver la fila del otro participante,
    // y sin este filtro el proyecto compartido aparecía dos veces.
    const { data, error } = await supabase
      .from('project_members')
      .select('project:projects(id,title,instructions,created_at,created_by,status,completed_at)')
      .eq('user_id', user.id)

    if (error) {
      setNotice(error.message)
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
      setNotice(ce?.message || fe?.message || 'No se pudo cargar el proyecto.')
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
      setNotice(`No se pudieron guardar las instrucciones: ${error.message}`)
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
      setNotice(`No se pudo guardar la marca: ${error.message}`)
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
          setToast('Nueva observación del otro participante')
          announce('Nueva observación', c.body.slice(0, 140))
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
          setToast(`Nuevo archivo: ${f.name}`)
          announce('Nuevo archivo', f.name)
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
      result.error?.message ||
      (authMode === 'signup'
        ? 'Cuenta creada. Si está activada la confirmación por correo, revisa tu bandeja.'
        : 'Sesión iniciada.')
    )
  }

  async function createProject(e: FormEvent) {
    e.preventDefault()
    if (!supabase || !user || !projectTitle.trim()) return

    setBusy(true)

    const { data, error } = await supabase
      .from('projects')
      .insert({
        title: projectTitle.trim(),
        instructions: instructions.trim(),
        created_by: user.id
      })
      .select()
      .single()

    if (!error && data) {
      const { error: memberError } = await supabase
        .from('project_members')
        .insert({
          project_id: data.id,
          user_id: user.id
        })

      if (memberError) {
        setNotice(memberError.message)
      } else {
        setShowNew(false)
        setProjectTitle('')
        setInstructions('')
        await loadProjects()
        openProject(data as Project)
      }
    } else {
      setNotice(error?.message || 'No se pudo crear el proyecto.')
    }

    setBusy(false)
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
      setInviteMessage(error.message)
      return
    }

    const code = String(data)
    setInviteCode(code)

    const invitationUrl = inviteUrl(code)

    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(invitationUrl)
        setInviteMessage('Enlace de invitación creado y copiado. Compártelo con la otra persona.')
      } else {
        setInviteMessage('Invitación creada. Pulsa Copiar enlace para compartirla.')
      }
    } catch {
      setInviteMessage('Invitación creada. Pulsa Copiar enlace para compartirla.')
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
      setInviteMessage(error.message)
      setInviteInput(code)
    } else {
      setInviteMessage('Te has unido al proyecto.')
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
      `¿Eliminar "${project.title}"?\n\nSe borrarán para ambos participantes los archivos, comentarios e invitaciones. Esta acción no se puede deshacer.`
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
        setNotice(`No se pudieron borrar los archivos: ${storageError.message}`)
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
    if (!window.confirm('¿Eliminar este comentario? También desaparecerá para el otro participante.')) return

    setComments(prev => prev.filter(x => x.id !== c.id))
    const { error } = await supabase.from('comments').delete().eq('id', c.id)

    if (error) {
      setComments(prev => [...prev, c].sort((a, b) => a.created_at.localeCompare(b.created_at)))
      setNotice(`No se pudo eliminar el comentario: ${error.message}`)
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
        setNotice(`Error al subir ${file.name}: ${uploadError.message}`)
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
        setNotice(`Archivo subido, pero no se guardó su registro: ${rowError.message}`)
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
      setNotice(`No se pudo descargar ${file.name}: ${error?.message || 'sin datos'}`)
      return
    }

    if (handle) {
      try {
        const writable = await handle.createWritable()
        await writable.write(data)
        await writable.close()
        setToast(`${file.name} guardado`)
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
    if (!window.confirm(`¿Eliminar "${file.name}"? Se borrará para ambos participantes.`)) return

    setBusy(true)
    setNotice('')

    const { error: storageError } = await supabase.storage
      .from('project-files')
      .remove([file.storage_path])

    if (storageError) {
      setBusy(false)
      setNotice(`No se pudo eliminar ${file.name}: ${storageError.message}`)
      return
    }

    const { error } = await supabase.from('project_files').delete().eq('id', file.id)
    setBusy(false)

    if (error) {
      setNotice(`El archivo se borró, pero no su registro: ${error.message}`)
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
        <div className="brand">
          <div className="brand-mark"><ArrowLeftRight /></div>
          <div>
            <h1>TwoWorkking</h1>
            <p>Two people. One workspace. Better results.</p>
          </div>
        </div>

        <section className="auth-card">
          <div className="eyebrow">ESPACIO DE TRABAJO COLABORATIVO</div>
          <h2>{authMode === 'login' ? 'Bienvenido de nuevo' : 'Crear cuenta'}</h2>
          <p className="muted">Accede a tus proyectos compartidos y trabaja en tiempo real.</p>

          {inviteInput && (
            <p className="notice">
              Te invitaron a un proyecto. Inicia sesión o crea una cuenta y te unirás automáticamente.
            </p>
          )}

          <form onSubmit={authenticate} className="stack">
            <label>
              Correo electrónico
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="tu@correo.com"
              />
            </label>

            <label>
              Contraseña
              <input
                type="password"
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                minLength={6}
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
              />
            </label>

            <button className="primary" disabled={busy}>
              {busy
                ? 'Procesando…'
                : authMode === 'login'
                  ? 'Iniciar sesión'
                  : 'Crear cuenta'}
            </button>
          </form>

          {authMessage && <p className="notice">{authMessage}</p>}

          <p className="switch-auth">
            {authMode === 'login' ? '¿Primera vez aquí?' : '¿Ya tienes una cuenta?'}{' '}
            <button
              className="text-button"
              onClick={() => {
                setAuthMode(authMode === 'login' ? 'signup' : 'login')
                setAuthMessage('')
              }}
            >
              {authMode === 'login' ? 'Crear cuenta' : 'Iniciar sesión'}
            </button>
          </p>
        </section>

        <footer>
          Privado por invitación · Los dos participantes tienen los mismos permisos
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
            <p>Workspace compartido</p>
          </div>
        </div>

        <div className="profile">
          <div className="avatar">{initials(user.email)}</div>
          <div className="profile-info">
            <strong>{user.email}</strong>
            <span>Participante · Acceso completo</span>
          </div>
          <button
            title="Cerrar sesión"
            className="icon-button"
            onClick={() => supabase?.auth.signOut()}
          >
            <LogOut size={17} />
          </button>
        </div>

        <div className="sidebar-heading">
          <span>TUS PROYECTOS</span>
          <button
            className="icon-button"
            onClick={() => setShowNew(true)}
            title="Nuevo proyecto"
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
              {completedProjects.length ? 'No tienes proyectos en curso.' : 'Todavía no tienes proyectos.'}
            </p>
          )}
        </div>

        {completedProjects.length > 0 && (
          <>
            <div className="sidebar-heading">
              <span>TERMINADOS</span>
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
          <FolderPlus size={17} /> Crear proyecto
        </button>


        <StudioCredit variant="in-sidebar" />
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <span className="live-dot" />
            <span>Sincronización en tiempo real</span>
          </div>

          <div className="top-actions">
            {installPrompt && (
              <button className="secondary small" onClick={installApp}>
                Instalar aplicación
              </button>
            )}
            {notifPerm === 'default' && (
              <button className="secondary small" onClick={enableNotifications}>
                Activar notificaciones
              </button>
            )}
            <button
              className={`icon-button sound-toggle ${soundOn ? 'on' : ''}`}
              title={soundOn ? 'Sonido de avisos activado (clic para silenciar)' : 'Sonido de avisos silenciado (clic para activar)'}
              aria-label={soundOn ? 'Silenciar avisos' : 'Activar sonido de avisos'}
              onClick={toggleSound}
            >
              {soundOn ? <Bell size={18} /> : <BellOff size={18} />}
            </button>
            <a
              className="icon-button help"
              href={MANUAL_URL}
              target="_blank"
              rel="noopener"
              title="Manual de uso (PDF)"
              aria-label="Abrir el manual de uso en PDF"
            >
              <CircleHelp size={18} />
            </a>
          </div>
        </header>

        {!active ? (
          <section className="welcome">
            <div className="welcome-icon"><Users size={30} /></div>
            <div className="eyebrow">COLABORACIÓN SIN BARRERAS</div>
            <h2>
              Un espacio para crear,<br />
              <span>revisar y mejorar juntos.</span>
            </h2>
            <p>
              Suban archivos, compartan instrucciones y conviertan cada observación
              en una mejora. Los dos participantes tienen las mismas capacidades.
            </p>

            <div className="welcome-actions">
              <button className="primary" onClick={() => setShowNew(true)}>
                <Plus size={18} /> Crear proyecto
              </button>
            </div>

            {inviteMessage && <div className="notice">{inviteMessage}</div>}

            <div className="feature-row">
              <div>
                <CloudUpload />
                <strong>Compartir archivos</strong>
                <span>Documentos, imágenes y videos</span>
              </div>
              <div>
                <MessageSquare />
                <strong>Comentar en vivo</strong>
                <span>Observaciones sincronizadas</span>
              </div>
              <div>
                <RefreshCw />
                <strong>Mejorar juntos</strong>
                <span>Historial y seguimiento</span>
              </div>
            </div>
          </section>
        ) : (
          <section className="workspace">
            <div className="workspace-head">
              <button className="back-button" onClick={closeProject} title="Cerrar el proyecto y volver a la lista">
                <ArrowLeftRight size={16} /> Proyectos
              </button>

              <div className="project-title-row">
                <div>
                  <div className="eyebrow">
                    {active.status === 'completed' ? 'PROYECTO TERMINADO' : 'ESPACIO COMPARTIDO'}
                  </div>
                  <h2>{active.title}</h2>
                  {active.status === 'completed' && active.completed_at && (
                    <span className="completed-badge">
                      <CheckCircle2 size={13} /> Terminado el {new Date(active.completed_at).toLocaleDateString()}
                    </span>
                  )}
                </div>

                <div className="project-actions">
                  {active.status !== 'completed' && (
                    <button className="secondary" onClick={makeInvite} disabled={busy}>
                      <Users size={17} /> Invitar participante
                    </button>
                  )}

                  {active.status === 'completed' ? (
                    <button
                      className="secondary"
                      onClick={() => setProjectStatus(active, 'active')}
                      disabled={busy}
                    >
                      <RotateCcw size={17} /> Reabrir
                    </button>
                  ) : (
                    <button
                      className="secondary"
                      onClick={() => setProjectStatus(active, 'completed')}
                      disabled={busy}
                    >
                      <CheckCircle2 size={17} /> Marcar como terminado
                    </button>
                  )}

                  {active.created_by === user.id && (
                    <button
                      className="danger"
                      onClick={() => deleteProject(active)}
                      disabled={busy}
                      title="Solo quien creó el proyecto puede eliminarlo"
                    >
                      <Trash2 size={17} /> Eliminar
                    </button>
                  )}
                </div>
              </div>

              <div className="instructions">
                <div className="instructions-icon"><FileText size={19} /></div>
                <div className="instructions-body">
                  <div className="instructions-head">
                    <strong>Instrucciones de revisión</strong>
                    {!editingInstr && (
                      <button className="text-button" onClick={startEditInstructions}>
                        <Pencil size={13} /> {checklist.length ? 'Editar' : 'Agregar'}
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
                            placeholder="Escribe el punto a revisar"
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
                            title={d.url ? 'Editar dirección del sitio' : 'Agregar dirección del sitio a revisar'}
                            onClick={() => toggleDraftUrl(d.id)}
                          >
                            <Globe size={15} />
                          </button>
                          <button className="icon-button" title="Subir" disabled={i === 0} onClick={() => moveDraft(i, -1)}>
                            <ArrowUp size={15} />
                          </button>
                          <button className="icon-button" title="Bajar" disabled={i === draftItems.length - 1} onClick={() => moveDraft(i, 1)}>
                            <ArrowDown size={15} />
                          </button>
                          <button className="icon-button remove" title="Borrar punto" onClick={() => removeDraft(d.id)}>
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
                              placeholder="https://sitio-a-revisar.com/pagina"
                              onChange={e => updateDraftUrl(d.id, e.target.value)}
                            />
                            {d.url && (
                              <button className="icon-button remove" title="Quitar dirección" onClick={() => {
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
                        <Plus size={14} /> Agregar punto
                      </button>

                      <div className="instr-actions">
                        <button className="secondary small" onClick={() => setEditingInstr(false)} disabled={busy}>
                          Cancelar
                        </button>
                        <button className="primary small" onClick={saveInstructions} disabled={busy}>
                          {busy ? 'Guardando…' : 'Guardar instrucciones'}
                        </button>
                      </div>
                    </div>
                  ) : checklist.length ? (
                    <>
                      <span className="checklist-progress">
                        {checklist.filter(i => checks.has(i)).length} de {checklist.length} revisados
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
                    <p>No se han añadido instrucciones para este proyecto.</p>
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
                          setInviteMessage('Enlace copiado. Ya puedes compartirlo.')
                        } catch {
                          setInviteMessage(`Copia este enlace: ${invitationUrl}`)
                        }
                      }}
                    >
                      Copiar enlace
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="workspace-grid">
              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h3>Archivos compartidos</h3>
                    <p>{files.length} elemento(s) · visibles para ambos</p>
                  </div>

                  <label className="upload-button">
                    <CloudUpload size={17} /> Subir archivos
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
                        <button className="file-thumb" title="Ver imagen" onClick={() => setPreview(f)}>
                          <img src={thumbs[f.id].url} alt="" loading="lazy" onError={() => markBroken(f.id)} />
                        </button>
                      ) : (
                        <div className="file-icon">{fileIcon(f.mime_type)}</div>
                      )}
                      <div className="file-meta">
                        {isImage(f) ? (
                          <button className="file-name-link" onClick={() => setPreview(f)} title="Ver imagen">
                            {f.name}
                          </button>
                        ) : (
                          <strong>{f.name}</strong>
                        )}
                        <span>
                          {formatSize(f.size)} · {new Date(f.created_at).toLocaleString()}
                        </span>
                      </div>
                      <button
                        className="icon-button"
                        title="Descargar a la computadora"
                        onClick={() => downloadFile(f)}
                      >
                        <Download size={18} />
                      </button>
                      <button
                        className="icon-button file-delete"
                        title="Eliminar archivo"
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
                      <strong>Aún no hay archivos</strong>
                      <span>
                        Sube documentos, imágenes, videos u otros materiales para revisarlos.
                      </span>
                    </div>
                  )}
                </div>
              </section>

              <section className="panel comments-panel">
                <div className="panel-head">
                  <div>
                    <h3>Observaciones</h3>
                    <p>{comments.length} comentario(s) · actualización en vivo</p>
                  </div>
                  <span className="live-pill">
                    <span className="live-dot" /> En vivo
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
                          <strong>{c.user_id === user.id ? 'Tú' : 'Participante'}</strong>
                          <time>{new Date(c.created_at).toLocaleString()}</time>
                          {c.user_id === user.id && (
                            <button
                              className="icon-button comment-delete"
                              title="Eliminar comentario"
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
                      <strong>Inicien la conversación</strong>
                      <span>Las observaciones de ambos aparecerán aquí.</span>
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
                    placeholder="Escribe una observación, corrección o propuesta…"
                    rows={3}
                  />
                  <div>
                    <span>
                      Enter para enviar · Shift + Enter para nueva línea
                    </span>
                    <button className="primary send" disabled={!comment.trim()}>
                      <Send size={16} /> Enviar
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
          aria-label={`Vista previa de ${preview.name}`}
          onMouseDown={e => { if (e.target === e.currentTarget) setPreview(null) }}
        >
          <div className="lightbox-bar">
            <div className="lightbox-title">
              <strong>{preview.name}</strong>
              <span>
                {formatSize(preview.size)}
                {imageFiles.length > 1 && ` · ${imageFiles.findIndex(f => f.id === preview.id) + 1} de ${imageFiles.length}`}
              </span>
            </div>
            <button className="lightbox-btn" title="Descargar a la computadora" onClick={() => downloadFile(preview)}>
              <Download size={18} />
            </button>
            <button className="lightbox-btn" title="Cerrar (Esc)" onClick={() => setPreview(null)}>
              <X size={20} />
            </button>
          </div>

          {imageFiles.length > 1 && (
            <button className="lightbox-nav prev" title="Anterior (←)" onClick={() => stepPreview(-1)}>
              <ChevronLeft size={26} />
            </button>
          )}

          {brokenImages.has(preview.id) ? (
            <div className="lightbox-message">
              Esta imagen no se puede mostrar en el navegador (por ejemplo, fotos HEIC del iPhone).
              Descárgala para verla.
            </div>
          ) : thumbs[preview.id] ? (
            <img
              className="lightbox-img"
              src={thumbs[preview.id].url}
              alt={preview.name}
              onError={() => markBroken(preview.id)}
            />
          ) : (
            <div className="lightbox-message">Cargando imagen…</div>
          )}

          {imageFiles.length > 1 && (
            <button className="lightbox-nav next" title="Siguiente (→)" onClick={() => stepPreview(1)}>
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
                <div className="eyebrow">NUEVO ESPACIO DE TRABAJO</div>
                <h2>Crear proyecto</h2>
              </div>
              <button className="icon-button" onClick={() => setShowNew(false)}>
                <X />
              </button>
            </div>

            <form onSubmit={createProject} className="stack">
              <label>
                Nombre del proyecto
                <input
                  required
                  autoFocus
                  value={projectTitle}
                  onChange={e => setProjectTitle(e.target.value)}
                  placeholder="Ej. Revisión de sitio web"
                />
              </label>

              <label>
                Instrucciones de revisión
                <FormatToolbar target={newInstrRef} onChange={setInstructions} />
                <textarea
                  ref={newInstrRef}
                  rows={4}
                  value={instructions}
                  onChange={e => setInstructions(e.target.value)}
                  placeholder={'Escribe un punto por línea para verlos como checklist:\nRevisar ortografía\nComprobar enlaces\nValidar en celular'}
                />
                <small className="field-hint">Cada línea será un punto de la lista de verificación. Después podrás editarlos.</small>
              </label>

              <button className="primary" disabled={busy}>
                {busy ? 'Creando…' : 'Crear proyecto compartido'}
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
          <p>Two people. One workspace. Better results.</p>
        </div>
      </div>

      <section className="auth-card setup-card">
        <div className="welcome-icon"><ShieldCheck /></div>
        <h2>Conecta tu espacio de trabajo</h2>
        <p className="muted">
          La aplicación está lista. Para activar cuentas, archivos y sincronización
          entre dispositivos, configura un proyecto gratuito de Supabase.
        </p>

        <ol>
          <li>
            Crea un proyecto en{' '}
            <a href="https://supabase.com" target="_blank" rel="noreferrer">
              supabase.com
            </a>.
          </li>
          <li>
            En el SQL Editor, ejecuta el contenido de{' '}
            <code>supabase/schema.sql</code> incluido en este repositorio.
          </li>
          <li>
            Crea un bucket de almacenamiento ejecutando también el SQL del archivo.
          </li>
          <li>
            Copia la URL del proyecto y la clave anon/public en un archivo{' '}
            <code>.env</code>, siguiendo <code>.env.example</code>.
          </li>
          <li>
            Reinicia la aplicación con <code>npm run dev</code>.
          </li>
        </ol>

        <div className="notice">
          No pongas nunca la clave service_role en el navegador. Usa únicamente
          la clave anon/public.
        </div>
      </section>
    </main>
  )
}
