import { useRef, useState, type ReactNode } from 'react'
import { day as date, num, price as shown } from '../../format'
import { label, rich, t } from '../../i18n'
import { href, route, type Screen } from '../routes'
import { Steps } from '../trades/parts'
import { Entered } from './Entered'
import { isFar, MISSING, unsettled, type BrokerFile, type FileLine, type Missing, type Settled } from './import'
import { Box } from './parts'
import { quantity, typed } from './values'

interface Props {
  screen: Exclude<Screen, 'account'>
  file: BrokerFile
  broker: string
  account: string
  /** Phrase sur le fichier lu : la démo n'en lit aucun vrai. */
  source: string
  settled: Settled
  /** Déjà importé. */
  done: boolean
  securities: { asset: string; symbol: string; name: string; currency: string }[]
  close: (asset: string, day: string) => number | null
  onSettle: (settled: Settled) => void
  onImport: () => void
  onUndo: () => void
  phone: boolean
}

const to = (screen: Screen) => href({ ...route('portfolio'), screen })
const HOME = href(route('portfolio'))
const kindOf = (kind: string) => label(`transaction.${kind}`, kind)

function Head({ title, back, name, phone, children }: { title: string; back: string; name: string; phone: boolean; children?: ReactNode }) {
  return (
    <div className="holding-head">
      {phone && <a className="back" href={back} aria-label={name}>←</a>}
      <h2>{title}</h2>
      {!phone && <a className="back" href={back}>← {name}</a>}
      {children}
    </div>
  )
}

const Progress = ({ at }: { at: number }) => <Steps names={[t('import.step.file'), t('import.step.check'), t('import.step.done')]} at={at} />

function Choose({ file, broker, account, source, phone }: Props) {
  return (
    <>
      <Head title={t('import.title')} back={HOME} name={t('holding.back')} phone={phone} />
      <Progress at={0} />
      <div className="add-grid">
        <Box code="FILE" title={t('import.step.file')}>
          <dl className="lines">
            <div><dt>{t('import.broker')}</dt><dd>{broker}</dd></div>
            <div><dt>{t('scope.account')}</dt><dd>{account}</dd></div>
            <div><dt>{t('import.file')}</dt><dd>{file.name} · {t('import.lines', { n: file.counts.all })}</dd></div>
          </dl>
          <p className="notice info">{source}</p>
          <p className="note">{t('import.nothing_yet')}</p>
          <div className="add-actions">
            <a className="action main" href={to('import/check')}>{t('import.check_lines')}</a>
            <a className="action" href={HOME}>{t('add.cancel')}</a>
          </div>
        </Box>
        <Box code="HOW" title={t('import.how')}>
          <ol className="how"><li>{t('import.how_1')}</li><li>{t('import.how_2')}</li><li>{t('import.how_3')}</li></ol>
        </Box>
        <Box code="SAFE" title={t('import.twice')}><p className="note">{t('import.twice_text')}</p></Box>
      </div>
    </>
  )
}

const STATUS_TONE = { new: 'up', already_there: 'dim', to_check: 'warn', left_out: 'dim' }
const Status = ({ status }: Pick<FileLine, 'status'>) => <span className={STATUS_TONE[status]}>{t(`import.status.${status}`)}</span>
const Amount = ({ amount, currency }: Pick<FileLine, 'amount' | 'currency'>) => <>{amount === null ? '—' : `${num(amount)} ${currency}`}</>

const FILTERS = ['all', 'new', 'to_check'] as const

