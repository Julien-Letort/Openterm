import { num } from '../../format'
import { plural, t } from '../../i18n'
import { Entered } from '../portfolio/Entered'
import { AVERAGES, inWords, MOST_FEE, YEARS, type Security, type Strategy } from './strategy'

interface Props {
  value: Strategy
  onChange: (value: Strategy) => void
  /** Frais tels que tapés : ils peuvent ne pas être un nombre. */
  fee: string
  onFee: (text: string) => void
  wrongFee: boolean
  securities: Security[]
}

/** Les réglages d'une règle : ceux qu'elle n'utilise pas n'apparaissent pas. */
export function RuleFields({ value, onChange, fee, onFee, wrongFee, securities }: Props) {
  const average = (field: 'average' | 'short', name: string, choices: number[]) => (
    <Entered name={name}>
      {(props) => (
        <select {...props} value={value[field]} onChange={(e) => onChange({ ...value, [field]: Number(e.target.value) })}>
          {choices.map((n) => <option key={n} value={n}>{t('strategy.days', { n })}</option>)}
        </select>
      )}
    </Entered>
  )
  const cross = value.rule === 'averages_cross'
  return (
    <div className="entries">
      <Entered name={t('portfolio.security')}>
        {(props) => (
          <select {...props} value={value.symbol} onChange={(e) => onChange({ ...value, symbol: e.target.value })}>
            {securities.map((s) => <option key={s.asset} value={s.symbol}>{s.symbol} · {s.name}</option>)}
          </select>
        )}
      </Entered>
      {/* La moyenne courte reste plus courte que la longue. */}
      {cross && average('short', t('strategy.short'), AVERAGES.filter((n) => n < value.average))}
      {value.rule !== 'monthly' && average('average', t(cross ? 'strategy.long' : 'strategy.average'), AVERAGES.filter((n) => !cross || n > value.short))}
      <Entered name={t('strategy.fee')} error={wrongFee ? t('strategy.error.fee', { most: num(MOST_FEE, 0) }) : undefined}>
        {(props) => <input {...props} inputMode="decimal" autoComplete="off" value={fee} onChange={(e) => onFee(e.target.value)} />}
      </Entered>
      <Entered name={t('strategy.period')}>
        {(props) => (
          <select {...props} value={value.years} onChange={(e) => onChange({ ...value, years: Number(e.target.value) as Strategy['years'] })}>
            {YEARS.map((n) => <option key={n} value={n}>{plural('strategy.years', n)}</option>)}
          </select>
        )}
      </Entered>
    </div>
  )
}

export const InWords = ({ of }: { of: Strategy }) => (
  <dl className="lines rule-words">{inWords(of).map(([when, what]) => <div key={when}><dt>{when}</dt><dd>{what}</dd></div>)}</dl>
)
