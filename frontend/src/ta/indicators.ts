/**
 * Calcul des indicateurs techniques : fonctions pures, sans affichage.
 *
 * Chaque fonction renvoie autant de valeurs qu'elle reçoit de bougies, avec null là où l'indicateur
 * n'est pas encore défini. Une valeur manquante en entrée ne contamine pas la suite de la série.
 */

export type Values = (number | null)[]

export interface Bar {
  open: number
  high: number
  low: number
  close: number
  volume: number
}

const known = (v: number | null | undefined): v is number => v != null && Number.isFinite(v)

/** Applique `fn` à chaque fenêtre complète de `n` valeurs. */
function windowed(src: Values, n: number, fn: (win: number[]) => number): Values {
  return src.map((_, i) => {
    if (i < n - 1) return null
    const win = src.slice(i - n + 1, i + 1)
    return win.every(known) ? fn(win as number[]) : null
  })
}

const mean = (win: number[]) => win.reduce((a, b) => a + b, 0) / win.length

/** Moyenne mobile simple. */
export const sma = (src: Values, n: number): Values => windowed(src, n, mean)

/** Moyenne exponentielle de coefficient `k`, amorcée par la moyenne des `n` premières valeurs connues. */
function smooth(src: Values, n: number, k: number): Values {
  let seed: number[] = []
  let last: number | null = null
  return src.map((v) => {
    if (!known(v)) return null
    if (last === null) {
      seed.push(v)
      if (seed.length < n) return null
      last = mean(seed)
      seed = []
    } else last += (v - last) * k
    return last
  })
}

/** Moyenne mobile exponentielle. */
export const ema = (src: Values, n: number): Values => smooth(src, n, 2 / (n + 1))

/** Lissage de Wilder, utilisé par le RSI et l'ATR. */
const wilder = (src: Values, n: number): Values => smooth(src, n, 1 / n)

/** Bandes de Bollinger : moyenne simple ± `width` écarts-types (de la population, comme Bollinger). */
export function bollinger(src: Values, n: number, width: number) {
  const middle = sma(src, n)
  const dev = windowed(src, n, (win) => {
    const m = mean(win)
    return Math.sqrt(mean(win.map((v) => (v - m) ** 2)))
  })
  const band = (sign: number): Values => middle.map((m, i) => (m === null ? null : m + sign * width * dev[i]!))
  return { middle, upper: band(1), lower: band(-1) }
}

/** RSI de Wilder, de 0 à 100. Un cours constant n'est ni suracheté ni survendu : 50. */
export function rsi(src: Values, n: number): Values {
  let prev: number | null = null
  const moves = src.map((v) => {
    if (!known(v)) return null
    const move = prev === null ? null : v - prev
    prev = v
    return move
  })
  const up = wilder(moves.map((m) => (m === null ? null : Math.max(m, 0))), n)
  const down = wilder(moves.map((m) => (m === null ? null : Math.max(-m, 0))), n)
  return up.map((u, i) => {
    const d = down[i]
    if (u === null || d === null) return null
    return u + d === 0 ? 50 : (100 * u) / (u + d)
  })
}

/** MACD : écart entre deux moyennes exponentielles, sa moyenne (signal) et leur différence. */
export function macd(src: Values, fast: number, slow: number, signalLength: number) {
  const a = ema(src, fast)
  const b = ema(src, slow)
  const line: Values = a.map((v, i) => (v === null || b[i] === null ? null : v - b[i]!))
  const signal = ema(line, signalLength)
  const histogram: Values = line.map((v, i) => (v === null || signal[i] === null ? null : v - signal[i]!))
  return { line, signal, histogram }
}

/** Stochastique lissé, de 0 à 100. Sans aucun écart entre plus haut et plus bas : 50. */
export function stochastic(bars: Bar[], n: number, smoothK: number, smoothD: number) {
  const raw: Values = bars.map((bar, i) => {
    if (i < n - 1) return null
    const win = bars.slice(i - n + 1, i + 1)
    const high = Math.max(...win.map((b) => b.high))
    const low = Math.min(...win.map((b) => b.low))
    if (![high, low, bar.close].every(known)) return null
    return high === low ? 50 : (100 * (bar.close - low)) / (high - low)
  })
  const k = sma(raw, smoothK)
  return { k, d: sma(k, smoothD) }
}

/** Amplitude moyenne (ATR) de Wilder. */
export function atr(bars: Bar[], n: number): Values {
  let prev: number | null = null
  const range = bars.map((b) => {
    if (![b.high, b.low, b.close].every(known)) return null
    const r = prev === null ? b.high - b.low : Math.max(b.high, prev) - Math.min(b.low, prev)
    prev = b.close
    return r
  })
  return wilder(range, n)
}

/** Cours moyen pondéré par les volumes, remis à zéro à chaque bougie de `starts` (début de séance). */
export function vwap(bars: Bar[], starts: boolean[]): Values {
  let value = 0
  let volume = 0
  return bars.map((b, i) => {
    if (starts[i]) value = volume = 0
    const typical = (b.high + b.low + b.close) / 3
    if (known(typical) && known(b.volume)) {
      value += typical * b.volume
      volume += b.volume
    }
    return volume > 0 ? value / volume : null
  })
}

/** Bougies Heikin-Ashi : des bougies moyennées, qui font ressortir les tendances. */
export function heikinAshi<T extends Bar>(bars: T[]): T[] {
  let open = NaN
  let close = NaN
  return bars.map((b) => {
    open = Number.isNaN(open) ? (b.open + b.close) / 2 : (open + close) / 2
    close = (b.open + b.high + b.low + b.close) / 4
    return { ...b, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close) }
  })
}
