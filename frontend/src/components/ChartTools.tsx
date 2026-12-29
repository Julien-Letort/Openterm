import { useEffect, useRef, useState } from 'react'
import { INTERVALS, type Interval, type PeriodKey } from '../commands'
import { num } from '../format'
import { t } from '../i18n'
import {
  CHART_TYPES, MAX_STUDIES, SCALES, STUDY_KINDS, addStudy, clampParam, paramsOf,
  type ChartSettings, type ChartType, type Study,
} from '../ta/settings'
import { TOOLS, type Tool } from '../ta/drawings'

/** Nom court d'un indicateur et ses réglages : « MM 20 ». */
export const studyName = (s: Study) =>
  [t(`study.${s.kind}.short`), s.params.map((p) => num(p, Number.isInteger(p) ? 0 : 1)).join('/')].filter(Boolean).join(' ')

const ICONS: Record<Tool, string> = {
  trend: 'M2 12 12 2',
  hline: 'M1 7H13',
  channel: 'M1 9 9 1M5 13 13 5',
  rect: 'M2 3H12V11H2Z',
  fib: 'M1 2H13M1 6H13M1 9H13M1 12H13',
  text: 'M3 3H11M7 3V12',
  measure: 'M7 1V13M4 4 7 1 10 4M4 10 7 13 10 10',
}

/** Champ numérique : la valeur s'applique quand elle est valide, et se corrige en quittant le champ. */
function ParamInput({ study, index, onChange }: { study: Study; index: number; onChange: (v: number) => void }) {
  const p = paramsOf(study.kind)[index]
  const [text, setText] = useState<string | null>(null)
  const name = t(`study.param.${p.key}`)
  return (
    <input
      type="number"
      title={name}
      aria-label={name}
      min={p.min}
      max={p.max}
      step={p.step ?? 1}
      value={text ?? study.params[index]}
      onChange={(e) => {
        setText(e.target.value)
        const v = e.target.valueAsNumber
        if (Number.isFinite(v) && clampParam(study.kind, index, v) === v) onChange(v)
      }}
      onBlur={() => {
        if (text) onChange(clampParam(study.kind, index, Number(text)))
        setText(null)
      }}
    />
  )
}

interface Props {
  period: PeriodKey
  interval: Interval
  onInterval: (i: Interval) => void
  settings: ChartSettings
  onSettings: (s: ChartSettings) => void
  menu: boolean
  onMenu: (open: boolean) => void
  /** Le VWAP peut-il être calculé avec les bougies affichées ? */
  vwap: boolean
  tool: Tool | null
  onTool: (tool: Tool | null) => void
  symbol: string
  drawings: number
  onClear: () => void
}

