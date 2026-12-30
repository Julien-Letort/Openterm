import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, MOCK, type Account } from './api'
import { MAX_COMPARE, parse, type MacroRegion, type MoverKind, type Panel, type PeriodKey, type Region, type ScreenName, type View } from './commands'
import { linkedCommand } from './ai'
import { AccountMenu } from './components/AccountMenu'
import { CommandBar } from './components/CommandBar'
import { Chart } from './components/Chart'
import { Description } from './components/Description'
import { Help } from './components/Help'
import { LanguageMenu } from './components/LanguageMenu'
import { LayoutMenu } from './components/LayoutMenu'
import { PhoneStage, PhoneTabs } from './components/Phone'
import { TouchTips } from './components/TouchTips'
import { Workspace } from './components/Workspace'
import { Markets } from './components/Markets'
import { News } from './components/News'
import { Watchlist } from './components/Watchlist'
import { Profile } from './components/Profile'
import { AssetScreen } from './components/screens/AssetScreen'
import { Compare } from './components/screens/Compare'
import { MacroScreen } from './components/screens/MacroScreen'
import { Movers } from './components/screens/Movers'
import { OptionsMonitor } from './components/screens/OptionsMonitor'
import { VolScreen } from './components/screens/VolScreen'
import { YieldCurve } from './components/screens/YieldCurve'
import { errorText } from './errors'
import { useDateFormat } from './dates'
import { clock } from './format'
import { leavePage, useClock, usePage, usePolling } from './hooks'
import { sourceName, t, useLang } from './i18n'
import { applyPreferences, mergeWatchlists, useSynced } from './preferences'
import { PHONE, TOUCH, useMedia } from './media'
import { addStudy, loadSettings, saveSettings, DEFAULT_SETTINGS, type ChartSettings } from './ta/settings'
import type { Tool } from './ta/drawings'
import {
  PRESETS,
  findLayout,
  hidePanel,
  isPreset,
  loadLayout,
  mergeLayouts,
  resolveName,
  saveLayout,
  showPanel,
  toAccount,
  withSaved,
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

export default function App({ onDeleted }: { onDeleted: () => void }) {
  const lang = useLang() // toute l'interface est redessinée quand la langue change
  useDateFormat() // de même pour le format des dates
  const [symbol, setSymbol] = useState('AAPL')
  const [newsSymbol, setNewsSymbol] = useState<string | null>('AAPL')
  const [period, setPeriod] = useState<PeriodKey>('1Y')
  const [panel, setPanel] = useState<Panel>('GP')
  const [view, setViewState] = useState<View>({ kind: 'security' })
  const [layout, setLayout] = useState<LayoutState>(loadLayout)
  const [layoutMenu, setLayoutMenu] = useState(false)
  const [watchlist, setWatchlist] = useState<string[]>(loadWatchlist)
  const [help, setHelp] = useState(false)
  const phone = useMedia(PHONE)
  const touch = useMedia(TOUCH) || phone
  const [phoneMenu, setPhoneMenu] = useState(false)
  const [chart, setChart] = useState<ChartSettings>(loadSettings)
  const [studyMenu, setStudyMenu] = useState(false)
  const [tool, setTool] = useState<Tool | null>(null)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [source, setSource] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const now = useClock()
  const { data: me } = usePolling(api.me, 0, [])
  const page = usePage()
  const [edited, setEdited] = useState<Partial<Account>>({}) // nom ou adresse changés depuis l'ouverture
  const user = me?.user ? { ...me.user, ...edited } : null
  const accounts = !!user
  const profile = page === 'profile' ? user : null

  useEffect(() => localStorage.setItem(WL_KEY, JSON.stringify(watchlist)), [watchlist])

  useEffect(() => {
    if (me?.user) applyPreferences(me.user)
  }, [me])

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
  useEffect(() => saveSettings(chart), [chart])

  const layoutName = (name: string) => (isPreset(name) ? t(`preset.${name}`) : name)
  const loadNamed = (typed: string) => {
    const name = resolveName(layout, typed)
    const items = findLayout(layout, name)
    if (!items) return flash(t('layout.unknown', { name }), true)
    setLayout((l) => ({ ...l, name, items }))
    setLayoutMenu(false)
  }
  const saveNamed = (name: string) => {
    if (isPreset(resolveName(layout, name))) return flash(t('layout.is_template', { name }), true)
    setLayout((l) => ({ ...l, name, saved: { ...l.saved, [name]: l.items } }))
    flash(t('layout.saved', { name }))
  }
  const deleteNamed = (name: string) => {
    if (!Object.hasOwn(layout.saved, name)) return flash(t('layout.not_saved', { name }), true)
    setLayout((l) => {
      const saved = { ...l.saved }
      delete saved[name]
      return { ...l, saved, name: l.name === name ? 'STANDARD' : l.name }
    })
    flash(t('layout.deleted', { name }))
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

  // Gardées avec le compte. Les panneaux affichés restent propres à chaque écran.
  const notSaved = (error: Error) => flash(errorText(error), true)
  useSynced({
    key: 'watchlist', value: watchlist, initial: DEFAULT_WATCHLIST, account: me?.user?.preferences?.watchlist,
    merge: (account, device) => mergeWatchlists(account, device, DEFAULT_WATCHLIST),
    onOpen: setWatchlist, onError: notSaved,
  })
  useSynced({
    key: 'layouts', value: toAccount(layout.saved), initial: [], account: me?.user?.preferences?.layouts,
    merge: mergeLayouts, onOpen: (layouts) => setLayout((l) => withSaved(l, layouts)), onError: notSaved,
  })

  const topNews = () => {
    setNewsSymbol(null)
    setPanel('N')
  }
  // Sans clavier : le titre affiché et les premiers de la liste de suivi ; on retire ensuite ceux qu'on ne veut pas.
  const compareWatchlist = () => {
    const symbols = [symbol, ...watchlist.filter((s) => s !== symbol)].slice(0, MAX_COMPARE)
    if (symbols.length < 2) flash(t('command.compare_min'), true)
    else setView({ kind: 'compare', symbols })
  }

  const run = (raw: string) => {
    const cmd = parse(raw)
    if (cmd.kind !== 'error') leavePage()
    setPhoneMenu(false)
    switch (cmd.kind) {
      case 'help':
        setHelp(true)
        break
      case 'copy': {
        // Le bouton du panneau actif sait ce qu'il affiche, et montre lui-même le résultat.
        const button = document.querySelector<HTMLElement>('.panel.active .copy-ai')
        if (button) button.click()
        else flash(t('copy.nothing'), true)
        break
      }
      case 'top':
        topNews()
        break
      case 'add':
        setWatchlist((w) => [...w, ...cmd.symbols.filter((s) => !w.includes(s))])
        flash(t('app.added', { symbols: cmd.symbols.join(', ') }))
        break
      case 'del':
        setWatchlist((w) => w.filter((s) => !cmd.symbols.includes(s)))
        flash(t('app.removed', { symbols: cmd.symbols.join(', ') }))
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
      case 'study':
        if (cmd.symbol) select(cmd.symbol)
        else setView({ kind: 'security' })
        setChart((c) => ({
          ...c,
          studies: cmd.add.reduce(
            (list, s) => addStudy(list, s.kind, s.params),
            cmd.reset ? DEFAULT_SETTINGS.studies : c.studies,
          ),
        }))
        setTool(cmd.tool ?? null)
        setStudyMenu(!cmd.tool && !cmd.reset && cmd.add.length === 0)
        break
      case 'layout':
        // Le téléphone n'a pas de grille : la disposition de l'ordinateur reste telle quelle.
        if (phone) flash(t('phone.layout'), true)
        else if (cmd.action === 'menu') setLayoutMenu(true)
        else if (cmd.action === 'load') loadNamed(cmd.name!)
        else if (cmd.action === 'save') saveNamed(cmd.name!)
        else if (cmd.action === 'del') deleteNamed(cmd.name!)
        else if (cmd.action === 'reset') resetLayout()
        else toggleLock()
        break
      case 'error':
        if (cmd.message) flash(t(cmd.message.key, cmd.message.params), true)
    }
  }

  // Adresse d'un écran, comme celle que « Copier pour l'IA » ajoute. Un lien peut ouvrir un écran, jamais modifier
  // la liste de suivi, les dispositions ou les indicateurs.
  useEffect(() => {
    const command = linkedCommand(page)
    if (command === null) return
    history.replaceState(null, '', location.pathname + location.search)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    if (['load', 'compare', 'view', 'symbolView', 'top'].includes(parse(command).kind)) run(command)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page])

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
        if (e.key !== 'F1') leavePage()
        fkeys[e.key]()
        return
      }
      if (e.key === 'Escape') {
        setHelp(false)
        if (leavePage()) return // l'écran d'avant reste ouvert
        setPhoneMenu(false)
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
        <Chart symbol={symbol} period={period} quote={q} quoteSource={quote?.source} active={mainActive} onPeriod={setPeriod} onFocus={focusMain}
          settings={chart} onSettings={setChart} menu={studyMenu} onMenu={setStudyMenu} tool={tool} onTool={setTool} />
      )
  }
  const functions: [string, string, () => void, boolean][] = [
    ['F1', t('fkey.help'), () => setHelp(true), false],
    ['F2', t('fkey.security'), () => setView({ kind: 'security' }), view.kind === 'security'],
    ['F4', t('fkey.news'), () => {
      if (touch) setNewsSymbol(symbol) // après « TOP », seul moyen sans clavier de revenir au titre
      setPanel('N')
    }, false],
    ['F6', t('fkey.equities'), () => openScreen('EQ'), view.kind === 'screen' && view.name === 'EQ'],
    ['F7', t('fkey.currencies'), () => openScreen('FX'), view.kind === 'screen' && view.name === 'FX'],
    ['F8', t('fkey.rates'), () => openScreen('YCRV'), view.kind === 'curve'],
    ['F9', t('fkey.commodities'), () => openScreen('CMDTY'), view.kind === 'screen' && view.name === 'CMDTY'],
    ['F10', t('fkey.crypto'), () => openScreen('CRYPTO'), view.kind === 'screen' && view.name === 'CRYPTO'],
    ['ECO', t('fkey.economy'), () => setView({ kind: 'macro', region: 'US' }), view.kind === 'macro'],
    ['VOL', t('fkey.volatility'), () => openScreen('VOL'), view.kind === 'screen' && view.name === 'VOL'],
    ['MOST', t('fkey.movers'), () => setView({ kind: 'movers', mover: 'ACTIVE' }), view.kind === 'movers'],
    ['OMON', t('fkey.options'), () => setView({ kind: 'options', symbol }), view.kind === 'options'],
  ]
  // Écrans qui n'ont ni touche ni bouton sur l'ordinateur : au clavier, on tape leur commande.
  if (touch) {
    functions.push(
      ['IVOL', t('ivol.title'), () => setView({ kind: 'ivol', symbol }), view.kind === 'ivol'],
      ['COMP', t('fkey.compare'), compareWatchlist, view.kind === 'compare'],
      ['TOP', t('fkey.top'), topNews, false],
    )
  }
  const shownPanel: PanelId = panel === 'GP' || panel === 'V' ? 'MAIN' : panel
  const panels: Record<PanelId, ReactNode> = {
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
  }
  // Code de l'écran ouvert à la place du graphique, comme dans son titre.
  const screenCode = {
    security: null, compare: 'COMP', curve: 'YCRV', macro: 'ECO', options: 'OMON', ivol: 'IVOL', movers: 'MOST',
    screen: view.kind === 'screen' ? view.name : null,
  }[view.kind]

  const functionButtons = functions.map(([k, label, fn, on]) => (
    <button key={k} onClick={fn} className={on ? 'on' : ''}>
      <span className="fk">{k}</span> {label}
    </button>
  ))
  const clocks = (
    <span className="clocks">
      {CLOCKS.map(([label, tz]) => (
        <span key={label}>
          {label}{' '}
          <b>{clock(now, tz)}</b>
        </span>
      ))}
    </span>
  )
  const legal = (
    <span className="legal">
      <a href={`/terms.${lang}.html`} target="_blank" rel="noopener">{t('app.terms')}</a>
      <a href={t('privacy.page')} target="_blank" rel="noopener">{t('privacy.link')}</a>
      {phone && <a href={t('notice.page')} target="_blank" rel="noopener">{t('notice.title')}</a>}
    </span>
  )
  const src = source || quote?.source || ''

  return (
    <div className={`app ${phone ? 'phone' : ''} ${profile ? 'on-page' : ''}`}>
      <div className="topbar">
        <picture className="brand">
          <source media="(max-width: 1000px)" srcSet="/favicon.svg" />
          <img src="/logo.svg" alt="tradingdata.fr" />
        </picture>
        <CommandBar ref={input} message={message} onSubmit={run} />
        {!phone && (
          <>
            {!profile && <LayoutMenu
              state={layout}
              nameOf={layoutName}
              open={layoutMenu}
              onOpen={setLayoutMenu}
              onLoad={loadNamed}
              onSave={saveNamed}
              onDelete={deleteNamed}
              onToggle={togglePanel}
              onLock={toggleLock}
              onReset={resetLayout}
            />}
            {clocks}
            {me && !accounts && <LanguageMenu />}
          </>
        )}
        <span className={`src ${src === MOCK ? 'mock' : 'live'}`} title={t('app.data_source')}>
          {src ? sourceName(src) : '…'}
        </span>
        {user && <AccountMenu user={user} onProfile={() => setPhoneMenu(false)} />}
      </div>

      {phone ? (
        <PhoneStage current={shownPanel} panels={panels} />
      ) : (
        <Workspace
          items={layout.items}
          locked={layout.locked}
          onChange={onLayoutChange}
          onReject={() => flash(t('app.no_room'), true)}
          panels={panels}
        />
      )}

      {phone ? (
        <PhoneTabs
          current={shownPanel}
          screen={screenCode}
          menu={phoneMenu}
          onPanel={(id) => {
            setPhoneMenu(false)
            if (id === 'MAIN') focusMain()
            else setPanel(id)
          }}
          onMenu={() => setPhoneMenu((open) => !open)}
        />
      ) : (
        <footer className="fkeys">
          {functionButtons}
          <span className="disclaimer">{t('app.disclaimer')}</span>
          {legal}
        </footer>
      )}

      {phone && phoneMenu && (
        <div className="phone-menu">
          <div className="fkeys" onClick={() => setPhoneMenu(false)}>{functionButtons}</div>
          {me && !accounts && <div className="phone-settings"><LanguageMenu /></div>}
          {clocks}
          <p className="dim">{t('phone.hint')}</p>
          <p className="dim">{t('app.disclaimer')}</p>
          {legal}
        </div>
      )}

      {profile && <Profile user={profile} onDeleted={onDeleted} onEdited={(changes) => setEdited((e) => ({ ...e, ...changes }))} />}
      {help && <Help onClose={() => setHelp(false)} />}
      <TouchTips />
    </div>
  )
}
