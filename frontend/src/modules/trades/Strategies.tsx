import { num, pct, percent, tone } from '../../format'
import { plural, t } from '../../i18n'
import { COLORS } from '../portfolio/colors'
import { Entered } from '../portfolio/Entered'
import { LineChart } from '../portfolio/LineChart'
import { Box } from '../portfolio/parts'
import { BackTo } from './parts'
import { InWords, RuleFields } from './RuleFields'
import { RULES, sameRules, strategyLink, strategyName, type Outcome, type Security, type Strategy, type Tested } from './strategy'
import { useRules } from './useRules'

interface Props {
  strategies: Tested[]
  chosen: Tested
  securities: Security[]
  onOpen: (id: string) => void
  /** Garde ces réglages et les essaie. */
  onTest: (strategy: Strategy) => void
  phone: boolean
}

const Result = ({ of: { test } }: { of: Tested }) =>
  test ? <span className={tone(test.strategy.pct)}>{pct(test.strategy.pct, 1)}</span> : <span className="dim">{t('strategy.not_tested')}</span>

function Rules({ strategy, securities, onTest }: { strategy: Tested } & Pick<Props, 'securities' | 'onTest'>) {
  const { rules, fields } = useRules(strategy)
  const { test } = strategy
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); if (rules) onTest(rules) }}>
      <RuleFields {...fields} securities={securities} />
      <InWords of={fields.value} />
      {test && rules && !sameRules(rules, strategy) && <p className="note" role="status">{t('strategy.changed')}</p>}
      <div className="add-actions"><button className="action main">{t(test ? 'strategy.test_again' : 'strategy.test')}</button></div>
    </form>
  )
}

/** Une règle simple, essayée sur les cours passés et comparée à un achat que l'on garde. */
export function Strategies({ strategies, chosen, securities, onOpen, onTest, phone }: Props) {
  const { test } = chosen
  const add = <a className="action main" href={strategyLink('new')}>+ {t('strategy.new')}</a>
  const rows: [string, (o: Outcome) => string, boolean?][] = [
    [t('strategy.result'), (o) => pct(o.pct, 1), true], [t('strategy.worst_fall'), (o) => percent(o.worstFall, 1)],
    [t('strategy.invested'), (o) => percent(o.investedPct, 0)], [t('strategy.orders'), (o) => num(o.orders, 0)],
    [t('strategy.fees'), (o) => `${num(o.fees)} EUR`],
  ]
  return (
    <>
      <div className="with-actions">
        <div><h2>{t('strategy.title')}</h2><p className="note">{t('strategy.not_advice')}</p></div>
        {!phone && add}
      </div>
      <div className="holding-grid strategy-grid">
        <div>
          <Box code="LIST" title={t('strategy.yours')}>
            {phone ? (
              <select className="pick" aria-label={t('strategy.yours')} value={chosen.id} onChange={(e) => onOpen(e.target.value)}>
                {strategies.map((s) => <option key={s.id} value={s.id}>{strategyName(s)} · {s.symbol}</option>)}
              </select>
            ) : (
              <ul className="holding-list">
                {strategies.map((s) => (
                  <li key={s.id} className={s === chosen ? 'current' : ''}>
                    <a className="list-row" href={strategyLink(s.id)} aria-current={s === chosen || undefined}>
                      <span>{strategyName(s)}</span><Result of={s} /><small>{s.symbol}</small><small>{s.test && plural('strategy.years', s.years)}</small>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Box>
          <Box code="RULE" title={t('strategy.rules')}><Rules key={chosen.id} strategy={chosen} securities={securities} onTest={onTest} /></Box>
        </div>
        <div>
          <Box code="TEST" title={t('strategy.chart')}>
            {test ? (
              <LineChart days={test.days} tick={(v) => num(v, 0)} read={(v) => num(v, 1)} lines={[
                { name: t('strategy.this'), color: COLORS[0], values: test.lines.strategy, end: pct(test.strategy.pct, 1) },
                { name: t('strategy.holding_it', { symbol: chosen.symbol }), color: COLORS[1], values: test.lines.holding, end: pct(test.holding.pct, 1) },
              ]} />
            ) : <p className="note">{t('strategy.test_first')}</p>}
          </Box>
          {test && (
            <Box code="STAT" title={t('strategy.compared')}>
              <table className="figures">
                <thead><tr><th scope="col">{plural('strategy.years', chosen.years)}</th><th scope="col">{t('strategy.strategy')}</th><th scope="col">{t('strategy.holding')}</th></tr></thead>
                <tbody>
                  {rows.map(([name, of, colored]) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      {[test.strategy, test.holding].map((o, i) => <td key={i} className={colored ? tone(o.pct) : ''}>{of(o)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Box>
          )}
          <Box code="LIM" title={t('strategy.limits')}>
            <p>{t('strategy.limits_text')}</p>
            <dl className="lines">
              {test && <div><dt>{t('strategy.prices_used')}</dt><dd>{t('strategy.days', { n: num(test.days.length, 0) })}</dd></div>}
              <div><dt>{t('strategy.filled_at')}</dt><dd>{t('strategy.next_open')}</dd></div>
            </dl>
          </Box>
        </div>
      </div>
      {phone && add}
    </>
  )
}

interface FormProps {
  initial: Strategy
  securities: Security[]
  onSave: (strategy: Strategy) => void
  phone: boolean
}
export function StrategyForm({ initial, securities, onSave, phone }: FormProps) {
  const { rules, fields } = useRules(initial)
  const { value, onChange } = fields
  const save = (tested: boolean) => rules && onSave({ ...rules, name: rules.name?.trim() || undefined, tested })
  return (
    <>
      <BackTo title={t('strategy.new')} link={strategyLink()} name={t('view.strategies')} phone={phone} />
      <p className="note own">{t('strategy.not_advice')}</p>
      <div className="add-grid">
        <Box code="RULE" title={t('strategy.your_rules')}>
          <form noValidate onSubmit={(e) => { e.preventDefault(); save(true) }}>
            <Entered name={t('strategy.name')}>
              {(props) => <input {...props} maxLength={60} autoComplete="off" value={value.name ?? ''} placeholder={strategyName({ ...value, name: undefined })}
                onChange={(e) => onChange({ ...value, name: e.target.value })} />}
            </Entered>
            <fieldset className="rules">
              <legend>{t('strategy.start_from')}</legend>
              {RULES.map((rule) => (
                <label key={rule} className="tick">
                  <input type="radio" name="rule" checked={value.rule === rule} onChange={() => onChange({ ...value, rule,
                    // La moyenne courte doit rester plus courte que la longue.
                    ...(rule === 'averages_cross' && value.short >= value.average ? { average: 200, short: 50 } : {}) })} />
                  <span>{t(`strategy.rule.${rule}`)}<small>{t(`strategy.rule.${rule}_hint`)}</small></span>
                </label>
              ))}
            </fieldset>
            <RuleFields {...fields} securities={securities} />
            <div className="add-actions">
              <button className="action main">{t('strategy.save_test')}</button>
              <button type="button" className="action" onClick={() => save(false)}>{t('add.save')}</button>
            </div>
          </form>
        </Box>
        <Box code="READ" title={t('strategy.in_words')}>
          <InWords of={value} />
          <dl className="lines"><div><dt>{t('strategy.filled_at')}</dt><dd>{t('strategy.next_open')}</dd></div></dl>
        </Box>
        <Box code="LIM" title={t('strategy.before')}>
          <p className="notice"><b aria-hidden="true">!</b><span>{t('strategy.by_chance')}</span></p>
        </Box>
      </div>
    </>
  )
}
