import { useEffect, useRef, useState } from 'react'
import { optionsApi, type OptionChain, type OptionSide } from '../../api'
import { optionsText } from '../../ai'
import { compact, day, num, percent, price } from '../../format'
import { usePolling } from '../../hooks'
import { subtitle, t } from '../../i18n'
import { NARROW, useMedia } from '../../media'
import { SERIES } from '../../palette'
import { MockTag, Panel, Status } from '../Panel'

interface Props {
  symbol: string
  active: boolean
  onFocus: () => void
  onIVol: () => void
}

// Prix d'exercice affichés de part et d'autre du cours (0 : tous).
const WINDOWS = [8, 15, 0]

const pctIV = (v: number | null | undefined) => num(v == null ? v : v * 100, 1)
// Prix d'options : toujours 2 décimales (le format général en met 4 sous 10).
const p2 = (v: number | null | undefined) => num(v)
const n0 = (v: number | null | undefined) => num(v, 0)

/** Volume supérieur à l'intérêt ouvert : positions vraisemblablement ouvertes aujourd'hui. */
const unusual = (s: OptionSide | null) => !!s && s.volume >= 100 && s.volume > s.oi

export function OptionsMonitor({ symbol, active, onFocus, onIVol }: Props) {
  const [expiry, setExpiry] = useState<string | undefined>()
  const [win, setWin] = useState(15)
  const { data, error, loading } = usePolling(() => optionsApi.chain(symbol, expiry), 60_000, [symbol, expiry])
  const atmRef = useRef<HTMLTableRowElement>(null)

  useEffect(() => {
    setExpiry(undefined)
  }, [symbol])
  // Ramène la ligne à la monnaie au centre quand on change d'échéance.
  // (Accolades : les navigateurs récents renvoient une promesse, qu'un effet React ne doit pas renvoyer.)
  useEffect(() => {
    atmRef.current?.scrollIntoView({ block: 'center' })
  }, [data?.expiry, win])

  return (
    <Panel
      code="OMON"
      title={
        <>
          {t('options.title')} · <span className="ticker">{symbol}</span> <span className="dim">{subtitle(symbol, data?.name)}</span>
        </>
      }
      right={
        <>
          <MockTag source={data?.source} />
          <button className="link-btn" onClick={onIVol} title={t('options.to_vol_title')}>
            {t('options.to_vol')}
          </button>
          <span className="periods">
            {WINDOWS.map((w) => (
              <button key={w} className={w === win ? 'on' : ''} onClick={() => setWin(w)}
                title={w ? t('options.window_title', { n: w }) : t('options.all_title')}>
                {w ? `±${w}` : t('options.all')}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
      copy={data && !data.noOptions ? () => optionsText(data, win) : undefined}
    >
      <Status error={error} loading={loading && !data} />
      {data?.noOptions && (
        <div className="status">
          {t('options.none', { symbol })}
        </div>
      )}
      {data && !data.noOptions && <Chain data={data} win={win} expiry={expiry} onExpiry={setExpiry} atmRef={atmRef} />}
    </Panel>
  )
}

function Chain({
  data,
  win,
  onExpiry,
  atmRef,
}: {
  data: OptionChain
  win: number
  expiry?: string
  onExpiry: (e: string) => void
  atmRef: React.RefObject<HTMLTableRowElement | null>
}) {
  const s = data.summary!
  // Téléphone : calls ou puts, avec le prix d'exercice à gauche, plutôt que 13 colonnes.
  const narrow = useMedia(NARROW)
  const [shown, setShown] = useState<'call' | 'put'>('call')
  const spot = data.spot ?? 0
  const atmIdx = data.rows.reduce((best, r, i) => (Math.abs(r.strike - spot) < Math.abs(data.rows[best].strike - spot) ? i : best), 0)
  const rows = win ? data.rows.slice(Math.max(0, atmIdx - win), atmIdx + win + 1) : data.rows
  const maxOI = Math.max(1, ...rows.flatMap((r) => [r.call?.oi ?? 0, r.put?.oi ?? 0]))

  const columns = ['common.volume', 'options.oi', 'options.iv', 'options.bid', 'options.ask', 'common.last'] as const
  const side = (o: OptionSide | null, kind: 'call' | 'put') => {
    const color = kind === 'call' ? SERIES[0] : SERIES[1]
    const itm = o?.itm ? 'itm' : ''
    const oiBar = o ? `linear-gradient(to ${kind === 'call' ? 'left' : 'right'}, ${color}55 ${(o.oi / maxOI) * 100}%, transparent 0)` : undefined
    const cells = [
      <td key="vol" className={`num ${itm} ${unusual(o) ? 'unusual' : ''}`}
        title={unusual(o) ? t('options.unusual') : undefined}>
        {o ? n0(o.volume) : ''}
        {unusual(o) ? ' ●' : ''}
      </td>,
      <td key="oi" className={`num oi ${itm}`} style={{ backgroundImage: oiBar }}>{o ? n0(o.oi) : ''}</td>,
      <td key="iv" className={`num ${itm}`}>{o ? pctIV(o.iv) : ''}</td>,
      <td key="bid" className={`num ${itm}`}>{o ? p2(o.bid) : ''}</td>,
      <td key="ask" className={`num ${itm}`}>{o ? p2(o.ask) : ''}</td>,
      <td key="last" className={`num strong ${itm}`}>{o ? p2(o.last) : ''}</td>,
    ]
    return kind === 'call' && !narrow ? cells : cells.reverse()
  }

  return (
    <div className="omon">
      <div className="exp-bar">
        {data.expirations.map((e) => (
          <button key={e.date} className={e.date === data.expiry ? 'on' : ''} onClick={() => onExpiry(e.date)}>
            {day(e.date, '2-digit')} <span className="dim">{t('common.days', { n: e.days })}</span>
          </button>
        ))}
      </div>
      <div className="omon-stats">
        <Stat label={t('options.price')} value={price(spot)} />
        <Stat label={t('options.atm_iv')} value={percent(s.atmIV == null ? null : s.atmIV * 100, 1)} />
        <Stat
          label={t('options.expected_move', { n: s.days })}
          value={s.expectedMove == null ? '—' : `± ${price(s.expectedMove)}`}
          sub={s.expectedMovePct == null ? '' : t('options.straddle', { value: `± ${percent(s.expectedMovePct, 1)}` })}
        />
        <Stat
          label={t('options.volume_cp')}
          value={`${compact(s.callVolume)} / ${compact(s.putVolume)}`}
          sub={s.pcVolume == null ? '' : t('options.ratio', { value: num(s.pcVolume) })}
        />
        <Stat
          label={t('options.oi_cp')}
          value={`${compact(s.callOI)} / ${compact(s.putOI)}`}
          sub={s.pcOI == null ? '' : t('options.ratio', { value: num(s.pcOI) })}
        />
        <Stat label={t('options.max_pain')} value={price(s.maxPain)} sub={t('options.max_pain_help')} />
      </div>
      {narrow && (
        <div className="periods sides">
          {(['call', 'put'] as const).map((k) => (
            <button key={k} className={k === shown ? 'on' : ''} aria-pressed={k === shown} onClick={() => setShown(k)}>
              {t(`options.${k}s`)}
            </button>
          ))}
        </div>
      )}
      <div className="omon-table">
        <table className="qtable chain">
          <thead>
            {!narrow && <tr className="chain-sides">
              <th colSpan={6} className="calls-h">{t('options.calls')}</th>
              <th />
              <th colSpan={6} className="puts-h">{t('options.puts')}</th>
            </tr>}
            <tr>
              {!narrow && columns.map((c) => <th key={c}>{t(c)}</th>)}
              <th className="strike">{t('options.strike')}</th>
              {[...columns].reverse().map((c) => <th key={c}>{t(c)}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const isAtm = r.strike === data.rows[atmIdx].strike
              const next = rows[i + 1]
              // Ligne de séparation au niveau du cours.
              const spotLine = next && r.strike <= spot && next.strike > spot
              return (
                <tr key={r.strike} ref={isAtm ? atmRef : undefined} className={`${isAtm ? 'atm' : ''} ${spotLine ? 'spot-line' : ''}`}>
                  {!narrow && side(r.call, 'call')}
                  <td className="strike">{price(r.strike)}</td>
                  {narrow ? side(r[shown], shown) : side(r.put, 'put')}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="dim note">
        {t('options.note')}
      </p>
    </div>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub && <span className="stat-sub dim">{sub}</span>}
    </div>
  )
}
