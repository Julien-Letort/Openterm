import { day } from '../../format'
import { t } from '../../i18n'
import { country } from './pages'
import { withEnds, type Stay } from './residence'

/** L'année, partagée entre les pays où l'on a vécu. */
export function ResidenceBar({ stays, year }: { stays: Stay[]; year: number }) {
  const ends = withEnds(stays, year)
  return (
    <div>
      <div className="stays">
        {ends.map((s) => <b key={s.from} data-country={s.country} style={{ flexGrow: s.days }}>{country(s.country)}</b>)}
      </div>
      <p className="stays-dates">
        <span>{day(ends[0].from)}</span>
        {ends.slice(1).map((s) => <span key={s.from}>{t('tax.moved', { day: day(s.from) })}</span>)}
        <span>{day(ends.at(-1)!.to)}</span>
      </p>
    </div>
  )
}
