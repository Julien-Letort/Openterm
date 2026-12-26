import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { parse, type MacroRegion, type MoverKind, type Panel, type PeriodKey, type Region, type ScreenName, type View } from './commands'
import { CommandBar } from './components/CommandBar'
import { Chart } from './components/Chart'
import { Description } from './components/Description'
import { Help } from './components/Help'
import { LayoutMenu } from './components/LayoutMenu'
import { Workspace } from './components/Workspace'
import { Markets } from './components/Markets'
import { News } from './components/News'
import { Watchlist } from './components/Watchlist'
import { AssetScreen } from './components/screens/AssetScreen'
import { Compare } from './components/screens/Compare'
import { MacroScreen } from './components/screens/MacroScreen'
import { Movers } from './components/screens/Movers'
import { OptionsMonitor } from './components/screens/OptionsMonitor'
import { VolScreen } from './components/screens/VolScreen'
import { YieldCurve } from './components/screens/YieldCurve'
import { useClock, usePolling } from './hooks'
import {
  PRESETS,
  findLayout,
  hidePanel,
  loadLayout,
  saveLayout,
  showPanel,
  type Item,
  type LayoutState,
  type PanelId,
} from './layout'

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
  const [layout, setLayout] = useState<LayoutState>(loadLayout)
  const [layoutMenu, setLayoutMenu] = useState(false)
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

  useEffect(() => saveLayout(layout), [layout])

  const loadNamed = (name: string) => {
    const items = findLayout(layout, name)
    if (!items) return flash(`Disposition inconnue : ${name}. Tapez LYT pour la liste.`, true)
    setLayout((l) => ({ ...l, name, items }))
    setLayoutMenu(false)
  }
  const saveNamed = (name: string) => {
    if (name in PRESETS) return flash(`${name} est un modèle : choisissez un autre nom.`, true)
    setLayout((l) => ({ ...l, name, saved: { ...l.saved, [name]: l.items } }))
    flash(`Disposition enregistrée : ${name}`)
  }
  const deleteNamed = (name: string) => {
    if (!(name in layout.saved)) return flash(`Aucune disposition enregistrée sous le nom ${name}.`, true)
    setLayout((l) => {
      const saved = { ...l.saved }
      delete saved[name]
      return { ...l, saved, name: l.name === name ? 'STANDARD' : l.name }
    })
    flash(`Disposition supprimée : ${name}`)
  }
  const resetLayout = () => setLayout((l) => ({ ...l, items: findLayout(l, l.name) ?? PRESETS.STANDARD }))
  const toggleLock = () => setLayout((l) => ({ ...l, locked: !l.locked }))
  const togglePanel = (id: PanelId) =>
    setLayout((l) => ({
      ...l,
      items: l.items.some((it) => it.i === id) ? hidePanel(l.items, id) : showPanel(l.items, id),
    }))
  const onLayoutChange = useCallback((items: Item[]) => setLayout((l) => ({ ...l, items })), [])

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
      case 'symbolView': {
        // « AAPL OMON » charge aussi AAPL dans les autres panneaux (fiche, actualités).
        const sym = cmd.symbol ?? symbol
        if (cmd.symbol) {
          setSymbol(cmd.symbol)
          setNewsSymbol(cmd.symbol)
        }
        setView(cmd.view === 'options' ? { kind: 'options', symbol: sym } : { kind: 'ivol', symbol: sym })
        break
      }
      case 'layout':
        if (cmd.action === 'menu') setLayoutMenu(true)
        else if (cmd.action === 'load') loadNamed(cmd.name!)
        else if (cmd.action === 'save') saveNamed(cmd.name!)
        else if (cmd.action === 'del') deleteNamed(cmd.name!)
        else if (cmd.action === 'reset') resetLayout()
        else toggleLock()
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

  // Le panneau principal montre le graphique du titre, ou l'écran demandé.
  const focusMain = () => setPanel(view.kind === 'security' ? 'GP' : 'V')
  const mainActive = panel === 'GP' || panel === 'V'
  let mainPanel
  switch (view.kind) {
    case 'compare':
      mainPanel = (
        <Compare
          symbols={view.symbols}
          period={period}
          active={mainActive}
          onPeriod={setPeriod}
          onRemove={(sym) => setView({ kind: 'compare', symbols: view.symbols.filter((x) => x !== sym) })}
          onSelect={select}
          onFocus={focusMain}
        />
      )
      break
    case 'screen':
      mainPanel = <AssetScreen name={view.name} active={mainActive} onSelect={select} onFocus={focusMain} />
      break
    case 'curve':
      mainPanel = (
        <YieldCurve
          region={view.region}
          active={mainActive}
          onRegion={(region: Region) => setView({ kind: 'curve', region })}
          onFocus={focusMain}
        />
      )
      break
    case 'macro':
      mainPanel = (
        <MacroScreen
          region={view.region}
          active={mainActive}
          onRegion={(region: MacroRegion) => setView({ kind: 'macro', region })}
          onFocus={focusMain}
        />
      )
      break
    case 'options':
      mainPanel = (
        <OptionsMonitor symbol={view.symbol} active={mainActive} onFocus={focusMain}
          onIVol={() => setView({ kind: 'ivol', symbol: view.symbol })} />
      )
      break
    case 'ivol':
      mainPanel = (
        <VolScreen symbol={view.symbol} active={mainActive} onFocus={focusMain}
          onOptions={() => setView({ kind: 'options', symbol: view.symbol })} />
      )
      break
    case 'movers':
      mainPanel = (
        <Movers kind={view.mover} active={mainActive} onFocus={focusMain} onSelect={select}
          onKind={(mover: MoverKind) => setView({ kind: 'movers', mover })} />
      )
      break
    default:
      mainPanel = (
        <Chart symbol={symbol} period={period} quote={q} active={mainActive} onPeriod={setPeriod} onFocus={focusMain} />
      )
  }
  const src = source || quote?.source || ''

  return (
    <div className="app">
      <div className="topbar">
        <span className="brand">OPENTERM</span>
        <CommandBar ref={input} message={message} onSubmit={run} />
        <LayoutMenu
          state={layout}
          open={layoutMenu}
          onOpen={setLayoutMenu}
          onLoad={loadNamed}
          onSave={saveNamed}
          onDelete={deleteNamed}
          onToggle={togglePanel}
          onLock={toggleLock}
          onReset={resetLayout}
        />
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

      <Workspace
        items={layout.items}
        locked={layout.locked}
        onChange={onLayoutChange}
        onReject={() => flash("Pas assez de place : réduisez d'abord un autre panneau.", true)}
        panels={{
          MKT: (
            <Markets
              active={panel === 'MKT'}
              selected={symbol}
              onSelect={select}
              onScreen={openScreen}
              onFocus={() => setPanel('MKT')}
              onSource={setSource}
            />
          ),
          MAIN: mainPanel,
          DES: <Description symbol={symbol} active={panel === 'DES'} onFocus={() => setPanel('DES')} />,
          W: (
            <Watchlist
              symbols={watchlist}
              active={panel === 'W'}
              selected={symbol}
              onSelect={select}
              onRemove={(s) => setWatchlist((w) => w.filter((x) => x !== s))}
              onFocus={() => setPanel('W')}
            />
          ),
          N: <News symbol={newsSymbol} active={panel === 'N'} onFocus={() => setPanel('N')} />,
        }}
      />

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
            ['ECO', 'ÉCONOMIE', () => setView({ kind: 'macro', region: 'US' }), view.kind === 'macro'],
            ['VOL', 'VOLATILITÉ', () => openScreen('VOL'), view.kind === 'screen' && view.name === 'VOL'],
            ['MOST', 'ACTIVES', () => setView({ kind: 'movers', mover: 'ACTIFS' }), view.kind === 'movers'],
            ['OMON', 'OPTIONS', () => setView({ kind: 'options', symbol }), view.kind === 'options'],
          ] as [string, string, () => void, boolean][]
        ).map(([k, label, fn, on]) => (
          <button key={k} onClick={fn} className={on ? 'on' : ''}>
            <span className="fk">{k}</span> {label}
          </button>
        ))}
        <span className="disclaimer">Données différées · à titre indicatif · pas un conseil en investissement</span>
        <a className="terms" href="/conditions.html" target="_blank" rel="noopener">Conditions</a>
      </footer>

      {help && <Help onClose={() => setHelp(false)} />}
    </div>
  )
}
