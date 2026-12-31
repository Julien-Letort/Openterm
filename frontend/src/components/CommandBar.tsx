import { forwardRef, useState } from 'react'
import { t } from '../i18n'
import { TOUCH } from '../media'

interface Props {
  message: { text: string; error?: boolean } | null
  onSubmit: (input: string) => void
  placeholder?: string
}

/** Ligne de commande avec historique (flèches haut / bas). */
export const CommandBar = forwardRef<HTMLInputElement, Props>(function CommandBar({ message, onSubmit, placeholder = t('command.placeholder') }, ref) {
  const [value, setValue] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [cursor, setCursor] = useState(-1)

  const submit = () => {
    if (!value.trim()) return
    onSubmit(value)
    setHistory((h) => [value, ...h.filter((x) => x !== value)].slice(0, 50))
    setCursor(-1)
    setValue('')
  }

  return (
    <div className="cmdbar">
      <span className="prompt">&gt;</span>
      <input
        ref={ref}
        value={value}
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="characters"
        enterKeyHint="go"
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => setValue(e.target.value.toUpperCase())}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && value.trim()) {
            submit()
            // Écran tactile : referme le clavier, qui cacherait le résultat.
            if (window.matchMedia(TOUCH).matches) e.currentTarget.blur()
          } else if (e.key === 'ArrowUp' && history.length) {
            e.preventDefault()
            const c = Math.min(cursor + 1, history.length - 1)
            setCursor(c)
            setValue(history[c])
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            const c = cursor - 1
            setCursor(Math.max(c, -1))
            setValue(c >= 0 ? history[c] : '')
          } else if (e.key === 'Escape') {
            setValue('')
            setCursor(-1)
          }
        }}
      />
      <button type="button" className="go" onClick={submit}>&lt;GO&gt;</button>
      {message && <span className={`cmd-msg ${message.error ? 'err' : ''}`}>{message.text}</span>}
    </div>
  )
})
