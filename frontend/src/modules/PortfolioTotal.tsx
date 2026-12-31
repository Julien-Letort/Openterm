import { num, pct, signed } from '../format'
import { t } from '../i18n'
import type { Currency } from './scope'

interface Props {
  /** Dans `currency`. */
  value: number
  dayChange: number
  dayPct: number
  currency: Currency
  /** Un titre sans cours manque au total. */
  incomplete: boolean
}

/** Valeur du portefeuille, en tête de ses vues. */
export function PortfolioTotal({ value, dayChange, dayPct, currency, incomplete }: Props) {
  const way = dayChange > 0 ? 'up' : dayChange < 0 ? 'down' : ''
  return (
    <div className="total">
      <h2>{t(incomplete ? 'portfolio.value_incomplete' : 'portfolio.value')}</h2>
      <p><strong>{num(value)}</strong> <span className="dim">{currency}</span></p>
      <p><span className={way}>{signed(dayChange)}</span> {t('portfolio.today')} <span className={way}>{pct(dayPct)}</span></p>
    </div>
  )
}
