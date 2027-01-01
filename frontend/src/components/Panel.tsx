import type { ReactNode } from 'react'
import { MOCK } from '../api'
import { errorText } from '../errors'
import { sourceName, t } from '../i18n'
import { CopyButton } from './CopyButton'

interface Props {
  code: string
  title: ReactNode
  active?: boolean
  right?: ReactNode
  className?: string
  children: ReactNode
  onFocus?: () => void
  /** Contenu du panneau en texte, pour « Copier pour l'IA ». Absent tant qu'il n'y a rien à copier. */
  copy?: () => string
}

export function Panel({ code, title, active, right, className = '', children, onFocus, copy }: Props) {
  return (
    <section className={`panel ${active ? 'active' : ''} ${className}`} onMouseDown={onFocus}>
      <header className="panel-head">
        <span className="panel-code">{code}</span>
        <span className="panel-title">{title}</span>
        <span className="panel-right">{right}</span>
        {copy && <CopyButton text={copy} />}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  )
}

export function Status({ error, loading, empty }: { error?: Error | null; loading?: boolean; empty?: boolean }) {
  if (error) return <div className="status err">{t('status.error', { message: errorText(error) })}</div>
  if (loading) return <div className="status">{t('status.loading')}</div>
  if (empty) return <div className="status">{t('status.empty')}</div>
  return null
}

/** Étiquette affichée quand un panneau montre des données simulées. */
export function MockTag({ source }: { source?: string }) {
  return source === MOCK ? <span className="mock-tag">{sourceName(source)}</span> : null
}

/** Source des données, mise en évidence quand elles sont simulées. */
export function SourceTag({ source }: { source?: string }) {
  return source ? <span className={source === MOCK ? 'mock-tag' : 'dim'}>{sourceName(source)}</span> : null
}