function Lines({ file, phone }: Pick<Props, 'file' | 'phone'>) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all')
  const lines = file.lines.filter((l) => filter === 'all' || l.status === filter)
  const filters = (
    <span className="periods" role="group" aria-label={t('import.show')}>
      {FILTERS.map((f) => (
        <button key={f} type="button" className={f === filter ? 'on' : ''} aria-pressed={f === filter} onClick={() => setFilter(f)}>
          {t(f === 'all' ? 'import.all' : `import.status.${f}`)}
        </button>
      ))}
    </span>
  )
  return (
    <Box code="FILE" title={t('import.in_file')} right={!phone && filters}>
      {phone && <div className="lines-head"><h3>{t('import.in_file')}</h3>{filters}</div>}
      {!lines.length && <p className="note">{t('import.none')}</p>}
      {phone ? (
        <ul className="holding-list">
          {lines.map((l) => (
            <li key={l.line} className="list-row">
              <b>{kindOf(l.kind)} {l.quantity !== null && quantity(l.quantity)} {l.symbol}</b>
              <span><Amount {...l} /></span>
              <small>{date(l.day)} · {t('import.line', { n: l.line })}</small>
              <small><Status {...l} /></small>
            </li>
          ))}
        </ul>
      ) : !!lines.length && (
        <div className="scroll-x">
          <table className="figures">
            <thead>
              <tr>
                {(['holding.date', 'holding.type', 'portfolio.security', 'portfolio.quantity', 'portfolio.price', 'import.amount', 'import.status'] as const)
                  .map((key) => <th key={key} scope="col">{t(key)}</th>)}
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.line}>
                  <th scope="row">{date(l.day)}</th>
                  <td>{kindOf(l.kind)}</td>
                  <td>{l.symbol ? <b className="ticker">{l.symbol}</b> : '—'}</td>
                  <td>{l.quantity === null ? '—' : quantity(l.quantity)}</td>
                  <td>{l.price === null ? '—' : `${shown(l.price)} ${l.currency}`}</td>
                  <td><Amount {...l} /></td>
                  <td><Status {...l} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Box>
  )
}

const Compare = ({ file, account }: Pick<Props, 'file' | 'account'>) => (
  <Box code="CTRL" title={t('import.compare')} right={account}>
    <dl className="lines">
      {file.after.map((p) => (
        <div key={`${p.type} ${p.symbol}`}>
          <dt>{p.type === 'cash' ? t('portfolio.cash_in', { currency: p.symbol }) : p.symbol}</dt>
          <dd>{p.type === 'cash' ? num(p.quantity) : quantity(p.quantity)}</dd>
        </div>
      ))}
    </dl>
    <p className="note">{t('import.compare_note')}</p>
  </Box>
)

const of = (file: BrokerFile, missing: Missing) => file.lines.filter((l) => l.missing === missing)

function Check(props: Props) {
  const { file, broker, settled, onImport, phone } = props
  const { counts } = file
  const left = unsettled(settled)
  const tiles = [['new', counts.new, 'up'], ['already_there', counts.alreadyThere, ''], ['to_check', counts.toCheck, 'warn']] as const
  const actions = (
    <div className="add-actions">
      <button type="button" className="action main" onClick={onImport}>{t('import.add_n', { n: counts.new })}</button>
      <a className="action" href={HOME}>{t('add.cancel')}</a>
    </div>
  )
  return (
    <>
      <div className="with-actions">
        <div>
          <Head title={t('import.check_title')} back={to('import')} name={t('import.step.file')} phone={phone} />
          <p className="note">{file.name} · {broker} · {t('import.lines', { n: counts.all })}. {t('import.nothing_saved')}</p>
        </div>
        {!phone && actions}
      </div>
      <Progress at={1} />
      <dl className="summary-tiles">
        {tiles.map(([status, n, tone]) => (
          <div key={status}><dt>{t(`import.status.${status}`)}</dt><dd><strong className={tone}>{n}</strong><br />{t(`import.will.${status}`)}</dd></div>
        ))}
      </dl>
      <div className="add-grid">
        <Lines file={file} phone={phone} />
        <Box code="CHK" title={t('import.to_check', { n: counts.toCheck })}>
          {left.map((missing) => {
            const lines = of(file, missing)
            return (
              <div key={missing} className="check-item">
                <b>{missing === 'security' ? lines[0].symbol : `${kindOf(lines[0].kind)}, ${date(lines[0].day)}`}</b>
                <span className="dim">{t('import.line', { n: lines[0].line })}</span>
                <p>{t(`import.missing.${missing}`, { n: lines.length })}</p>
              </div>
            )
          })}
          {!left.length && <p className="up">✓ {t('import.all_settled')}</p>}
          <p><a className="action" href={to('import/lines')}>{t(left.length ? 'import.settle' : 'import.see_settled')}</a></p>
        </Box>
        <Compare {...props} />
      </div>
      {phone && actions}
    </>
  )
}

