
import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { supabase, configured, appUrl, inviteUrl, pendingInvite, parseChecklist, checklistToText } from './lib'
import type { Project, Comment, ProjectFile, InstructionCheck } from './lib'
import {
  ArrowDown, ArrowLeftRight, ArrowUp, CheckCircle2, ChevronRight, Pencil, CircleHelp, CloudUpload, Download, File,
  FileImage, FileText, Film, FolderPlus, Link2, LogOut, MessageSquare, Plus,
  RefreshCw, RotateCcw, Send, ShieldCheck, Trash2, Users, X
} from 'lucide-react'

// Acepta un código suelto, "?invite=código" o el enlace completo.
function extractInviteCode(raw: string) {
  const value = raw.trim()
  try {
    return new URL(value).searchParams.get('invite') || ''
  } catch {
    const query = value.startsWith('?') ? value.slice(1) : value
    return new URLSearchParams(query).get('invite') || (value.includes('=') ? '' : value)
  }
}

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
  const [draftItems, setDraftItems] = useState<{ id: string; text: string; original?: string }[]>([])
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
      if (event === 'SIGNED_OUT') setActive(null)
    })

    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (user) loadProjects()
    else {
      setProjects([])
      setActive(null)
    }
  }, [user?.id])

  async function loadProjects() {
    if (!supabase) return

    const { data, error } = await supabase
      .from('project_members')
      .select('project:projects(id,title,instructions,created_at,created_by,status,completed_at)')

    if (error) {
      setNotice(error.message)
      return
    }

    const rows = (data || [])
      .map((r: any) => r.project)
      .filter(Boolean) as Project[]

    rows.sort((a, b) => b.created_at.localeCompare(a.created_at))
    setProjects(rows)
  }

  async function openProject(project: Project) {
    if (!supabase) return

    setActive(project)
    setNotice('')

    setChecks(new Set())
    setEditingInstr(false)

    const [
      { data: c, error: ce },
      { data: f, error: fe },
      { data: k }
    ] = await Promise.all([
      supabase
        .from('comments')
        .select('*')
        .eq('project_id', project.id)
        .order('created_at'),
      supabase
        .from('project_files')
        .select('*')
        .eq('project_id', project.id)
        .order('created_at', { ascending: false }),
      // Si aún no existe la tabla (migración 003 sin ejecutar), la checklist queda sin marcas.
      supabase
        .from('instruction_checks')
        .select('item')
        .eq('project_id', project.id)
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
        ? checklist.map(text => ({ id: crypto.randomUUID(), text, original: text }))
        : [{ id: crypto.randomUUID(), text: '' }]
    )
    setEditingInstr(true)
  }

  const updateDraft = (id: string, text: string) =>
    setDraftItems(prev => prev.map(d => d.id === id ? { ...d, text } : d))

  const removeDraft = (id: string) =>
    setDraftItems(prev => prev.filter(d => d.id !== id))

  const addDraft = (at: number) =>
    setDraftItems(prev => [...prev.slice(0, at), { id: crypto.randomUUID(), text: '' }, ...prev.slice(at)])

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
      .map(d => ({ ...d, text: d.text.trim() }))
      .filter(d => d.text)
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

    // Nombre único por apertura: Supabase reutiliza un canal con el mismo nombre si el
    // anterior aún no termina de cerrarse, y añadirle escuchas a ese canal lanza un error.
    const channel = client
      .channel(`project-${active.id}-${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'comments',
          filter: `project_id=eq.${active.id}`
        },
        payload => {
          if (payload.eventType === 'INSERT') {
            setComments(prev =>
              prev.some(c => c.id === (payload.new as Comment).id)
                ? prev
                : [...prev, payload.new as Comment]
            )
          }

          if (payload.eventType === 'UPDATE') {
            setComments(prev =>
              prev.map(c =>
                c.id === (payload.new as Comment).id
                  ? payload.new as Comment
                  : c
              )
            )
          }

          if (payload.eventType === 'DELETE') {
            setComments(prev =>
              prev.filter(c => c.id !== (payload.old as Comment).id)
            )
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'project_files',
          filter: `project_id=eq.${active.id}`
        },
        payload => {
          if (payload.eventType === 'INSERT') {
            setFiles(prev =>
              prev.some(f => f.id === (payload.new as ProjectFile).id)
                ? prev
                : [payload.new as ProjectFile, ...prev]
            )
          }

          if (payload.eventType === 'DELETE') {
            setFiles(prev =>
              prev.filter(f => f.id !== (payload.old as ProjectFile).id)
            )
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'projects',
          filter: `id=eq.${active.id}`
        },
        payload => {
          const updated = payload.new as Project
          setActive(prev => prev && prev.id === updated.id ? { ...prev, ...updated } : prev)
          setProjects(prev => prev.map(p => p.id === updated.id ? { ...p, ...updated } : p))
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'instruction_checks',
          filter: `project_id=eq.${active.id}`
        },
        payload => {
          setChecks(prev => {
            const next = new Set(prev)
            if (payload.eventType === 'INSERT') next.add((payload.new as InstructionCheck).item)
            if (payload.eventType === 'DELETE') next.delete((payload.old as InstructionCheck).item)
            return next
          })
        }
      )
      .subscribe()

    return () => {
      client.removeChannel(channel)
    }
  }, [active?.id])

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

  async function joinInvite(e: FormEvent) {
    e.preventDefault()

    const code = extractInviteCode(inviteInput)
    if (!code) {
      setInviteMessage('No se encontró un código válido en el enlace.')
      return
    }

    await joinWithCode(code)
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

    setActive(null)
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

  async function downloadFile(file: ProjectFile) {
    if (!supabase) return

    const { data, error } = await supabase.storage
      .from('project-files')
      .createSignedUrl(file.storage_path, 60)

    if (error) {
      setNotice(error.message)
      return
    }

    window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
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

        <form className="join-box" onSubmit={joinInvite}>
          <strong><Link2 size={16} /> Unirse con invitación</strong>
          <input
            id="invite-input"
            value={inviteInput}
            onChange={e => setInviteInput(e.target.value)}
            placeholder="Pega el código o enlace"
            required
          />
          <button className="secondary full" disabled={busy}>
            Unirme al proyecto
          </button>
          {inviteMessage && <small>{inviteMessage}</small>}
        </form>

        <div className="sidebar-foot">
          <ShieldCheck size={15} /> Acceso privado y compartido
        </div>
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
            <button className="icon-button help" title="Ayuda">
              <CircleHelp size={18} />
            </button>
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
              <button
                className="outline"
                onClick={() => document.getElementById('invite-input')?.focus()}
              >
                <Link2 size={17} /> Tengo una invitación
              </button>
            </div>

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
              <button className="back-button" onClick={() => setActive(null)}>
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
                      {draftItems.map((d, i) => (
                        <div className="instr-row" key={d.id}>
                          <span className="instr-num">{i + 1}</span>
                          <input
                            value={d.text}
                            autoFocus={!d.text}
                            placeholder="Escribe el punto a revisar"
                            onChange={e => updateDraft(d.id, e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                addDraft(i + 1)
                              }
                            }}
                          />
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
                        {checklist.map(item => (
                          <li key={item}>
                            <label className={checks.has(item) ? 'done' : ''}>
                              <input
                                type="checkbox"
                                checked={checks.has(item)}
                                onChange={() => toggleCheck(item)}
                              />
                              <span>{item}</span>
                            </label>
                          </li>
                        ))}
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
                      <div className="file-icon">{fileIcon(f.mime_type)}</div>
                      <div className="file-meta">
                        <strong>{f.name}</strong>
                        <span>
                          {formatSize(f.size)} · {new Date(f.created_at).toLocaleString()}
                        </span>
                      </div>
                      <button
                        className="icon-button"
                        title="Descargar"
                        onClick={() => downloadFile(f)}
                      >
                        <Download size={18} />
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
                        </div>
                        <p>{c.body}</p>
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
                  <textarea
                    value={comment}
                    onChange={e => setComment(e.target.value)}
                    placeholder="Escribe una observación, corrección o propuesta…"
                    rows={3}
                  />
                  <div>
                    <span>
                      Tu comentario será visible inmediatamente para el otro participante.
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
                <textarea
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
