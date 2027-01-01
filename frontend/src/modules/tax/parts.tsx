import { Fragment, type ReactNode } from 'react'
import { t } from '../../i18n'
import { href, route } from '../routes'
import { country, pageOf } from './pages'
import type { Point } from './residence'

export function Back({ title, phone, children }: { title: string; phone: boolean; children?: ReactNode }) {
  const back = href(route('tax'))
  return (
    <div className="holding-head">
      {phone && <a className="back" href={back} aria-label={t('module.tax')}>←</a>}
      <h2>{title}</h2>
      {children}
      {!phone && <a className="back" href={back}>← {t('module.tax')}</a>}
    </div>
  )
}

export const Status = ({ done }: { done: boolean }) => (
  <span className={done ? 'tax-status done' : 'tax-status'}>{done ? `✓ ${t('tax.done')}` : t('tax.to_check')}</span>
)

/** Page officielle de chaque pays concerné. */
export const Pages = ({ of: point }: { of: Point }) => (
  <span>{t('tax.official')}{' '}
    {point.countries.map((c, i) => (
      <Fragment key={c}>{i > 0 && ' · '}<a href={pageOf(point.id, c)} target="_blank" rel="noopener noreferrer">{country(c)} ↗</a></Fragment>
    ))}
  </span>
)