function SecurityLine({ lines, unknown, securities, close, onSettle }: { lines: FileLine[]; onSettle: (asset: string | null) => void } & Pick<BrokerFile, 'unknown'> & Pick<Props, 'securities' | 'close'>) {
  const [asset, setAsset] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const select = useRef<HTMLSelectElement>(null)
  const chosen = securities.find((s) => s.asset === asset)
  const far = chosen && lines.flatMap((l) => {
    const at = close(asset, l.day)
    return at !== null && isFar(l.price!, at) ? [{ ...l, at }] : []
  })[0]
  return (
    <form noValidate onSubmit={(e) => {
      e.preventDefault()
      setSubmitted(true)
      if (chosen) onSettle(asset)
      else select.current?.focus()
    }}>
      <p>{t('import.choose_once', { n: lines.length })}</p>
      <ul className="note">{lines.map((l) => <li key={l.line}>{date(l.day)} · {kindOf(l.kind)} {quantity(l.quantity!)} × {shown(l.price)} {l.currency}</li>)}</ul>
      <Entered name={t('import.which')} error={submitted && !chosen ? t('add.error.required') : undefined}
        hint={far ? undefined : t('import.same_currency', { currency: lines[0].currency! })}>
        {(props) => (
          <select {...props} ref={select} value={asset} onChange={(e) => setAsset(e.target.value)}>
            <option value="">—</option>
            {securities.filter((s) => s.currency === lines[0].currency).map((s) => <option key={s.asset} value={s.asset}>{s.symbol} · {s.name}</option>)}
          </select>
        )}
      </Entered>
      {far && (
        <p className="notice" role="status"><b aria-hidden="true">!</b><span>{t('import.far', {
          symbol: chosen.symbol, day: date(far.day), close: shown(far.at), price: shown(far.price), currency: far.currency! })}</span></p>
      )}
      <div className="add-actions">
        <button className="action main">{t('import.use_security')}</button>
        <button type="button" className="action" onClick={() => onSettle(unknown)}>{t('import.no_price')}</button>
        <button type="button" className="action" onClick={() => onSettle(null)}>{t('import.leave_out')}</button>
      </div>
    </form>
  )
}

function RateLine({ line, onSettle }: { line: FileLine; onSettle: (rate: number | null) => void }) {
  const [text, setText] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const rate = typed(text)
  const wrong = rate === null ? t('add.error.required') : rate > 0 && rate < 1000 ? undefined : t('add.error.number')
  return (
    <form noValidate onSubmit={(e) => {
      e.preventDefault()
      setSubmitted(true)
      if (wrong) input.current?.focus()
      else onSettle(rate)
    }}>
      <p>{t('import.no_rate', { amount: `${num(line.amount)} ${line.currency}` })}</p>
      <Entered name={t('import.rate', { currency: line.currency! })} hint={t('import.rate_hint')} error={submitted ? wrong : undefined}>
        {(props) => <input {...props} ref={input} inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />}
      </Entered>
      <div className="add-actions">
        <button className="action main">{t('import.use_rate')}</button>
        <button type="button" className="action" onClick={() => onSettle(null)}>{t('import.leave_out')}</button>
      </div>
    </form>
  )
}

