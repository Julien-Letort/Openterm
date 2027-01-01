import { num, pct, signed, tone } from '../../format'
import { t, type Key } from '../../i18n'
import { href, PERIODS, route } from '../routes'
import { COLORS } from './colors'
import { gains, type Gain } from './gains'
import { LineChart } from './LineChart'
import { Bar, Box, Headline, LeftOut, Name, Periods, Signed } from './parts'
import type { Performance, Portfolio, Unit } from './types'

export type PnlPeriod = (typeof PERIODS.pnl)[number]
interface Props {
  portfolio: Portfolio
  performance: Performance
  /** Nom de l'indice auquel on compare. */
  index: string
  unit: Unit
  period: PnlPeriod
  onPeriod: (period: PnlPeriod) => void
  phone: boolean
}

const PARTS = ['unrealised', 'realised', 'dividends', 'interest', 'fees'] as const
const OTHERS: Partial<Record<Gain['kind'], Key>> = { exchange: 'pnl.exchange', interest: 'pnl.interest', fees: 'pnl.fees' }

function Way({ value, title, text }: { value: number; title: string; text: string }) {
  return (
    <div className="way">
      <strong className={tone(value)}>{pct(value, 1)}</strong>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  )
}

export function Pnl({ portfolio, performance, index, unit, period, onPeriod, phone }: Props) {
  const { gain, leftOut, unrealised, priceEffect, currencyEffect } = portfolio
  const over = t(`period.long.${period}`)
  const largest = Math.max(...PARTS.map((part) => Math.abs(portfolio[part])), 1)
  const effect = Math.max(Math.abs(priceEffect), Math.abs(currencyEffect), 1)
  const effects = ([['price', priceEffect], ['currency', currencyEffect]] as const).map(([code, value], i) => (
    <div key={code} className="bar-row">
      <span>{t(`pnl.${code}_moved`)}</span> <span><Signed value={value} unit={unit} /></span>
      <Bar part={value / effect} color={COLORS[i]} />
    </div>
  ))

  return (
    <>
      <Headline title={t(leftOut.length ? 'pnl.total_incomplete' : 'pnl.total')}
        value={<span className={tone(gain)}>{signed(gain / unit.rate)}</span>} unit={unit}>
        {t('pnl.adds_up')}
      </Headline>
      <LeftOut symbols={leftOut} text="portfolio.left_out_gain" />
      {phone ? (
        <div className="part-bars">
          {PARTS.map((part) => (
            <div key={part}>
              <span>{t(`pnl.${part}`)}</span>
              <Bar part={portfolio[part] / largest} color={portfolio[part] < 0 ? '#ff6b6b' : COLORS[0]} />
              <span><Signed value={portfolio[part]} unit={unit} /></span>
            </div>
          ))}
        </div>
      ) : (
        <dl className="summary-tiles">
          {PARTS.map((part) => (
            <div key={part}>
              <dt>{t(`pnl.${part}`)}</dt>
              <dd><strong><Signed value={portfolio[part]} unit={unit} /></strong></dd>
              <dd>{t(`pnl.${part}_note`)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="pnl-grid">
        <Box code="PERF" title={t('pnl.performance', { period: over })}
          right={<Periods all={PERIODS.pnl} value={period} onChange={onPeriod} />}>
          <LineChart days={performance.days} tick={(v) => num(v, 0)} read={(v) => pct(v - 100, 1)} lines={[
            { name: t('pnl.yours'), color: COLORS[0], values: performance.portfolio, end: pct(performance.timeWeighted, 1) },
            { name: index, color: COLORS[1], values: performance.index, end: pct(performance.indexPct, 1) },
          ]} />
          {unit.currency !== 'EUR' && <p className="note">{t('portfolio.percent_basis')}</p>}
        </Box>
        <Box code="TWR" title={t('pnl.two_ways', { period: over })}>
          <div className="ways">
            <Way value={performance.timeWeighted} title={t('pnl.choices')} text={t('pnl.time_weighted')} />
            <Way value={performance.moneyWeighted} title={t('pnl.money')} text={t('pnl.money_weighted')} />
          </div>
        </Box>
        <Box code="FX" title={t('pnl.origin')}>
          {effects}
          <p className="sum"><b>{t('pnl.unrealised')}</b> <b><Signed value={unrealised} unit={unit} /></b></p>
        </Box>
      </div>
      {!phone && (
        <Box code="PNL" title={t('pnl.by_position', { currency: unit.currency })}
          right={<span>{t('pnl.cost_method')} <a href={href(route('tax'))}>{t('module.tax')}</a></span>}>
          <div className="scroll-x">
            <table className="figures">
              <thead>
                <tr>
                  <th scope="col">{t('portfolio.security')}</th>
                  <th scope="col">{t('pnl.price_effect')}</th>
                  <th scope="col">{t('pnl.currency_effect')}</th>
                  <th scope="col">{t('pnl.realised')}</th>
                  <th scope="col">{t('pnl.dividends')}</th>
                  <th scope="col">{t('portfolio.total')}</th>
                </tr>
              </thead>
              <tbody>
                {gains(portfolio).map((g) => (
                  <tr key={g.asset}>
                    <th scope="row">{OTHERS[g.kind] ? t(OTHERS[g.kind]!) : <Name of={{ ...g, type: g.kind }} />}</th>
                    {[g.price, g.currency, g.realised, g.dividends, g.total].map((v, i) =>
                      <td key={i}><Signed value={v} unit={unit} /></td>)}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t('portfolio.total')}</th>
                  {[priceEffect, currencyEffect, portfolio.realised, portfolio.dividends, gain].map((v, i) =>
                    <td key={i}><Signed value={v} unit={unit} /></td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </Box>
      )}
    </>
  )
}
