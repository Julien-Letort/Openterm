import { num, pct, percent, price, signed, tone } from '../../format'
import { t } from '../../i18n'
import { href, PERIODS, route } from '../routes'
import { COLORS } from './colors'
import { priceLink } from './links'
import { LineChart } from './LineChart'
import { Box, Headline, LeftOut, Name, NoPrice, Periods, Signed, Slices } from './parts'
import type { Account, Performance, Portfolio, Position, Split, Unit } from './types'
import { amount, quantity, short } from './values'

export type HoldingsPeriod = (typeof PERIODS.holdings)[number]
interface Props {
  portfolio: Portfolio
  performance: Performance
  accounts: Account[]
  unit: Unit
  period: HoldingsPeriod
  onPeriod: (period: HoldingsPeriod) => void
  phone: boolean
}

const SPLITS: Split[] = ['type', 'currency', 'country', 'account']
/** Un cours garde sa monnaie. Celui de l'argent serait 1 : on montre la somme. */
const quoted = (p: Position) => `${p.type === 'cash' ? num(p.quantity) : price(p.price)} ${p.currency}`
const link = ({ asset }: Position) => href({ ...route('portfolio'), asset })

export function Holdings({ portfolio, performance, accounts, unit, period, onPeriod, phone }: Props) {
  const { positions, value, dayChange, dayPct, leftOut, unrealised, breakdown } = portfolio
  const way = tone(dayChange)
  const add = <a className="action main" href={href({ ...route('portfolio'), add: { kind: 'buy' } })}>+ {t('add.button')}</a>
  const importFile = <a className="action" href={href({ ...route('portfolio'), screen: 'import' })}>{t('import.title')}</a>
  const addAccount = <a className="action" href={href({ ...route('portfolio'), screen: 'account' })}>+ {t('new_account.button')}</a>
  const head = (
    <Headline title={t(leftOut.length ? 'portfolio.value_incomplete' : 'portfolio.value')} value={amount(value, unit)} unit={unit}>
      <span className={way}>{signed(dayChange / unit.rate)}</span> {t('portfolio.today')} <span className={way}>{pct(dayPct)}</span>
    </Headline>
  )

  if (phone) {
    return (
      <>
        {head}
        <Slices split="type" slices={breakdown.type} short />
        <section>
          <header className="list-head">
            <h2>{t('view.holdings')}</h2>
            <span>{t('portfolio.list_shows', { currency: unit.currency })}</span>
          </header>
          <ul className="holding-list">
            {positions.map((p) => {
              const row = (
                <>
                  <span><Name of={p} /></span>
                  <span>{p.value === null ? <NoPrice /> : amount(p.value, unit)}</span>
                  <small>
                    {p.value === null ? `${quantity(p.quantity)} · ${t('portfolio.not_counted')}`
                      : p.type === 'cash' ? quoted(p) : `${quantity(p.quantity)} × ${quoted(p)}`}
                    {p.entered && ` · ${t('price.by_you')}`}
                  </small>
                  <small><Signed value={p.unrealised} unit={unit} /></small>
                </>
              )
              return (
                <li key={`${p.account} ${p.asset}`}>
                  {p.type === 'cash' ? <div className="list-row">{row}</div> : <a className="list-row" href={link(p)}>{row}</a>}
                </li>
              )
            })}
          </ul>
        </section>
        {add}
        {addAccount}
        {importFile}
      </>
    )
  }

  return (
    <>
      <div className="with-actions">{head}<span className="add-actions">{importFile}{addAccount}{add}</span></div>
      <LeftOut symbols={leftOut} text="portfolio.left_out_total">
        {positions.filter((p, i) => p.value === null && positions.findIndex((o) => o.asset === p.asset) === i).map((p) => (
          <a key={p.asset} className="action" href={priceLink(p.asset)}>{t('price.enter')}{leftOut.length > 1 && ` · ${p.symbol}`}</a>
        ))}
      </LeftOut>
      <div className="holdings-grid">
        <Box code="PORT" title={t('view.holdings')} right={t('portfolio.cost_method')}>
          <div className="scroll-x">
            <table className="figures">
              <thead>
                <tr>
                  <th scope="col">{t('portfolio.security')}</th>
                  <th scope="col">{t('scope.account')}</th>
                  <th scope="col">{t('portfolio.quantity')}</th>
                  <th scope="col">{t('portfolio.price')}</th>
                  <th scope="col">{t('portfolio.day')}</th>
                  <th scope="col">{t('portfolio.value_in', { currency: unit.currency })}</th>
                  <th scope="col">{t('portfolio.weight')}</th>
                  <th scope="col">{t('portfolio.unrealised_in', { currency: unit.currency })}</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((p) => (
                  <tr key={`${p.account} ${p.asset}`}>
                    <th scope="row"><Name of={p} link={link(p)} /></th>
                    <td>{accounts.find((a) => a.id === p.account)?.name ?? p.account}</td>
                    <td>{p.type === 'cash' ? '' : quantity(p.quantity)}</td>
                    <td>
                      {p.price === null ? <NoPrice /> : quoted(p)}
                      {p.entered && <small>{t('price.by_you')}</small>}
                    </td>
                    <td>{p.dayPct === null ? '—' : <span className={tone(p.dayPct)}>{pct(p.dayPct)}</span>}</td>
                    <td>{amount(p.value, unit)}</td>
                    <td>{percent(p.weight, 1)}</td>
                    <td><Signed value={p.unrealised} unit={unit} /></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={4}>{t(leftOut.length ? 'portfolio.total_incomplete' : 'portfolio.total')}</th>
                  <td><span className={way}>{pct(dayPct)}</span></td>
                  <td>{amount(value, unit)}</td>
                  <td>{percent(100, 1)}</td>
                  <td><Signed value={unrealised} unit={unit} /></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Box>
        <Box code="VAL" title={t('portfolio.over_time')} right={<Periods all={PERIODS.holdings} value={period} onChange={onPeriod} />}>
          <LineChart days={performance.days} tick={short} read={(v) => `${num(v)} ${unit.currency}`} lines={[
            { name: t('portfolio.value_line'), color: COLORS[0], values: performance.value, end: short(performance.value.at(-1)!) },
            { name: t('portfolio.paid_in'), color: '#9a9a9a', values: performance.paidIn, dash: true, end: short(performance.paidIn.at(-1)!) },
          ]} />
        </Box>
        <Box code="MIX" title={t('portfolio.breakdown')} className="mix">
          {SPLITS.map((split) => (
            <div key={split}>
              <h3>{t(`portfolio.by_${split}`)}</h3>
              <Slices split={split} slices={breakdown[split]} accounts={accounts} />
            </div>
          ))}
        </Box>
      </div>
    </>
  )
}