function Settle({ file, settled, done, securities, close, onSettle, phone }: Props) {
  const all = MISSING.reduce((n, m) => n + of(file, m).length, 0)
  const settle = (missing: Missing, value: string | number | null) => onSettle({ ...settled, [missing]: value })
  const result = (missing: Missing) => {
    const value = settled[missing]
    if (value === null) return t('import.was.left_out')
    if (missing === 'rate') return t('import.was.rate', { currency: of(file, 'rate')[0].currency!, rate: num(value as number, 4) })
    if (missing === 'spin_off') return t('import.was.by_hand')
    return value === file.unknown ? t('import.was.no_price') : t('import.was.security', { symbol: of(file, 'security')[0].symbol! })
  }
  const back = (
    <a className="action main" href={to(done ? 'import' : 'import/check')}>{t('import.go_back')}</a>
  )
  return (
    <>
      <Head title={t('import.settle_title', { n: all })} back={to(done ? 'import' : 'import/check')} name={t('import.the_file')} phone={phone} />
      <div className="add-grid">
        <div className="settle">
          {MISSING.map((missing) => {
            const lines = of(file, missing)
            const [{ line, symbol, day, kind }] = lines
            const open = settled[missing] === undefined
            // Une fois importée, une ligne ajoutée ne change plus : il faudrait annuler l'import.
            const fixed = done && lines[0].status === 'new'
            return (
              <Box key={missing} code={`L${line}`} right={t('import.line', { n: line })}
                title={`${missing === 'security' ? (open ? symbol : t('import.short.security')) : `${kindOf(kind)}${symbol ? ` ${symbol}` : ''}, ${date(day)}`}${open ? ` · ${t(`import.short.${missing}`).toLocaleLowerCase()}` : ''}`}>
                {!open ? (
                  <p className="settled"><span><b className="up">✓</b> {result(missing)}</span>
                    {!fixed && <button type="button" className="action" onClick={() => onSettle({ ...settled, [missing]: undefined })}>{t('import.change')}</button>}</p>
                ) : missing === 'security' ? (
                  <SecurityLine lines={lines} unknown={file.unknown} securities={securities} close={close} onSettle={(v) => settle(missing, v)} />
                ) : missing === 'rate' ? (
                  <RateLine line={lines[0]} onSettle={(v) => settle(missing, v)} />
                ) : (
                  <>
                    <p>{t('import.by_hand_text')}</p>
                    <div className="add-actions">
                      <a className="action" href={href({ ...route('portfolio'), add: { kind: 'buy' } })} onClick={() => settle(missing, 'by_hand')}>{t('import.by_hand')}</a>
                      <button type="button" className="action" onClick={() => settle(missing, null)}>{t('import.leave_out')}</button>
                    </div>
                  </>
                )}
              </Box>
            )
          })}
        </div>
        <Box code="LEFT" title={t('import.left')}>
          <dl className="lines">
            <div><dt><b>{t('import.settled')}</b></dt><dd role="status"><b>{t('import.n_of', { n: all - file.counts.toCheck, all })}</b></dd></div>
            {MISSING.map((m) => <div key={m}><dt>{t(`import.short.${m}`)}</dt><dd>{settled[m] === undefined ? of(file, m).length : '✓'}</dd></div>)}
          </dl>
        </Box>
        <Box code="NOTE" title={t('import.can_stop')}>
          <p>{t('import.can_stop_text')}</p>
          <div className="add-actions">{back}</div>
        </Box>
      </div>
    </>
  )
}

function Done(props: Props) {
  const { file, onUndo, phone } = props
  const { counts } = file
  return (
    <>
      <Head title={t('import.done_title')} back={HOME} name={t('holding.back')} phone={phone} />
      <Progress at={2} />
      <p className="up" role="status">✓ {t('import.added', { n: counts.new })}</p>
      <p>{t('import.others', { there: counts.alreadyThere, left: counts.leftOut })}</p>
      {counts.toCheck > 0 && (
        <p className="notice"><b aria-hidden="true">!</b><span>{t('import.totals_wrong', { n: counts.toCheck })}</span>
          <a className="action" href={to('import/lines')}>{t('import.see_them')}</a></p>
      )}
      <div className="add-grid">
        {!phone && <Compare {...props} />}
        <Box code="UNDO" title={t('import.undo_title')}>
          <p>{t(file.canUndo ? 'import.undo_text' : 'import.no_undo')}</p>
          <div className="add-actions">
            <a className="action main" href={HOME}>{t('import.see_holdings')}</a>
            {file.canUndo && <button type="button" className="action" onClick={onUndo}>{t('import.undo')}</button>}
          </div>
          {counts.toCheck === 0 && counts.leftOut > 0 && <p className="note">{rich('import.review', { link: <a href={to('import/lines')}>{t('import.see_settled')}</a> })}</p>}
        </Box>
        {phone && <Compare {...props} />}
      </div>
    </>
  )
}

/** Importer le fichier d'un courtier : le choisir, vérifier ses lignes, puis voir ce qui a été ajouté. */
export function Import(props: Props) {
  if (props.screen === 'import/lines') return <Settle {...props} />
  if (props.done) return <Done {...props} />
  return props.screen === 'import/check' ? <Check {...props} /> : <Choose {...props} />
}
