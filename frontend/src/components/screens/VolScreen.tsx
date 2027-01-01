import { optionsApi } from '../../api'
import { ivolText } from '../../ai'
import { day, num, percent } from '../../format'
import { usePolling } from '../../hooks'
import { subtitle, t } from '../../i18n'
import { SERIES } from '../../palette'
import { MockTag, Panel, Status } from '../Panel'
import { TimeChart } from './TimeChart'
import { XYChart } from './XYChart'

interface Props {
  symbol: string
  active: boolean
  onFocus: () => void
  onOptions: () => void
}

const pc = (v: number | null | undefined) => percent(v, 1)
const TERM_TICKS = [7, 30, 91, 182, 365, 730]
const termLabel = (d: number) =>
  d < 60 ? t('common.days', { n: Math.round(d) })
    : d < 365 ? t('common.months', { n: Math.round(d / 30.4) })
      : t('common.years', { n: num(d / 365, d % 365 ? 1 : 0) })

export function VolScreen({ symbol, active, onFocus, onOptions }: Props) {
  const { data, error, loading } = usePolling(() => optionsApi.ivol(symbol), 600_000, [symbol])
  const hvRows: [string, keyof NonNullable<typeof data>['hv']][] = [
    ...([10, 20, 30, 60, 90] as const).map((n): [string, `hv${typeof n}`] => [t('common.days', { n }), `hv${n}`]),
    [t('ivol.one_year'), 'hv252'],
  ]
  const ratio = data?.ivHvRatio
  return (
    <Panel
      code="IVOL"
      title={
        <>
          {t('ivol.title')} · <span className="ticker">{symbol}</span> <span className="dim">{subtitle(symbol, data?.name)}</span>
        </>
      }
      right={
        <>
          <MockTag source={data?.source} />
          {data?.hasOptions && (
            <button className="link-btn" onClick={onOptions} title={t('ivol.to_options_title')}>
              {t('ivol.to_options')}
            </button>
          )}
        </>
      }
      active={active}
      onFocus={onFocus}
      className="area-view"
      copy={data ? () => ivolText(data) : undefined}
    >
      <Status error={error} loading={loading && !data} />
      {loading && !data && <p className="dim note">{t('ivol.loading')}</p>}
      {data && (
        <div className="ivol">
          <div className="omon-stats">
            {hvRows.map(([label, k]) => (
              <div key={k} className="stat">
                <span className="stat-label">{t('ivol.historical', { period: label })}</span>
                <span className="stat-value">{pc(data.hv[k])}</span>
              </div>
            ))}
            <div className="stat hl">
              <span className="stat-label">{t('ivol.implied')}</span>
              <span className="stat-value">{data.hasOptions ? pc(data.iv30) : '—'}</span>
              <span className="stat-sub dim">
                {ratio == null
                  ? data.hasOptions ? '' : t('ivol.not_listed')
                  : t('ivol.ratio', { ratio: num(ratio) })}
              </span>
            </div>
          </div>
          {ratio != null && (
            <p className="dim note">
              {ratio > 1.15
                ? t('ivol.more')
                : ratio < 0.85
                  ? t('ivol.less')
                  : t('ivol.same')}
            </p>
          )}
          <div className="ivol-grid">
            <section className="ivol-cell">
              <header>
                {t('ivol.history')} · <span className="dim">{t('ivol.history_help')}</span>
              </header>
              <div className="legend">
                <span><i style={{ background: SERIES[0] }} />{t('ivol.sessions', { n: 20 })}</span>
                <span><i style={{ background: SERIES[1] }} />{t('ivol.sessions', { n: 60 })}</span>
              </div>
              <TimeChart
                unit="%"
                series={[
                  { name: t('ivol.sessions', { n: 20 }), color: SERIES[0], points: data.hvSeries.hv20 },
                  { name: t('ivol.sessions', { n: 60 }), color: SERIES[1], points: data.hvSeries.hv60 },
                ]}
              />
            </section>
            <section className="ivol-cell">
              <header>
                {t('ivol.term')} · <span className="dim">{t('ivol.term_help')}</span>
              </header>
              {data.term.length ? (
                <XYChart
                  sqrtX
                  series={[{ name: t('options.atm_iv'), color: SERIES[0], points: data.term.map((p) => ({ x: p.days, y: p.iv })) }]}
                  xLabel={termLabel}
                  yLabel={(v) => num(v, 1)}
                  xTicks={TERM_TICKS.filter((d) => d <= Math.max(...data.term.map((p) => p.days)) * 1.1).map((d) => ({ x: d, label: termLabel(d) }))}
                />
              ) : (
                <NoOptions />
              )}
            </section>
            <section className="ivol-cell wide">
              <header>
                {t('ivol.smile')} ·{' '}
                <span className="dim">
                  {data.smile ? t('ivol.smile_help', { date: day(data.smile.expiry), n: data.smile.days }) : ''}
                </span>
              </header>
              {data.smile && data.smile.points.length ? (
                <>
                  <div className="legend">
                    <span><i style={{ background: SERIES[1] }} />{t('ivol.puts')}</span>
                    <span><i style={{ background: SERIES[0] }} />{t('ivol.calls')}</span>
                  </div>
                  <XYChart
                    series={[
                      { name: 'Puts', color: SERIES[1], points: data.smile.points.filter((p) => p.type === 'put').map((p) => ({ x: p.strike, y: p.iv })) },
                      { name: 'Calls', color: SERIES[0], points: data.smile.points.filter((p) => p.type === 'call').map((p) => ({ x: p.strike, y: p.iv })) },
                    ]}
                    xLabel={(v) => num(v, v < 100 ? 1 : 0)}
                    yLabel={(v) => num(v, 1)}
                    marker={data.spot ? { x: data.spot, label: t('ivol.marker', { price: num(data.spot) }) } : undefined}
                  />
                </>
              ) : (
                <NoOptions />
              )}
            </section>
          </div>
          <p className="dim note">
            {t('ivol.note')}
          </p>
        </div>
      )}
    </Panel>
  )
}

function NoOptions() {
  return (
    <div className="status">
      {t('ivol.none')}
    </div>
  )
}
