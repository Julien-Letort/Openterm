import { useId, useState } from 'react'
import { day } from '../../format'
import { t } from '../../i18n'
import { Box } from '../portfolio/parts'
import { href, route } from '../routes'
import { country } from './pages'
import { Back } from './parts'
import { ResidenceBar } from './ResidenceBar'
import { COUNTRIES, isInOrder, nextStart, US_PERSON, withEnds, type Country, type Stay, type UsPerson } from './residence'

interface Props {
  year: number
  stays: Stay[]
  usPerson: UsPerson
  onSave: (stays: Stay[], usPerson: UsPerson) => void
  phone: boolean
}

/** Où l'on a vécu dans l'année : chaque pays depuis une date, jusqu'à la veille du suivant. */
export function Residence({ year, stays, usPerson, onSave, phone }: Props) {
  const [draft, setDraft] = useState(stays)
  const [us, setUs] = useState(usPerson)
  const id = useId()
  const change = (i: number, next: Partial<Stay>) => setDraft(draft.map((s, n) => (n === i ? { ...s, ...next } : s)))
  const wrong = draft.map((_, i) => !isInOrder(draft, year, i))
  const valid = !wrong.includes(true)
  const ends = valid ? withEnds(draft, year) : null
  const next = valid ? nextStart(draft, year) : null
  return (
    <form className="tax-form" onSubmit={(e) => { e.preventDefault(); if (valid) onSave(draft, us) }}>
      <Back title={t('tax.residence')} phone={phone} />
      <Box code="RES" title={t('tax.countries', { year })}>
        {valid && <ResidenceBar stays={draft} year={year} />}
        {draft.map((stay, i) => (
          <fieldset key={i} className="stay">
            <legend>{i + 1}. {country(stay.country)}</legend>
            <div className="entry">
              <label htmlFor={`${id}c${i}`}>{t('tax.country')}</label>
              <select id={`${id}c${i}`} value={stay.country} onChange={(e) => change(i, { country: e.target.value as Country })}>
                {COUNTRIES.map((c) => <option key={c} value={c}>{country(c)}</option>)}
              </select>
            </div>
            <div className="entry">
              <label htmlFor={`${id}f${i}`}>{t('tax.from')}</label>
              {/* L'année commence dans le premier pays. */}
              <input id={`${id}f${i}`} type="date" value={stay.from} disabled={!i} min={`${year}-01-02`} max={`${year}-12-31`}
                aria-invalid={wrong[i]} aria-describedby={wrong[i] ? `${id}e${i}` : undefined}
                onChange={(e) => change(i, { from: e.target.value })} />
              {wrong[i] && <small id={`${id}e${i}`} className="wrong">{t('tax.order')}</small>}
            </div>
            <p className="entry"><span className="dim">{t('tax.to')}</span> {ends ? day(ends[i].to) : '—'}</p>
            {i > 0 && (
              <button type="button" className="action" aria-label={t('tax.remove', { country: country(stay.country) })}
                onClick={() => setDraft(draft.filter((_, n) => n !== i))}>✕</button>
            )}
          </fieldset>
        ))}
        <button type="button" className="action" disabled={!next}
          onClick={() => setDraft([...draft, { country: COUNTRIES.find((c) => !draft.some((s) => s.country === c)) ?? 'FR', from: next! }])}>
          + {t('tax.add_country')}
        </button>
        {draft.some((s) => s.country === 'GB') && <p className="note">{t('tax.uk_year')}</p>}
      </Box>
      <Box code="US" title={t('tax.us_question')}>
        <div className="periods" role="group" aria-label={t('tax.us_question')}>
          {US_PERSON.map((answer) => (
            <button key={answer} type="button" className={answer === us ? 'on' : ''} aria-pressed={answer === us} onClick={() => setUs(answer)}>
              {t(`tax.us_${answer}`)}
            </button>
          ))}
        </div>
        <p className="note">{t('tax.us_note')}</p>
      </Box>
      <p className="notice info">{t('tax.used_for')}</p>
      <div className="add-actions">
        <button className="action main" disabled={!valid}>{t('tax.save')}</button>
        <a className="action" href={href(route('tax'))}>{t('tax.cancel')}</a>
      </div>
    </form>
  )
}
