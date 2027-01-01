import { price } from '../../format'
import { t } from '../../i18n'

interface Props {
  stop?: number
  target?: number
  entry: number
  price: number
}

/** Où en est le cours entre le stop et l'objectif. */
export function IdeaRange({ stop, target, entry, price: now }: Props) {
  if (stop === undefined || target === undefined) return null
  const at = (value: number) => `${Math.min(Math.max((value - stop) / (target - stop), 0), 1) * 100}%`
  const points = [['stop', stop], ['entry', entry], ['target', target]] as const
  return (
    <div className="idea-range">
      <div className="idea-track" role="img" aria-label={`${t('idea.now')} ${price(now)}`}>
        <i className="idea-entry" style={{ left: at(entry) }} />
        <i className="idea-now" style={{ left: at(now) }} />
      </div>
      <p>{points.map(([code, value]) => <span key={code}>{t(`idea.${code}`)} <b>{price(value)}</b></span>)}</p>
    </div>
  )
}
