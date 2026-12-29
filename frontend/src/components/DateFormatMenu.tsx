import { DATE_FORMATS, useDateFormat, type DateFormat } from '../dates'
import { t } from '../i18n'

/** Choix du format des dates, dans le profil. Chaque bouton montre la même date. */
export function DateFormatMenu({ onChoose }: { onChoose: (format: DateFormat) => void }) {
  const chosen = useDateFormat()
  const labels: Record<DateFormat, string> = {
    auto: t('dates.auto'), dmy: '24/12/2026', mdy: '12/24/2026', ymd: '2026-12-24',
  }
  return (
    <span className="periods choices" role="group" aria-label={t('dates.title')}>
      {(Object.keys(DATE_FORMATS) as DateFormat[]).map((format) => (
        <button key={format} className={format === chosen ? 'on' : ''} aria-pressed={format === chosen}
          onClick={() => onChoose(format)}>
          {labels[format]}
        </button>
      ))}
    </span>
  )
}