/** Barre au-dessus du graphique : durée des bougies, type, échelle, indicateurs et outils de dessin. */
export function ChartTools({ period, interval, onInterval, settings, onSettings, menu, onMenu, vwap, tool, onTool, symbol, drawings, onClear }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const { studies } = settings
  const setStudies = (list: Study[]) => onSettings({ ...settings, studies: list })
  const change = (id: number, part: Partial<Study>) => setStudies(studies.map((s) => (s.id === id ? { ...s, ...part } : s)))

  useEffect(() => {
    if (!menu) return
    // En phase de capture : un outil de dessin arrête la propagation du clic.
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onMenu(false)
    window.addEventListener('mousedown', close, true)
    return () => window.removeEventListener('mousedown', close, true)
  }, [menu, onMenu])

  return (
    <div className="chart-tools">
      <span className="group" title={t('chart.interval')}>
        {INTERVALS[period].map((i) => (
          <button key={i} className={i === interval ? 'on' : ''} aria-pressed={i === interval} onClick={() => onInterval(i)}>
            {t(`chart.interval.${i}`)}
          </button>
        ))}
      </span>
      <select
        value={settings.type}
        title={t('chart.type')}
        aria-label={t('chart.type')}
        onChange={(e) => {
          onSettings({ ...settings, type: e.target.value as ChartType })
          e.target.blur() // rend le clavier à la ligne de commande
        }}
      >
        {CHART_TYPES.map((type) => (
          <option key={type} value={type}>{t(`chart.type.${type}`)}</option>
        ))}
      </select>
      <span className="group" title={t('chart.scale')}>
        {SCALES.map((s) => (
          <button key={s} className={s === settings.scale ? 'on' : ''} aria-pressed={s === settings.scale}
            title={t(`chart.scale.${s}.title`)} onClick={() => onSettings({ ...settings, scale: s })}>
            {t(`chart.scale.${s}`)}
          </button>
        ))}
      </span>
      <div className="studies" ref={ref}>
        <button onClick={() => onMenu(!menu)} title={t('study.button_title')} aria-expanded={menu}>
          {t('study.button')} ▾
        </button>
        {menu && (
          <div
            className="study-menu"
            onKeyDown={(e) => {
              if (e.key === 'Escape') onMenu(false)
              e.stopPropagation() // la frappe reste dans le menu
            }}
          >
            <div className="lyt-section">{t('study.active')}</div>
            {studies.length === 0 && <div className="lyt-empty dim">{t('study.none')}</div>}
            {studies.map((s) => {
              const name = studyName(s)
              return (
                <div key={s.id} className={`study-row ${s.hidden ? 'off' : ''}`}>
                  <input type="checkbox" checked={!s.hidden} aria-label={t('study.show', { name })} title={t('study.show', { name })}
                    onChange={() => change(s.id, { hidden: !s.hidden })} />
                  <input type="color" value={s.color} aria-label={t('study.color', { name })} title={t('study.color', { name })}
                    onChange={(e) => change(s.id, { color: e.target.value })} />
                  <b title={t(`study.${s.kind}`)}>{t(`study.${s.kind}.short`)}</b>
                  {s.params.map((_, i) => (
                    <ParamInput key={i} study={s} index={i}
                      onChange={(v) => change(s.id, { params: s.params.map((p, j) => (j === i ? v : p)) })} />
                  ))}
                  <button aria-label={t('study.remove', { name })} title={t('study.remove', { name })}
                    onClick={() => setStudies(studies.filter((x) => x.id !== s.id))}>
                    ×
                  </button>
                </div>
              )
            })}
            <div className="lyt-section">{t('study.add')}</div>
            {STUDY_KINDS.map((kind) => (
              <button key={kind} className="lyt-item" disabled={studies.length >= MAX_STUDIES || (kind === 'vwap' && !vwap)}
                onClick={() => setStudies(addNext(studies, kind))}>
                <b>{t(`study.${kind}.short`)}</b> <span className="dim">{t(`study.${kind}`)}</span>
              </button>
            ))}
            {!vwap && <p className="dim lyt-help">{t('study.vwap_unavailable')}</p>}
            {studies.length >= MAX_STUDIES && <p className="dim lyt-help">{t('study.full', { max: MAX_STUDIES })}</p>}
            <p className="dim lyt-help">{t('study.help')}</p>
          </div>
        )}
      </div>
      <span className="group">
        {TOOLS.map((k) => (
          <button key={k} className={k === tool ? 'on' : ''} title={t(`draw.${k}`)} aria-label={t(`draw.${k}`)} aria-pressed={k === tool}
            onClick={() => onTool(k === tool ? null : k)}>
            <svg viewBox="0 0 14 14" aria-hidden="true"><path d={ICONS[k]} /></svg>
          </button>
        ))}
        {drawings > 0 && (
          <button title={t('draw.clear', { symbol })} aria-label={t('draw.clear', { symbol })}
            onClick={() => window.confirm(t('draw.clear_confirm', { n: drawings, symbol })) && onClear()}>
            × {drawings}
          </button>
        )}
      </span>
    </div>
  )
}

/** Ajoute un indicateur ; pour une moyenne déjà présente, la longueur courante suivante (20, 50, 200…). */
function addNext(studies: Study[], kind: Study['kind']): Study[] {
  if (kind !== 'sma' && kind !== 'ema') return addStudy(studies, kind)
  const used = studies.filter((s) => s.kind === kind).map((s) => s.params[0])
  return addStudy(studies, kind, [[20, 50, 200, 100, 10].find((n) => !used.includes(n)) ?? 20])
}
