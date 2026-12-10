import { forwardRef, useState } from 'react'

interface Props {
  message: { text: string; error?: boolean } | null
  onSubmit: (input: string) => void
}

/** Ligne de commande avec historique (flèches haut / bas). */
export const CommandBar = forwardRef<HTMLInputElement, Props>(function CommandBar({ message, onSubmit }, ref) {
  const [value, setValue] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [cursor, setCursor] = useState(-1)

  return (
    <div className="cmdbar">
      <span className="prompt">&gt;</span>
      <input
        ref={ref}
        value={value}
        spellCheck={false}
        autoComplete="off"
        placeholder="Tapez un symbole puis une fonction, ex. AAPL GP 6M · MC.PA DES · ADD NVDA · HELP"
        onChange={(e) => setValue(e.target.value.toUpperCase())}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && value.trim()) {
            onSubmit(value)
            setHistory((h) => [value, ...h.filter((x) => x !== value)].slice(0, 50))
            setCursor(-1)
            setValue('')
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
      <span className="go">&lt;GO&gt;</span>
      {message && <span className={`cmd-msg ${message.error ? 'err' : ''}`}>{message.text}</span>}
    </div>
  )
})
