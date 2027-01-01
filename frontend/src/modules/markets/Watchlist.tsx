import { useId, useState } from 'react'
import { pct, price, tone } from '../../format'
import { plural, securityName, t } from '../../i18n'
import { Box } from '../portfolio/parts'
import { href } from '../routes'
import { chartOf } from './links'
import type { Watched, Watching } from './types'

export const Dot = () => <i className="held" aria-hidden="true" />

/** Titres suivis, ceux que l'on détient marqués d'un point. */
export function WatchTable({ rows }: { rows: Watched[] }) {
  if (!rows.length) return <p className="note">{t('markets.watch_empty')}</p>
  return (
    <>
      <table className="figures">
        <thead>
          <tr><th scope="col">{t('markets.ticker')}</th><th scope="col">{t('markets.last')}</th><th scope="col">{t('markets.change')}</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.symbol}>
              <th scope="row" className={row.held ? 'is-held' : 'not-held'}>{row.held && <Dot />}
                <a className="ticker" href={chartOf(row.symbol)}>{row.symbol}</a>
                {row.held && <span className="sr-only">{t('markets.held')}</span>}</th>
              <td>{price(row.price)}</td>
              <td className={tone(row.changePct)}>{pct(row.changePct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.some((r) => r.held) && <p className="note" aria-hidden="true"><Dot /> {t('markets.held')}</p>}
    </>
  )
}

export function WatchEdit({ watching: { symbols, known, onChange }, phone }: { watching: Watching; phone: boolean }) {
  const [removed, setRemoved] = useState<{ symbol: string; at: number } | null>(null)
  const [chosen, setChosen] = useState('')
  const field = useId()
  const name = (symbol: string) => securityName(symbol, known.find((k) => k.symbol === symbol)?.name)
  const move = (i: number, by: number) => {
    const next = [...symbols]
    next.splice(i + by, 0, ...next.splice(i, 1))
    onChange(next)
  }
  const others = known.filter((k) => !symbols.includes(k.symbol))
  const back = href({ module: 'markets', view: phone ? 'watchlist' : 'overview' })
  return (
    <>
      <div className="holding-head">
        {phone && <a className="back" href={back} aria-label={t('view.watchlist')}>←</a>}
        <h2>{t('markets.edit_title')}</h2>
        {!phone && <a className="back" href={back}>← {t('module.markets')}</a>}
      </div>
      <div className="watch-edit">
        <Box code="W" title={plural('markets.count', symbols.length)}>
          <ul className="holding-list">
            {symbols.map((symbol, i) => (
              <li key={symbol} className="edit-row">
                <span><b className="ticker">{symbol}</b> <span className="dim">{name(symbol)}</span></span>
                <button type="button" className="action" disabled={!i} aria-label={t('markets.up', { symbol })} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="action" disabled={i === symbols.length - 1} aria-label={t('markets.down', { symbol })}
                  onClick={() => move(i, 1)}>↓</button>
                <button type="button" className="action" aria-label={t('markets.remove', { symbol })}
                  onClick={() => { setRemoved({ symbol, at: i }); onChange(symbols.filter((s) => s !== symbol)) }}>✕</button>
              </li>
            ))}
          </ul>
          <a className="action main" href={back}>{t('markets.done')}</a>
        </Box>
        <div>
          <Box code="ADD" title={t('markets.add')}>
            <form className="entry" onSubmit={(e) => {
              e.preventDefault()
              if (chosen) onChange([...symbols, chosen])
              if (chosen === removed?.symbol) setRemoved(null)
              setChosen('')
            }}>
              <label htmlFor={field}>{t('portfolio.security')}</label>
              <select id={field} value={chosen} onChange={(e) => setChosen(e.target.value)}>
                <option value="" disabled>{t('add.choose')}</option>
                {others.map((k) => <option key={k.symbol} value={k.symbol}>{k.symbol} · {securityName(k.symbol, k.name)}</option>)}
              </select>
              <button className="action" disabled={!chosen}>{t('markets.add_it')}</button>
            </form>
          </Box>
          {removed && !symbols.includes(removed.symbol) && (
            <Box code="UNDO" title={t('markets.removed')}>
              <div className="edit-row" role="status">
                <span><b className="ticker">{removed.symbol}</b> <span className="dim">{name(removed.symbol)}</span></span>
                <button type="button" className="action"
                  onClick={() => { onChange(symbols.toSpliced(removed.at, 0, removed.symbol)); setRemoved(null) }}>{t('markets.undo')}</button>
              </div>
            </Box>
          )}
          <p className="note">{t('markets.watch_note')}</p>
        </div>
      </div>
    </>
  )
}
