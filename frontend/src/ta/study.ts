/** Relie les indicateurs choisis à leur calcul. */
import { atr, bollinger, ema, macd, rsi, sma, stochastic, vwap, type Bar, type Values } from './indicators'
import type { Study, StudyKind } from './settings'

/** Courbes de chaque indicateur, dans l'ordre des valeurs de compute(). */
export const PLOTS: Record<StudyKind, readonly ('line' | 'second' | 'dashed' | 'histogram')[]> = {
  sma: ['line'],
  ema: ['line'],
  bollinger: ['line', 'dashed', 'line'],
  vwap: ['line'],
  rsi: ['line'],
  macd: ['histogram', 'line', 'second'],
  stochastic: ['line', 'second'],
  atr: ['line'],
}

export function compute({ kind, params: [a, b, c] }: Study, bars: Bar[], sessionStarts: boolean[]): Values[] {
  const close = bars.map((bar) => bar.close)
  switch (kind) {
    case 'sma':
      return [sma(close, a)]
    case 'ema':
      return [ema(close, a)]
    case 'bollinger': {
      const { upper, middle, lower } = bollinger(close, a, b)
      return [upper, middle, lower]
    }
    case 'vwap':
      return [vwap(bars, sessionStarts)]
    case 'rsi':
      return [rsi(close, a)]
    case 'macd': {
      const { histogram, line, signal } = macd(close, a, b, c)
      return [histogram, line, signal]
    }
    case 'stochastic': {
      const { k, d } = stochastic(bars, a, b, c)
      return [k, d]
    }
    case 'atr':
      return [atr(bars, a)]
  }
}

/** Le VWAP demande des volumes et des bougies de moins d'un jour. */
export const available = (kind: StudyKind, hasVolume: boolean, intraday: boolean) =>
  kind !== 'vwap' || (hasVolume && intraday)
