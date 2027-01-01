/** Éléments communs aux vues du portefeuille. */
import type { ReactNode } from 'react'
import { percent, signed, tone } from '../../format'
import { label, locale, rich, subtitle, t, type Key } from '../../i18n'
import type { PeriodId } from '../routes'
import { colorOf } from './colors'
import type { Account, Position, Slice, Split, Unit } from './types'

export function Box({ code, title, right, children, className = '' }:
  { code: string; title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel box ${className}`}>
      <header className="panel-head">
        <span className="panel-code" aria-hidden="true">{code}</span>
        <h2 className="panel-title">{title}</h2>
        {right && <span className="panel-right">{right}</span>}
      </header>
      <div className="box-body">{children}</div>
    </section>
  )
}

/** Montant en euros, affiché dans la monnaie choisie, avec son signe et sa couleur. */
export function Signed({ value, unit, digits = 2 }: { value: number | null; unit: Unit; digits?: number }) {
  if (value === null || value === 0) return <>—</>
  return <span className={tone(value)}>{signed(value / unit.rate, digits)}</span>
}

/** Grand chiffre en tête d'une vue. */
export function Headline({ title, value, unit, children }:
  { title: string; value: ReactNode; unit: Unit; children?: ReactNode }) {
  return (
    <div className="total">
      <h2>{title}</h2>
      <p><strong>{value}</strong> <span className="dim">{unit.currency}</span></p>
      {children && <p>{children}</p>}
    </div>
  )
}

export const NoPrice = () => <b className="no-price">{t('portfolio.no_price')}</b>

export function LeftOut({ symbols, text, children }: { symbols: string[]; text: Key; children?: ReactNode }) {
  if (!symbols.length) return null
  return (
    <p className="notice">
      <b aria-hidden="true">!</b>
      <span>{rich(text, { symbols: <strong>{symbols.join(', ')}</strong> })}</span>
      {children}
    </p>
  )
}

export function Periods<P extends PeriodId>({ all, value, onChange }:
  { all: readonly P[]; value: P; onChange: (period: P) => void }) {
  return (
    <div className="periods" role="group" aria-label={t('period.title')}>
      {all.map((p) => (
        <button key={p} type="button" className={p === value ? 'on' : ''} aria-pressed={p === value} onClick={() => onChange(p)}>
          {t(`period.${p}`)}
        </button>
      ))}
    </div>
  )
}

/** Titre ou argent : « AAPL Apple », « Liquidités en EUR ». `link` : adresse du titre, ouverte par son symbole. */
export function Name({ of: { symbol, name, type }, link }: { of: Pick<Position, 'symbol' | 'name' | 'type'>; link?: string }) {
  if (type === 'cash') return <>{t('portfolio.cash_in', { currency: symbol })}</>
  const ticker = <b className="ticker">{symbol}</b>
  return <>{link ? <a href={link}>{ticker}</a> : ticker} <span className="dim">{subtitle(symbol, name)}</span></>
}

function sliceName(split: Split, code: string, accounts: Account[]): string {
  if (split === 'account') return accounts.find((a) => a.id === code)?.name ?? code
  if (split === 'currency') return code
  if (split === 'country' && /^[A-Z]{2}$/.test(code)) return new Intl.DisplayNames(locale(), { type: 'region' }).of(code) ?? code
  return label(`portfolio.${split}.${code}`, code)
}

/** Parts d'un tout : une barre, puis le nom et la part de chacune. */
export function Slices({ split, slices, accounts = [], short = false }:
  { split: Split; slices: Slice[]; accounts?: Account[]; short?: boolean }) {
  const ids = accounts.map((a) => a.id)
  return (
    <div className={`slices ${short ? 'short' : ''}`}>
      <div className="slices-bar" aria-hidden="true">
        {slices.map(({ code, weight }) => (
          <i key={code} title={`${sliceName(split, code, accounts)} ${percent(weight, 1)}`}
            style={{ flexGrow: weight, background: colorOf(split, code, ids) }} />
        ))}
      </div>
      <ul>
        {slices.map(({ code, weight }) => (
          <li key={code}>
            <i style={{ background: colorOf(split, code, ids) }} />
            <span>{sliceName(split, code, accounts)}</span> <span>{percent(weight, short ? 0 : 1)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Barre dont la longueur est `part`, de 0 à 1. */
export const Bar = ({ part, color }: { part: number; color: string }) => (
  <div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(Math.abs(part), 1) * 100}%`, background: color }} /></div>
)
