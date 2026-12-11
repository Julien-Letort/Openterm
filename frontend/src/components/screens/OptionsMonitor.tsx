import { useEffect, useRef, useState } from 'react'
import { optionsApi, type OptionChain, type OptionSide } from '../../api'
import { compact, price } from '../../format'
import { usePolling } from '../../hooks'
import { SERIES } from '../../palette'
import { MockTag, Panel, Status } from '../Panel'

interface Props {
  symbol: string
  active: boolean
  onFocus: () => void
  onIVol: () => void
}

const WINDOWS = [
  { key: 8, label: '±8' },
  { key: 15, label: '±15' },
  { key: 0, label: 'TOUT' },
]

const fmtDate = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })
const pctIV = (v: number | null | undefined) => (v == null ? '—' : `${(v * 100).toFixed(1)}`)
// Prix d'options : toujours 2 décimales (le format général en met 4 sous 10).
const p2 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(2))
const n0 = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toLocaleString('fr-FR'))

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
          OPTIONS · <span className="ticker">{symbol}</span> <span className="dim">{data?.name !== symbol ? data?.name : ''}</span>
        </>
      }
      right={
        <>
          <MockTag source={data?.source} />
          <button className="link-btn" onClick={onIVol} title="Volatilité du titre (IVOL)">
            VOLATILITÉ ›
          </button>
          <span className="periods">
            {WINDOWS.map((w) => (
              <button key={w.key} className={w.key === win ? 'on' : ''} onClick={() => setWin(w.key)}
                title={w.key ? `${w.key} prix d'exercice de part et d'autre du cours` : 'Tous les prix d’exercice'}>
                {w.label}
              </button>
            ))}
          </span>
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
    >
      <Status error={error} loading={loading && !data} />
      {data?.noOptions && (
        <div className="status">
          Pas d'options cotées sur Yahoo pour {symbol}. Les chaînes d'options ne sont disponibles que pour les titres et
          indices américains, par exemple AAPL, SPY, QQQ ou ^SPX.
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
  const spot = data.spot ?? 0
  const atmIdx = data.rows.reduce((best, r, i) => (Math.abs(r.strike - spot) < Math.abs(data.rows[best].strike - spot) ? i : best), 0)
  const rows = win ? data.rows.slice(Math.max(0, atmIdx - win), atmIdx + win + 1) : data.rows
  const maxOI = Math.max(1, ...rows.flatMap((r) => [r.call?.oi ?? 0, r.put?.oi ?? 0]))

  const side = (o: OptionSide | null, kind: 'call' | 'put') => {
    const color = kind === 'call' ? SERIES[0] : SERIES[1]
    const itm = o?.itm ? 'itm' : ''
    const oiBar = o ? `linear-gradient(to ${kind === 'call' ? 'left' : 'right'}, ${color}55 ${(o.oi / maxOI) * 100}%, transparent 0)` : undefined
    const cells = [
      <td key="vol" className={`num ${itm} ${unusual(o) ? 'unusual' : ''}`}
        title={unusual(o) ? 'Volume supérieur à l’intérêt ouvert : positions probablement ouvertes aujourd’hui' : undefined}>
        {o ? n0(o.volume) : ''}
        {unusual(o) ? ' ●' : ''}
      </td>,
      <td key="oi" className={`num oi ${itm}`} style={{ backgroundImage: oiBar }}>{o ? n0(o.oi) : ''}</td>,
      <td key="iv" className={`num ${itm}`}>{o ? pctIV(o.iv) : ''}</td>,
      <td key="bid" className={`num ${itm}`}>{o ? p2(o.bid) : ''}</td>,
      <td key="ask" className={`num ${itm}`}>{o ? p2(o.ask) : ''}</td>,
      <td key="last" className={`num strong ${itm}`}>{o ? p2(o.last) : ''}</td>,
    ]
    return kind === 'call' ? cells : cells.reverse()
  }

  return (
    <div className="omon">
      <div className="exp-bar">
        {data.expirations.map((e) => (
          <button key={e.date} className={e.date === data.expiry ? 'on' : ''} onClick={() => onExpiry(e.date)}>
            {fmtDate(e.date)} <span className="dim">{e.days} j</span>
          </button>
        ))}
      </div>
      <div className="omon-stats">
        <Stat label="Cours" value={price(spot)} />
        <Stat label="VI à la monnaie" value={s.atmIV == null ? '—' : `${(s.atmIV * 100).toFixed(1)} %`} />
        <Stat
          label={`Mouvement attendu (${s.days} j)`}
          value={s.expectedMove == null ? '—' : `± ${price(s.expectedMove)}`}
          sub={s.expectedMovePct == null ? '' : `± ${s.expectedMovePct.toFixed(1)} % · prix du straddle`}
        />
        <Stat
          label="Volume calls / puts"
          value={`${compact(s.callVolume)} / ${compact(s.putVolume)}`}
          sub={s.pcVolume == null ? '' : `ratio put/call ${s.pcVolume.toFixed(2)}`}
        />
        <Stat
          label="Intérêt ouvert calls / puts"
          value={`${compact(s.callOI)} / ${compact(s.putOI)}`}
          sub={s.pcOI == null ? '' : `ratio put/call ${s.pcOI.toFixed(2)}`}
        />
        <Stat label="Max pain" value={price(s.maxPain)} sub="prix où les acheteurs d'options perdent le plus" />
      </div>
      <div className="omon-table">
        <table className="qtable chain">
          <thead>
            <tr className="chain-sides">
              <th colSpan={6} className="calls-h">CALLS · droit d'acheter</th>
              <th />
              <th colSpan={6} className="puts-h">PUTS · droit de vendre</th>
            </tr>
            <tr>
              <th>VOLUME</th><th>INT. OUVERT</th><th>VI %</th><th>ACHAT</th><th>VENTE</th><th>DERNIER</th>
              <th className="strike">PRIX D'EXERCICE</th>
              <th>DERNIER</th><th>VENTE</th><th>ACHAT</th><th>VI %</th><th>INT. OUVERT</th><th>VOLUME</th>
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
                  {side(r.call, 'call')}
                  <td className="strike">{price(r.strike)}</td>
                  {side(r.put, 'put')}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="dim note">
        Fond bleuté : option dans la monnaie · ● volume supérieur à l'intérêt ouvert · barres : intérêt ouvert relatif ·
        VI : volatilité implicite · données Yahoo différées.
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
