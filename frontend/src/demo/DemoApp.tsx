/**
 * La démo : la navigation des modules, avec les données d'exemple de backend.ts. Les choix d'un visiteur restent dans
 * l'état de React : recharger la page les oublie, et rien n'est envoyé.
 */
import { useEffect, useRef, useState } from 'react'
import { Clocks } from '../components/Clocks'
import { CommandBar } from '../components/CommandBar'
import { LanguageMenu } from '../components/LanguageMenu'
import { onTrial, openFeedback } from '../feedback'
import { usePage, usePolling } from '../hooks'
import { t, useLang } from '../i18n'
import { PHONE, useMedia } from '../media'
import { ModuleNav, ViewNav } from '../modules/Navigation'
import { PortfolioTotal } from '../modules/PortfolioTotal'
import { command, href, moduleName, route, viewName } from '../modules/routes'
import type { Scope } from '../modules/scope'
import { ScopeMenu } from '../modules/ScopeMenu'
import { createDemo } from './backend'
import { SignUp } from './SignUp'

const LEAVE = '/'
const FEEDBACK = onTrial(location.hostname)

export function DemoApp() {
  const lang = useLang()
  const phone = useMedia(PHONE)
  const current = route(usePage())
  const [demo] = useState(() => createDemo())
  const [scope, setScope] = useState<Scope>({ account: null, currency: 'EUR' })
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const signUp = useRef<HTMLDialogElement>(null)
  const main = useRef<HTMLElement>(null)

  const { data: accounts } = usePolling(() => demo.accounts(), 0, [])
  const { data: held } = usePolling(async () => {
    const [holdings, rates] = await Promise.all(
      [demo.holdings({ accounts: scope.account ? [scope.account] : undefined }), demo.rates()])
    return { holdings, rate: rates[scope.currency], currency: scope.currency }
  }, 0, [scope])

  const title = t(moduleName(current.module))
  const view = t(viewName(current.view))
  const address = href(current)
  useEffect(() => {
    document.title = `${title} · ${t('demo.badge')} · tradingdata.fr`
  }, [title, lang])
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0
  }, [address])

  const giveFeedback = () => {
    setMessage(null)
    openFeedback(lang).catch(() => setMessage({ text: t('demo.feedback_failed'), error: true }))
  }
  const run = (input: string) => {
    if (FEEDBACK && input.trim().toUpperCase() === 'FB') return giveFeedback()
    const found = command(input, accounts ?? [])
    setMessage(found ? null : { text: t('demo.unknown_command', { command: input.trim() }), error: true })
    if (!found) return
    if (found.account) setScope((s) => ({ ...s, account: found.account! }))
    location.hash = href(found.route)
  }

  const createAccount = <button className="demo-btn main" onClick={() => signUp.current?.showModal()}>{t('demo.sign_up')}</button>
  return (
    <div className={`app demo ${phone ? 'phone' : ''}`}>
      <div className="demo-top">
        <div className="demo-banner">
          <b>{t('demo.badge')}</b>
          <span>{t(phone ? 'demo.example' : 'demo.banner')}</span>
          {!phone && <a className="demo-btn" href={LEAVE}>{t('demo.leave')}</a>}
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
            <a className="demo-close" href={LEAVE} aria-label={t('demo.leave')}>✕</a>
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
          {current.module === 'portfolio' && <ScopeMenu scope={scope} accounts={accounts ?? []} onChange={setScope} />}
        </ViewNav>
        <div className="demo-view">
          <h1>{current.module === 'tax' || (current.module === 'markets' && !phone) ? title : `${title} · ${view}`}</h1>
          {current.module === 'portfolio' && held && (
            <PortfolioTotal value={held.holdings.value / held.rate} dayChange={held.holdings.dayChange / held.rate}
              dayPct={held.holdings.dayPct} currency={held.currency} incomplete={held.holdings.leftOut.length > 0} />
          )}
          <p className="demo-soon">{t('demo.soon')}</p>
        </div>
        <footer>
          {phone && <LanguageMenu full />}
          <span>{t('demo.disclaimer')}</span>
          <span className="demo-legal">
            <a href={`/terms.${lang}.html`} target="_blank" rel="noopener">{t('app.terms')}</a>
            <a href={t('privacy.page')} target="_blank" rel="noopener">{t('privacy.link')}</a>
            <a href={t('notice.page')} target="_blank" rel="noopener">{t('notice.title')}</a>
          </span>
        </footer>
      </main>

      {phone && <ModuleNav current={current.module} phone />}
      <SignUp ref={signUp} home={LEAVE} />
    </div>
  )
}
