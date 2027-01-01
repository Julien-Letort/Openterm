import { useState } from 'react'
import { num } from '../../format'
import { rich, t } from '../../i18n'
import { Box } from '../portfolio/parts'
import { href } from '../routes'
import { country } from './pages'
import { Back, Pages, Status } from './parts'
import { Residence } from './Residence'
import { ResidenceBar } from './ResidenceBar'
import { COUNTRIES, toCheck, type Point, type Stay, type TaxAccount, type UsPerson } from './residence'
import './tax.css'

const FILES = ['transactions', 'sales', 'income', 'accounts'] as const
export type FileId = (typeof FILES)[number]

/** Ce que la personne a saisi. Les points et les comptes vérifiés sont notés « 2026/isa ». */
export interface TaxState {
  year: number
  stays: Record<number, Stay[]>
  usPerson: UsPerson
  done: string[]
  ticked: string[]
  notes: Record<string, string>
}
interface Props {
  years: number[]
  points: Point[]
  accounts: TaxAccount[]
  /** Lignes de chaque fichier. */
  files: Record<FileId, number>
  /** Opérations dont le taux de change manque, et où les voir. */
  ratesMissing: { id: string; link: string }[]
  state: TaxState
  onChange: (state: TaxState) => void
  onExport: (file: FileId) => void
  /** Écran ouvert : un point, ou « residence ». */
  open?: string
  onClose: () => void
  phone: boolean
}

const linkTo = (asset: string) => href({ module: 'tax', view: 'summary', asset })
const toggle = (all: string[], one: string) => (all.includes(one) ? all.filter((x) => x !== one) : [...all, one])

function PointText({ point, accounts }: { point: Point; accounts: TaxAccount[] }) {
  if (point.id === 'foreign_accounts') {
    return point.countries.map((c) => {
      const abroad = accounts.filter((a) => point.accounts.includes(a.id) && a.country !== c).map((a) => a.name)
      return <p key={c}>{t('tax.held_outside', { country: country(c), accounts: abroad.join(', ') })}</p>
    })
  }
  if (point.id === 'foreign_fund') return <p>{t('tax.fund_text', { symbols: point.symbols.join(', ') })}</p>
  return <p>{t('tax.account_text', { countries: point.countries.map(country).join(', ') })}</p>
}

