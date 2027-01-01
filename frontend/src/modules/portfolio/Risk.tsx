import { day, num, percent } from '../../format'
import { subtitle, t } from '../../i18n'
import { PERIODS } from '../routes'
import { COLORS } from './colors'
import { LineChart } from './LineChart'
import { Bar, Box, LeftOut, Periods, Signed, Slices } from './parts'
import type { Risk as Figures, Unit } from './types'

export type RiskPeriod = (typeof PERIODS.risk)[number]
interface Props {
  risk: Figures
  leftOut: string[]
  index: string
  names: Record<string, string>
  unit: Unit
  period: RiskPeriod
  onPeriod: (period: RiskPeriod) => void
  phone: boolean
}

export function Risk({ risk, leftOut, index, names, unit, period, onPeriod, phone }: Props) {
  // Rien n'a de valeur dans les comptes affichés : aucun risque à mesurer.
  if (!risk.currency.length) return <p>{t('risk.nothing')}</p>
  const { largest, shocks, correlation } = risk
  const [first] = largest
  const tiles = [
    { code: 'volatility', value: percent(risk.volatility, 1), note: t('risk.volatility_note') },
    { code: 'worst_fall', value: percent(risk.worstFall, 1), note: t('risk.worst_fall_note', { day: day(risk.worstDay) }) },
    { code: 'beta', value: num(risk.beta), note: t('risk.beta_note', { index }) },
    { code: 'largest', value: first ? percent(first.weight, 1) : '—',
      note: first ? [first.code, subtitle(first.code, names[first.code])].filter(Boolean).join(', ') : '' },
  ] as const
  const hardest = Math.max(...shocks.map((s) => Math.abs(s.change)), 1)

  return (
    <>
      <div className="risk-head">
        <div>
          <h2>{t('risk.title')}</h2>
          <p>{t('risk.basis', { period: t(`period.long.${period}`), n: risk.days })}</p>
          {unit.currency !== 'EUR' && <p>{t('portfolio.percent_basis')}</p>}
        </div>
        <Periods all={PERIODS.risk} value={period} onChange={onPeriod} />
      </div>
      <dl className="summary-tiles">
        {tiles.map(({ code, value, note }) => (
          <div key={code}>
            <dt>{t(`risk.${code}`)}</dt>
            <dd><strong>{value}</strong></dd>
            <dd>{note}</dd>
          </div>
        ))}
      </dl>
      <LeftOut symbols={leftOut} text="portfolio.left_out_risk" />
      <div className="risk-grid">
        <Box code="CONC" title={t('risk.positions')}>
          <div className="part-bars">
            {largest.map((s) => (
              <div key={s.code}>
                <span>{s.code}</span>
                <Bar part={s.weight / first.weight} color={COLORS[1]} />
                <span>{percent(s.weight, 1)}</span>
              </div>
            ))}
          </div>
        </Box>
        <Box code="CCY" title={t('risk.currencies')}>
          <Slices split="currency" slices={risk.currency} />
          <p className="note">{t('risk.currencies_note')}</p>
          {!phone && <><h3>{t('portfolio.by_country')}</h3><Slices split="country" slices={risk.country} /></>}
        </Box>
        <Box code="STRS" title={t('risk.what_if')}>
          {shocks.map((s) => (
            <div key={s.code} className="bar-row">
              <span>{t(`risk.shock.${s.code}`)} {percent(s.pct, 0)}</span>
              <span><Signed value={s.change} unit={unit} digits={0} /> {unit.currency} <span className="dim">{percent(s.changePct, 1)}</span></span>
              <Bar part={s.change / hardest} color={COLORS[0]} />
            </div>
          ))}
          <p className="note">{t('risk.what_if_note')}</p>
        </Box>
        {!phone && (
          <>
            <Box code="DRAW" title={t('risk.falls')} className="half">
              <LineChart below days={risk.falls.map((f) => f.day)} tick={(v) => percent(v, 0)} read={(v) => percent(v, 1)}
                lines={[{ name: t('risk.falls'), color: COLORS[1], values: risk.falls.map((f) => f.pct) }]} />
            </Box>
            {correlation.symbols.length > 1 && (
              <Box code="CORR" title={t('risk.together')} className="half">
                <div className="scroll-x">
                  <table className="figures together">
                    <thead>
                      <tr><td />{correlation.symbols.map((s) => <th key={s} scope="col">{s}</th>)}</tr>
                    </thead>
                    <tbody>
                      {correlation.values.map((row, i) => (
                        <tr key={correlation.symbols[i]}>
                          <th scope="row" className="ticker">{correlation.symbols[i]}</th>
                          {row.map((v, j) => (
                            <td key={correlation.symbols[j]} className={i === j ? 'dim' : ''}
                              style={i === j ? undefined : { background: `rgb(57 135 229 / ${Math.round(10 + Math.max(v, 0) * 65)}%)` }}>
                              {num(v)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="note">{t('risk.together_note')}</p>
              </Box>
            )}
          </>
        )}
      </div>
    </>
  )
}
