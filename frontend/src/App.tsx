import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { parse, type Panel, type PeriodKey } from './commands'
import { CommandBar } from './components/CommandBar'
import { Chart } from './components/Chart'
import { Description } from './components/Description'
import { Help } from './components/Help'
import { Markets } from './components/Markets'
import { News } from './components/News'
import { Watchlist } from './components/Watchlist'
import { useClock, usePolling } from './hooks'

const DEFAULT_WATCHLIST = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'TSLA', 'MC.PA', 'TTE.PA', 'AIR.PA', 'ASML.AS', 'SAP.DE']
const WL_KEY = 'openterm.watchlist'

const CLOCKS: [string, string][] = [
  ['NY', 'America/New_York'],
  ['LDN', 'Europe/London'],
  ['PAR', 'Europe/Paris'],
  ['TKY', 'Asia/Tokyo'],
]

function loadWatchlist(): string[] {
  try {
    const raw = localStorage.getItem(WL_KEY)
    if (raw) return JSON.parse(raw)
  } catch {
    /* stockage indisponible : liste par défaut */
  }
  return DEFAULT_WATCHLIST
}

export default function App() {
  const [symbol, setSymbol] = useState('AAPL')
  const [newsSymbol, setNewsSymbol] = useState<string | null>('AAPL')
  const [period, setPeriod] = useState<PeriodKey>('1Y')
  const [panel, setPanel] = useState<Panel>('GP')
  const [watchlist, setWatchlist] = useState<string[]>(loadWatchlist)
  const [help, setHelp] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [source, setSource] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const now = useClock()

  useEffect(() => localStorage.setItem(WL_KEY, JSON.stringify(watchlist)), [watchlist])

  const { data: quote } = usePolling(() => api.quotes([symbol]), 15_000, [symbol])

  const select = useCallback((s: string) => {
    setSymbol(s)
    setNewsSymbol(s)
  }, [])

  const flash = (text: string, error = false) => {
    setMessage({ text, error })
    setTimeout(() => setMessage(null), 4000)
  }

  const run = (raw: string) => {
    const cmd = parse(raw)
    switch (cmd.kind) {
      case 'help':
        setHelp(true)
        break
      case 'top':
        setNewsSymbol(null)
        setPanel('N')
        break
      case 'add':
        setWatchlist((w) => [...w, ...cmd.symbols.filter((s) => !w.includes(s))])
        flash(`Ajouté : ${cmd.symbols.join(', ')}`)
        break
      case 'del':
        setWatchlist((w) => w.filter((s) => !cmd.symbols.includes(s)))
        flash(`Retiré : ${cmd.symbols.join(', ')}`)
        break
      case 'load':
        if (cmd.symbol) select(cmd.symbol)
        if (cmd.period) setPeriod(cmd.period)
        setPanel(cmd.panel ?? 'GP')
        break
      case 'error':
        if (cmd.message) flash(cmd.message, true)
    }
  }

  // Touches de fonction, et toute frappe renvoie le focus vers la ligne de commande.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const fkeys: Record<string, () => void> = {
        F1: () => setHelp((h) => !h),
        F2: () => setPanel('GP'),
        F3: () => setPanel('DES'),
        F4: () => setPanel('N'),
        F5: () => setPanel('MKT'),
      }
      if (fkeys[e.key]) {
        e.preventDefault()
        fkeys[e.key]()
        return
      }
      if (e.key === 'Escape') setHelp(false)
      if (document.activeElement !== input.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        input.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const q = quote?.data[0]
  const src = source || quote?.source || ''

  return (
    <div className="app">
      <div className="topbar">
        <span className="brand">OPENTERM</span>
        <CommandBar ref={input} message={message} onSubmit={run} />
        <span className="clocks">
          {CLOCKS.map(([label, tz]) => (
            <span key={label}>
              {label}{' '}
              <b>{now.toLocaleTimeString('fr-FR', { timeZone: tz, hour: '2-digit', minute: '2-digit' })}</b>
            </span>
          ))}
        </span>
        <span className={`src ${src === 'SIMULÉ' ? 'mock' : 'live'}`} title="Source des données">
          {src || '…'}
        </span>
      </div>

      <main className="grid">
        <Markets
          active={panel === 'MKT'}
          selected={symbol}
          onSelect={select}
          onFocus={() => setPanel('MKT')}
          onSource={setSource}
        />
        <Chart
          symbol={symbol}
          period={period}
          quote={q}
          active={panel === 'GP'}
          onPeriod={setPeriod}
          onFocus={() => setPanel('GP')}
        />
        <Watchlist
          symbols={watchlist}
          active={panel === 'W'}
          selected={symbol}
          onSelect={select}
          onRemove={(s) => setWatchlist((w) => w.filter((x) => x !== s))}
          onFocus={() => setPanel('W')}
        />
        <Description symbol={symbol} active={panel === 'DES'} onFocus={() => setPanel('DES')} />
        <News symbol={newsSymbol} active={panel === 'N'} onFocus={() => setPanel('N')} />
      </main>

      <footer className="fkeys">
        {[
          ['F1', 'AIDE', () => setHelp(true)],
          ['F2', 'GRAPHIQUE', () => setPanel('GP')],
          ['F3', 'DESCRIPTION', () => setPanel('DES')],
          ['F4', 'ACTUALITÉS', () => setPanel('N')],
          ['F5', 'MARCHÉS', () => setPanel('MKT')],
        ].map(([k, label, fn]) => (
          <button key={k as string} onClick={fn as () => void}>
            <span className="fk">{k as string}</span> {label as string}
          </button>
        ))}
        <span className="disclaimer">Données différées · à titre indicatif · pas un conseil en investissement</span>
      </footer>

      {help && <Help onClose={() => setHelp(false)} />}
    </div>
  )
}