function PointScreen({ point, accounts, state, onChange, onClose, phone }:
  { point: Point } & Pick<Props, 'accounts' | 'state' | 'onChange' | 'onClose' | 'phone'>) {
  const key = (id: string) => `${state.year}/${id}`
  const done = state.done.includes(key(point.id))
  const shown = accounts.filter((a) => point.accounts.includes(a.id))
  return (
    <>
      <Back title={t(`tax.point.${point.id}`)} phone={phone}><Status done={done} /></Back>
      <div className="holding-grid">
        <Box code="CHK" title={t(shown.length ? 'tax.your_accounts' : 'tax.why')}>
          {point.id === 'foreign_accounts' && <p>{t('tax.accounts_text')}</p>}
          <PointText point={point} accounts={accounts} />
          {shown.length > 0 && (
            <ul className="holding-list">
              {shown.map((a) => (
                <li key={a.id}>
                  <label className="tick">
                    <input type="checkbox" checked={state.ticked.includes(key(a.id))}
                      onChange={() => onChange({ ...state, ticked: toggle(state.ticked, key(a.id)) })} />
                    <span>{a.name}<small>{country(a.country)}</small></span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="action main"
            onClick={() => { onChange({ ...state, done: toggle(state.done, key(point.id)) }); if (!done) onClose() }}>
            {t(done ? 'tax.reopen' : 'tax.mark_done')}
          </button>
        </Box>
        <div>
          <Box code="SRC" title={t('tax.check_with')}><p><Pages of={point} /></p></Box>
          <Box code="NOTE" title={t('tax.note')}>
            <div className="entry">
              <textarea aria-label={t('tax.note')} rows={3} maxLength={500} value={state.notes[key(point.id)] ?? ''}
                onChange={(e) => onChange({ ...state, notes: { ...state.notes, [key(point.id)]: e.target.value } })} />
            </div>
            <p className="notice"><b aria-hidden="true">!</b> <span>{t('tax.general')}</span></p>
          </Box>
        </div>
      </div>
    </>
  )
}

/** Préparer sa déclaration : où l'on a vécu, ce qu'il faut vérifier, et les fichiers pour un comptable. Aucun impôt calculé. */
export function Tax(props: Props) {
  const { years, points, accounts, files, ratesMissing, state, onChange, onExport, open, onClose, phone } = props
  const [exporting, setExporting] = useState(false)
  const { year, usPerson } = state
  const stays = state.stays[year]
  const shown = toCheck(points, accounts, stays, usPerson)
  const isDone = (p: Point) => state.done.includes(`${year}/${p.id}`)
  const opened = shown.find((p) => p.id === open)

  if (open === 'residence') {
    return <Residence year={year} stays={stays} usPerson={usPerson} phone={phone}
      onSave={(next, us) => { onChange({ ...state, stays: { ...state.stays, [year]: next }, usPerson: us }); onClose() }} />
  }
  if (opened) return <PointScreen {...props} point={opened} />

  const left = shown.filter((p) => !isDone(p)).length
  const filesBox = (
    <Box code="EXP" title={t('tax.accountant')}>
      <table className="figures">
        <thead><tr><th scope="col">{t('tax.file')}</th><th scope="col">{t('tax.lines')}</th><th scope="col">{t('tax.format')}</th></tr></thead>
        <tbody>
          {FILES.map((file) => (
            <tr key={file}>
              <th scope="row">{t(`tax.file.${file}`)}</th><td>{num(files[file], 0)}</td>
              <td><button type="button" className="action" aria-label={t('tax.download', { file: t(`tax.file.${file}`) })}
                onClick={() => onExport(file)}>↓ CSV</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">{t('tax.history')}</p>
      {ratesMissing.map(({ id, link }) => (
        <p key={id} className="notice"><b aria-hidden="true">!</b>
          <span>{rich('tax.rate_missing', { review: <a href={link}>{t('tax.review')}</a> })}</span></p>
      ))}
    </Box>
  )
  return (
    <>
      <div className="risk-head">
        <div><h2>{t('tax.prepare', { year })}</h2><p>{t('tax.not_advice')}</p></div>
        <div className="periods" role="group" aria-label={t('tax.year')}>
          {years.map((y) => (
            <button key={y} type="button" className={y === year ? 'on' : ''} aria-pressed={y === year} onClick={() => onChange({ ...state, year: y })}>
              {y}
            </button>
          ))}
        </div>
      </div>
      <div className="holding-grid">
        <div>
          <Box code="RES" title={t('tax.lived', { year })} right={<a href={linkTo('residence')}>{t('tax.edit')}</a>}>
            <ResidenceBar stays={stays} year={year} />
            <p><span className="dim">{t('tax.us_person')}</span> {t(`tax.us_${usPerson}`)}</p>
            <p className="note">{t('tax.we_ask')}</p>
          </Box>
          <Box code="CHK" title={t('tax.check')} right={t('tax.count', { left, done: shown.length - left })}>
            {!shown.length && <p>{t('tax.nothing')}</p>}
            <ul className="holding-list">
              {shown.map((p) => (
                <li key={p.id} className="point">
                  <h3><a href={linkTo(p.id)}>{t(`tax.point.${p.id}`)}</a></h3>
                  <Status done={isDone(p)} />
                  <div><PointText point={p} accounts={accounts} /></div>
                  <Pages of={p} />
                  <button type="button" className="action" aria-label={`${t(isDone(p) ? 'tax.reopen' : 'tax.mark_done')} : ${t(`tax.point.${p.id}`)}`}
                    onClick={() => onChange({ ...state, done: toggle(state.done, `${year}/${p.id}`) })}>
                    {t(isDone(p) ? 'tax.reopen' : 'tax.mark_done')}
                  </button>
                </li>
              ))}
            </ul>
          </Box>
        </div>
        <div>
          {phone && (
            <button type="button" className="action main" aria-expanded={exporting} onClick={() => setExporting(!exporting)}>{t('tax.export')}</button>
          )}
          {(!phone || exporting) && filesBox}
          <Box code="COV" title={t('tax.handled')}>
            <table className="figures wrap">
              <thead><tr>{(['country', 'check', 'exported', 'gains'] as const).map((c) => <th key={c} scope="col">{t(`tax.${c}`)}</th>)}</tr></thead>
              <tbody>
                {COUNTRIES.map((c) => (
                  <tr key={c}><th scope="row">{country(c)}</th><td className="up">✓ {t('tax.us_yes')}</td><td className="up">✓ {t('tax.us_yes')}</td>
                    <td className="dim">{t('tax.not_yet')}</td></tr>
                ))}
              </tbody>
            </table>
          </Box>
        </div>
      </div>
    </>
  )
}
