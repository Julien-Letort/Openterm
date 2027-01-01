/**
 * La démo : la navigation des modules, avec les données d'exemple de backend.ts. Les choix d'un visiteur restent dans
 * l'état de React : recharger la page les oublie, et rien n'est envoyé.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Clocks } from '../components/Clocks'
import { CommandBar } from '../components/CommandBar'
import { LanguageMenu } from '../components/LanguageMenu'
import { takesFeedback, openFeedback } from '../feedback'
import { usePage, usePolling } from '../hooks'
import { label, t, useLang } from '../i18n'
import { PHONE, useMedia } from '../media'
import { AddAccount } from '../modules/portfolio/AddAccount'
import { Import } from '../modules/portfolio/Import'
import type { Settled } from '../modules/portfolio/import'
import { AddTransaction } from '../modules/portfolio/AddTransaction'
import type { Entry } from '../modules/portfolio/transaction'
import { ModuleNav, ViewNav } from '../modules/Navigation'
import { command, href, moduleName, route, viewName, type Route } from '../modules/routes'
import type { Scope } from '../modules/scope'
import { ScopeMenu } from '../modules/ScopeMenu'
import type { TaxState } from '../modules/tax/Tax'
import { createDemo, startingTrades } from './backend'
import { STRATEGIES, WATCHLIST, type Ticker, type Trading } from './data'
import type { Account, EnteredPrice, Event } from './ledger'
import { DemoHolding } from './DemoHolding'
import { DemoMarkets } from './DemoMarkets'
import { DemoPortfolio, type Periods } from './DemoPortfolio'
import { DemoPrice } from './DemoPrice'
import { DemoStrategies } from './DemoStrategies'
import { DemoTrades } from './DemoTrades'
import { DemoTax } from './DemoTax'
import { FeedbackNotice } from './FeedbackNotice'
import { isSymbol } from './prices'
import { SignUp } from './SignUp'

const FEEDBACK = takesFeedback(location.hostname)

export function DemoApp() {
  const lang = useLang()
  const phone = useMedia(PHONE)
  const current = route(usePage())
  const [now] = useState(() => new Date())
  const [added, setAdded] = useState<Event[]>([])
  const [trading, setTrading] = useState<Trading>(() => startingTrades(now))
  const [strategies, setStrategies] = useState(STRATEGIES)
  const [prices, setPrices] = useState<Record<string, EnteredPrice>>({})
  const [newAccounts, setNewAccounts] = useState<Account[]>([])
  // Le fichier d'exemple : ce qui a été décidé pour ses lignes, et s'il est importé.
  const [settled, setSettled] = useState<Settled>({})
  const [imported, setImported] = useState(false)
  const demo = useMemo(() => createDemo(now, added, trading, { prices, accounts: newAccounts, imported: imported ? settled : undefined }),
    [now, added, trading, prices, newAccounts, imported, settled])
  const book = useMemo(() => demo.book(), [demo])
  const [saved, setSaved] = useState<{ text: string; at: string } | null>(null)
  const [scope, setScope] = useState<Scope>({ account: null, currency: 'EUR' })
  const [periods, setPeriods] = useState<Periods>({ chart: '1Y', holdings: '1Y', pnl: '1Y', risk: '1Y' })
  const [watched, setWatched] = useState<string[]>(WATCHLIST)
  // Le titre choisi reste affiché quand on passe d'une vue de Marchés à l'autre.
  const [symbol, setSymbol] = useState<Ticker>('AAPL')
  const asked = current.view === 'chart' ? current.asset : undefined
  if (asked && asked !== symbol && isSymbol(asked)) setSymbol(asked)
  const [tax, setTax] = useState<TaxState | null>(null)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const signUp = useRef<HTMLDialogElement>(null)
  const notice = useRef<HTMLDialogElement>(null)
  const informed = useRef(false)
  const main = useRef<HTMLElement>(null)

  const { accounts } = book
  const { data: all } = usePolling(() => demo.holdings(), 0, [demo])

  const title = t(moduleName(current.module))
  const view = t(viewName(current.view))
  const address = href(current)
  // Dans la langue de la démo ; une personne connectée y retrouve son terminal.
  const leave = `/home.${lang}.html`
  useEffect(() => {
    // Une autre langue choisie ici l'emporte sur celle de l'adresse, même après avoir rechargé la page.
    const url = new URL(location.href)
    if ((url.searchParams.get('lang') ?? lang) === lang) return
    url.searchParams.delete('lang')
    history.replaceState(history.state, '', url)
  }, [lang])
  useEffect(() => {
    document.title = `${title} · ${t('demo.badge')} · tradingdata.fr`
  }, [title, lang])
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0
  }, [address])
  // Sur un téléphone, la confirmation peut être hors de l'écran, surtout après « Et en ajouter une ».
  const savedNote = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (saved?.at === address) savedNote.current?.scrollIntoView({ block: 'nearest' })
  }, [saved, address])

  const writeFeedback = () => {
    informed.current = true
    openFeedback(lang).catch(() => setMessage({ text: t('demo.feedback_failed'), error: true }))
  }
  // Ce qui est envoyé se lit une fois par visite, avant que Ybug soit contacté.
  const giveFeedback = () => {
    setMessage(null)
    if (informed.current) writeFeedback()
    else notice.current?.showModal()
  }
  const run = (input: string) => {
    if (FEEDBACK && input.trim().toUpperCase() === 'FB') return giveFeedback()
    const held = (all?.positions ?? []).filter((p) => p.type !== 'cash')
    const found = command(input, accounts, held, book.securities)
    setMessage(found ? null : { text: t('demo.unknown_command', { command: input.trim() }), error: true })
    if (!found) return
    if (found.account) setScope((s) => ({ ...s, account: found.account! }))
    // Un titre demandé s'ouvre même si le compte affiché ne le contient pas.
    const { asset } = found.route
    if (asset && found.route.module === 'portfolio') setScope((s) => (held.some((p) => p.asset === asset && p.account === s.account) ? s : { ...s, account: null }))
    if (found.period) setPeriods((p) => ({ ...p, [found.route.view]: found.period }))
    location.hash = href(found.route)
  }

  const confirm = (then: Route, text: string) => {
    setSaved({ text, at: href(then) })
    location.hash = href(then)
  }
  const record = (entries: Entry[]) => {
    const events = entries.map((entry, i) => (
      { ...entry, id: `${entry.when.slice(0, 10)}-added-${added.length + i}`, settles: null, sequence: 0 }))
    setAdded([...added, ...events])
    // Ce que l'on vient d'ajouter se voit, quel que soit le compte affiché.
    setScope((s) => (s.account && events.every((e) => e.movements.every((m) => m.account !== s.account)) ? { ...s, account: null } : s))
    return events.map((e) => e.id)
  }
  const names = { ...book, securities: book.securities.map((s) => ({ ...s, name: label(`demo.name.${s.symbol}`, s.name) })) }

  const note = <p ref={savedNote} role="status" className="saved-note">{saved?.at === address && <>✓ {saved.text} {t('demo.kept')}</>}</p>
  const createAccount = <button className="demo-btn main" onClick={() => signUp.current?.showModal()}>{t('demo.sign_up')}</button>
  return (
    <div className={`app demo ${phone ? 'phone' : ''}`}>
      <div className="demo-top">
        <div className="demo-banner">
          <b>{t('demo.badge')}</b>
          <span>{t(phone ? 'demo.example' : 'demo.banner')}</span>
          {!phone && <a className="demo-btn" href={leave}>{t('demo.leave')}</a>}
          {FEEDBACK && <button className="demo-btn" onClick={giveFeedback}>{t('demo.feedback')}</button>}
          {createAccount}
        </div>
        <header className="topbar">
          <picture className="brand">
            <source media="(max-width: 1000px)" srcSet="/favicon.svg" />
            <img src="/logo.svg" alt="tradingdata.fr" />
          </picture>
          <CommandBar message={message} onSubmit={run} placeholder={t('demo.command')} />
          {phone ? (
            <a className="demo-close" href={leave} aria-label={t('demo.leave')}>✕</a>
          ) : (
            <>
              <Clocks />
              <LanguageMenu />
            </>
          )}
        </header>
        {!phone && <ModuleNav current={current.module} phone={false} />}
      </div>

      <main ref={main}>
        <ViewNav current={current} phone={phone}>
          {current.module === 'portfolio' && <ScopeMenu scope={scope} accounts={accounts} onChange={setScope} />}
        </ViewNav>
        {current.module === 'markets' ? (
          <div className="portfolio markets">
            <h1 className="sr-only">{phone ? `${title} · ${view}` : title}</h1>
            <DemoMarkets demo={demo} view={current.view} symbol={symbol} editing={current.view === 'watchlist' && current.asset === 'edit'}
              period={periods.chart} onPeriod={(chart) => setPeriods({ ...periods, chart })} currency={scope.currency} phone={phone}
              watching={{ symbols: watched, known: book.securities.filter((s) => isSymbol(s.symbol)), onChange: setWatched }} />
          </div>
        ) : current.module === 'portfolio' ? (
          <div className="portfolio">
            <h1 className="sr-only">{`${title} · ${view}`}</h1>
            {note}
            {current.add ? (
              <AddTransaction key={address} initial={current.add} account={scope.account} phone={phone}
                book={{ ...names, splitNote: t('demo.split_note') }} onSave={(entry, then, text) => { record([entry]); confirm(then, text) }} />
            ) : current.screen === 'account' ? (
              <AddAccount names={accounts.map((a) => a.name)} currencies={book.currencies} phone={phone} onSave={(account) => {
                const id = `account-${newAccounts.length + 1}`
                setNewAccounts([...newAccounts, { ...account, id }])
                setScope({ ...scope, account: id })
                confirm(route('portfolio'), t('new_account.saved', { name: account.name }))
              }} />
            ) : current.screen ? (
              <Import screen={current.screen} file={demo.importFile(settled)} settled={settled} done={imported} phone={phone}
                broker="Interactive Brokers" account="IBKR" source={t('demo.import_note')} securities={names.securities} close={book.price}
                onSettle={setSettled}
                onImport={() => {
                  setImported(true)
                  setScope((s) => (s.account && s.account !== 'ibkr' ? { ...s, account: null } : s))
                  location.hash = href({ ...route('portfolio'), screen: 'import' })
                }}
                onUndo={() => {
                  setImported(false)
                  setSettled({})
                  confirm(route('portfolio'), t('import.undone'))
                }} />
            ) : current.price ? (
              <DemoPrice key={address} demo={demo} asset={current.price} phone={phone} onSave={(price) => {
                setPrices({ ...prices, [current.price!]: price })
                confirm({ module: 'portfolio', view: 'holdings', asset: current.price }, t('price.saved'))
              }} />
            ) : current.asset ? (
              <DemoHolding demo={demo} asset={current.asset} scope={scope} accounts={accounts} phone={phone} />
            ) : (
              <DemoPortfolio demo={demo} view={current.view} scope={scope} accounts={accounts} periods={periods}
                onPeriods={setPeriods} phone={phone} />
            )}
          </div>
        ) : current.module === 'tax' ? (
          <div className="portfolio tax">
            <h1 className="sr-only">{title}</h1>
            <DemoTax demo={demo} state={tax} onChange={setTax} open={current.asset} phone={phone} />
          </div>
        ) : (
          <div className="portfolio trades">
            <h1 className="sr-only">{`${title} · ${view}`}</h1>
            {note}
            {current.view === 'strategies' ? (
              <DemoStrategies demo={demo} strategies={strategies} open={current.asset} phone={phone}
                securities={names.securities.filter((s) => isSymbol(s.symbol))} onChange={setStrategies} onDone={confirm} />
            ) : (
              <DemoTrades demo={demo} book={names} view={current.view} open={current.asset} trading={trading} phone={phone}
                onChange={(next) => setTrading(next as Trading)} onRecord={record} onDone={confirm} />
            )}
          </div>
        )}
        <footer>
          {phone && <LanguageMenu full />}
          <span>{t('demo.disclaimer')} · {t('demo.terms')}</span>
          <span className="demo-legal">
            <a href={`/terms.${lang}.html`} target="_blank" rel="noopener">{t('app.terms')}</a>
            <a href={t('privacy.page')} target="_blank" rel="noopener">{t('privacy.link')}</a>
            <a href={t('notice.page')} target="_blank" rel="noopener">{t('notice.title')}</a>
          </span>
        </footer>
      </main>

      {phone && <ModuleNav current={current.module} phone />}
      <SignUp ref={signUp} home={leave} />
      {FEEDBACK && <FeedbackNotice ref={notice} onContinue={writeFeedback} />}
    </div>
  )
}
