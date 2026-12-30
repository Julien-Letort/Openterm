import { useEffect, useState } from 'react'
import { t } from '../i18n'

/** « Copier pour l'IA » : met le contenu du panneau dans le presse-papiers. Rien n'est envoyé. */
export function CopyButton({ text }: { text: () => string }) {
  const [result, setResult] = useState<'done' | 'failed' | null>(null)
  useEffect(() => {
    if (!result) return
    const id = setTimeout(() => setResult(null), 3000)
    return () => clearTimeout(id)
  }, [result])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text())
      setResult('done')
    } catch {
      setResult('failed') // accès refusé, ou page ouverte sans HTTPS
    }
  }

  return (
    <>
      <button className="link-btn copy-ai" onClick={copy} title={t('copy.button')} aria-label={t('copy.button')}>
        {result ? (result === 'done' ? '✓ ' : '✕ ') : '⧉ '}{t('copy.short')}
      </button>
      <span className="copy-result" role="status">
        {result && t(result === 'done' ? 'copy.done_text' : 'copy.failed')}
      </span>
    </>
  )
}
