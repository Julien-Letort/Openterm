import type { ReactNode } from 'react'
import { t } from '../i18n'
import { href, MODULE_IDS, moduleName, MODULES, route, viewName, viewsOf, type ModuleId, type Route } from './routes'

const ICONS: Record<ModuleId, ReactNode> = {
  markets: <path d="M3 17l5-6 4 4 8-10" />,
  trades: <path d="M7 20V5M3 9l4-4 4 4M17 4v15M13 15l4 4 4-4" />,
  portfolio: <><rect x="3" y="7" width="18" height="13" /><path d="M9 7V4h6v3" /></>,
  tax: <path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7" />,
}

/** Barre des modules : en haut sur ordinateur, avec leurs codes ; en bas sur téléphone, avec des icônes. */
export function ModuleNav({ current, phone }: { current: ModuleId; phone: boolean }) {
  return (
    <nav className={phone ? 'module-tabs' : 'module-bar'} aria-label={t('module.title')}>
      {MODULE_IDS.map((id) => (
        <a key={id} href={href(route(id))} aria-current={id === current ? 'page' : undefined}>
          {phone ? <svg aria-hidden="true" viewBox="0 0 24 24">{ICONS[id]}</svg> : <b aria-hidden="true">{MODULES[id].code}</b>}
          {t(moduleName(id))}
        </a>
      ))}
    </nav>
  )
}

/** Vues d'un module. Sur ordinateur, Marchés montre tout sur un seul écran : il n'a pas de vues. */
export function ViewNav({ current, phone, children }: { current: Route; phone: boolean; children?: ReactNode }) {
  const views = current.module === 'markets' && !phone ? [] : viewsOf(current.module)
  if (views.length < 2 && !children) return null
  return (
    <div className="view-bar">
      {views.length > 1 && (
        <nav aria-label={t('view.title')}>
          {views.map((view) => (
            <a key={view} href={href({ module: current.module, view })} aria-current={view === current.view ? 'page' : undefined}>
              {t(viewName(view))}
            </a>
          ))}
        </nav>
      )}
      {children}
    </div>
  )
}
