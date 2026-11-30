
import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { supabase, configured } from './lib'
import type { Project, Comment, ProjectFile } from './lib'
import {
  ArrowLeftRight, ChevronRight, CircleHelp, CloudUpload, Download, File,
  FileImage, FileText, Film, FolderPlus, Link2, LogOut, MessageSquare, Plus,
  RefreshCw, Send, ShieldCheck, Users, X
} from 'lucide-react'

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

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(
        session?.user
          ? { id: session.user.id, email: session.user.email }
          : null
      )
      setActive(null)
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
      .select('project:projects(id,title,instructions,created_at,created_by)')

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

    const [
      { data: c, error: ce },
      { data: f, error: fe }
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
        .order('created_at', { ascending: false })
    ])

    if (ce || fe) {
      setNotice(ce?.message || fe?.message || 'No se pudo cargar el proyecto.')
    }

    setComments(c || [])
    setFiles(f || [])
  }

  useEffect(() => {
    const client = supabase
    if (!client || !active) return

    const channel = client
      .channel(`project-${active.id}`)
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
        ? await supabase.auth.signUp({ email, password })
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

    const baseUrl = import.meta.env.BASE_URL.endsWith('/')
      ? import.meta.env.BASE_URL
      : `${import.meta.env.BASE_URL}/`

    const invitationUrl =
      `${window.location.origin}${baseUrl}?invite=${encodeURIComponent(code)}`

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

  async function joinInvite(e: FormEvent) {
    e.preventDefault()

    if (!supabase || !inviteInput.trim()) return

    let code = inviteInput.trim()

    // Acepta tanto el código como el enlace completo de invitación.
    try {
      const parsedUrl = new URL(code)
      code = parsedUrl.searchParams.get('invite') || code
    } catch {
      const query = code.startsWith('?') ? code.slice(1) : code
      const params = new URLSearchParams(query)
      code = params.get('invite') || code
    }

    if (!code || code === inviteInput.trim() && code.includes('://')) {
      setInviteMessage('No se encontró un código válido en el enlace.')
      return
    }

    setBusy(true)
    setInviteMessage('')

    const { data, error } = await supabase.rpc(
      'join_project_invite',
      { p_code: code }
    )

    setBusy(false)

    if (error) {
      setInviteMessage(error.message)
    } else {
      setInviteMessage('Te has unido al proyecto.')
      setInviteInput('')
      await loadProjects()

      const project = data as any
      if (project?.id) {
        openProject(project)
      }
    }
  }

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('invite')
    if (code) setInviteInput(code)
  }, [])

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
          {projects.map(p => (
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

          {!projects.length && (
            <p className="empty-small">Todavía no tienes proyectos.</p>
          )}
        </div>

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
                  <div className="eyebrow">ESPACIO COMPARTIDO</div>
                  <h2>{active.title}</h2>
                </div>

                <button className="secondary" onClick={makeInvite} disabled={busy}>
                  <Users size={17} /> Invitar participante
                </button>
              </div>

              <div className="instructions">
                <div className="instructions-icon"><FileText size={19} /></div>
                <div>
                  <strong>Instrucciones de revisión</strong>
                  <p>{active.instructions || 'No se han añadido instrucciones para este proyecto.'}</p>
                </div>
              </div>

              {inviteMessage && (
                <div className="notice">
                  {inviteMessage}{' '}
                  {inviteCode && (
                    <button
                      className="text-button"
                      onClick={async () => {
                        const baseUrl = import.meta.env.BASE_URL.endsWith('/')
                          ? import.meta.env.BASE_URL
                          : `${import.meta.env.BASE_URL}/`

                        const invitationUrl =
                          `${window.location.origin}${baseUrl}?invite=${encodeURIComponent(inviteCode)}`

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
                  placeholder="¿Qué deben revisar? ¿Qué criterios deben tener en cuenta?"
                />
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
