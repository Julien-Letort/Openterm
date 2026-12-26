import type { Quote } from '../api'
import { pct, price, signed, tone } from '../format'
import { useFlash } from '../hooks'
import { securityName, t } from '../i18n'

interface Props {
  q: Quote
  selected?: boolean
  showSymbol?: boolean
  onClick?: () => void
  onRemove?: () => void
}

export function QuoteRow({ q, selected, showSymbol, onClick, onRemove }: Props) {
  const flash = useFlash(q.price)
  const dir = tone(q.change)
  return (
    <tr className={`qrow ${selected ? 'selected' : ''}`} onClick={onClick}>
      <td className="sym" title={q.symbol}>
        {showSymbol ? q.symbol : securityName(q.symbol, q.name)}
      </td>
      <td className={`num ${flash}`}>{price(q.price)}</td>
      <td className={`num ${dir}`}>{signed(q.change, Math.abs(q.price) < 10 ? 4 : 2)}</td>
      <td className={`num ${dir}`}>{pct(q.changePct)}</td>
      {onRemove && (
        <td className="rm">
          <button
            title={t('common.remove')}
            onClick={(e) => {
              e.stopPropagation()
              onRemove()
            }}
          >
            ×
          </button>
        </td>
      )}
    </tr>
  )
}
