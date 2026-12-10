import type { ReactNode } from 'react'

interface Props {
  code: string
  title: ReactNode
  active?: boolean
  right?: ReactNode
  className?: string
  children: ReactNode
  onFocus?: () => void
}

export function Panel({ code, title, active, right, className = '', children, onFocus }: Props) {
  return (
    <section className={`panel ${active ? 'active' : ''} ${className}`} onMouseDown={onFocus}>
      <header className="panel-head">
        <span className="panel-code">{code}</span>
        <span className="panel-title">{title}</span>
        <span className="panel-right">{right}</span>
      </header>
      <div className="panel-body">{children}</div>
    </section>
  )
}

export function Status({ error, loading, empty }: { error?: string | null; loading?: boolean; empty?: boolean }) {
  if (error) return <div className="status err">ERREUR : {error}</div>
  if (loading) return <div className="status">CHARGEMENT…</div>
  if (empty) return <div className="status">AUCUNE DONNÉE</div>
  return null
}

/** Étiquette affichée quand un panneau montre des données simulées. */
export function MockTag({ source }: { source?: string }) {
  return source === 'SIMULÉ' ? <span className="mock-tag">SIMULÉ</span> : null
}
