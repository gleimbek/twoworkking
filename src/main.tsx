import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'
import { L } from './i18n'

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(console.error))
}

// Borra la caché del service worker y recarga desde el servidor.
async function hardReload() {
  try {
    const keys = await caches.keys()
    await Promise.all(keys.map(k => caches.delete(k)))
  } catch { /* sin caché */ }
  window.location.reload()
}

// Si algo falla al dibujar la app, muestra el error y un botón para recargar
// en lugar de dejar la pantalla en blanco.
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('TwoWorkking error:', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="auth-wrap">
        <section className="auth-card">
          <h2>{L('Something went wrong', 'Algo salió mal')}</h2>
          <p className="muted">{L('The app ran into an error. Reload to continue; your projects are saved.', 'La aplicación encontró un error. Recarga para continuar; tus proyectos están guardados.')}</p>
          <pre className="error-detail">{this.state.error.message}</pre>
          <button className="primary full" onClick={hardReload}>{L('Reload app', 'Recargar aplicación')}</button>
        </section>
      </main>
    )
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </React.StrictMode>
)
