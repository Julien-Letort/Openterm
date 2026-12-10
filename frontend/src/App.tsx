import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { parse, type Panel, type PeriodKey, type Region, type ScreenName, type View } from './commands'
import { CommandBar } from './components/CommandBar'
import { Chart } from './components/Chart'
import { Description } from './components/Description'
import { Help } from './components/Help'
import { Markets } from './components/Markets'
import { News } from './components/News'
import { Watchlist } from './components/Watchlist'
import { AssetScreen } from './components/screens/AssetScreen'
import { Compare } from './components/screens/Compare'
import { YieldCurve } from './components/screens/YieldCurve'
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
  const [view, setViewState] = useState<View>({ kind: 'security' })
  const [watchlist, setWatchlist] = useState<string[]>(loadWatchlist)
  const [help, setHelp] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [source, setSource] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const now = useClock()

  useEffect(() => localStorage.setItem(WL_KEY, JSON.stringify(watchlist)), [watchlist])

  const { data: quote } = usePolling(() => api.quotes([symbol]), 15_000, [symbol])

  const setView = useCallback((v: View) => {
    setViewState(v)
    setPanel(v.kind === 'security' ? 'GP' : 'V')
  }, [])
  const openScreen = useCallback(
    (name: ScreenName | 'YCRV') => setView(name === 'YCRV' ? { kind: 'curve', region: 'US' } : { kind: 'screen', name }),
    [setView],
  )

  const select = useCallback((s: string) => {
    setViewState({ kind: 'security' })
    setPanel('GP')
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
        else setViewState({ kind: 'security' })
        if (cmd.period) setPeriod(cmd.period)
        setPanel(cmd.panel ?? 'GP')
        break
      case 'compare':
        if (cmd.period) setPeriod(cmd.period)
        setView({ kind: 'compare', symbols: cmd.symbols })
        break
      case 'view':
        setView(cmd.view)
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
        F2: () => {
          setViewState({ kind: 'security' })
          setPanel('GP')
        },
        F3: () => {
          setViewState({ kind: 'security' })
          setPanel('DES')
        },
        F4: () => setPanel('N'),
        F5: () => setPanel('MKT'),
        F6: () => openScreen('EQ'),
        F7: () => openScreen('FX'),
        F8: () => openScreen('YCRV'),
        F9: () => openScreen('CMDTY'),
        F10: () => openScreen('CRYPTO'),
      }
      if (fkeys[e.key]) {
        e.preventDefault()
        fkeys[e.key]()
        return
      }
      if (e.key === 'Escape') {
        setHelp(false)
        // Échap avec une ligne de commande vide : retour à la vue du titre.
        if (!input.current?.value) {
          setViewState({ kind: 'security' })
          setPanel('GP')
        }
      }
      if (document.activeElement !== input.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        input.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openScreen])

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

      <main className={`grid ${view.kind === 'security' ? '' : 'wide'}`}>
        <Markets
          active={panel === 'MKT'}
          selected={symbol}
          onSelect={select}
          onScreen={openScreen}
          onFocus={() => setPanel('MKT')}
          onSource={setSource}
        />
        {view.kind === 'security' && (
          <>
            <Chart
              symbol={symbol}
              period={period}
              quote={q}
              active={panel === 'GP'}
              onPeriod={setPeriod}
              onFocus={() => setPanel('GP')}
            />
            <Description symbol={symbol} active={panel === 'DES'} onFocus={() => setPanel('DES')} />
          </>
        )}
        {view.kind === 'compare' && (
          <Compare
            symbols={view.symbols}
            period={period}
            active={panel === 'V'}
            onPeriod={setPeriod}
            onRemove={(sym) => setView({ kind: 'compare', symbols: view.symbols.filter((x) => x !== sym) })}
            onSelect={select}
            onFocus={() => setPanel('V')}
          />
        )}
        {view.kind === 'screen' && (
          <AssetScreen name={view.name} active={panel === 'V'} onSelect={select} onFocus={() => setPanel('V')} />
        )}
        {view.kind === 'curve' && (
          <YieldCurve
            region={view.region}
            active={panel === 'V'}
            onRegion={(region: Region) => setView({ kind: 'curve', region })}
            onFocus={() => setPanel('V')}
          />
        )}
        <Watchlist
          symbols={watchlist}
          active={panel === 'W'}
          selected={symbol}
          onSelect={select}
          onRemove={(s) => setWatchlist((w) => w.filter((x) => x !== s))}
          onFocus={() => setPanel('W')}
        />
        <News symbol={newsSymbol} active={panel === 'N'} onFocus={() => setPanel('N')} />
      </main>

      <footer className="fkeys">
        {(
          [
            ['F1', 'AIDE', () => setHelp(true), false],
            ['F2', 'TITRE', () => setView({ kind: 'security' }), view.kind === 'security'],
            ['F4', 'ACTUALITÉS', () => setPanel('N'), false],
            ['F6', 'ACTIONS', () => openScreen('EQ'), view.kind === 'screen' && view.name === 'EQ'],
            ['F7', 'DEVISES', () => openScreen('FX'), view.kind === 'screen' && view.name === 'FX'],
            ['F8', 'TAUX', () => openScreen('YCRV'), view.kind === 'curve'],
            ['F9', 'MATIÈRES', () => openScreen('CMDTY'), view.kind === 'screen' && view.name === 'CMDTY'],
            ['F10', 'CRYPTO', () => openScreen('CRYPTO'), view.kind === 'screen' && view.name === 'CRYPTO'],
          ] as [string, string, () => void, boolean][]
        ).map(([k, label, fn, on]) => (
          <button key={k} onClick={fn} className={on ? 'on' : ''}>
            <span className="fk">{k}</span> {label}
          </button>
        ))}
        <span className="disclaimer">Données différées · à titre indicatif · pas un conseil en investissement</span>
      </footer>

      {help && <Help onClose={() => setHelp(false)} />}
    </div>
  )
}
