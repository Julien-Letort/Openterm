import type { ReactNode } from 'react'
import { t } from '../i18n'
import type { PanelId } from '../layout'

const TABS: [PanelId, string][] = [['MAIN', 'GP'], ['MKT', 'MKT'], ['W', 'W'], ['DES', 'DES'], ['N', 'N']]

/**
 * Téléphone : un seul panneau à la fois. Le graphique ou l'écran reste chargé quand on passe à un
 * autre panneau, pour retrouver son zoom, son tri et sa position ; les autres se rechargent.
 */
export function PhoneStage({ current, panels }: { current: PanelId; panels: Record<PanelId, ReactNode> }) {
  return (
    <main className="stage">
      <div className={`stage-panel ${current === 'MAIN' ? '' : 'away'}`}>{panels.MAIN}</div>
      {current !== 'MAIN' && <div className="stage-panel" key={current}>{panels[current]}</div>}
    </main>
  )
}

interface TabsProps {
  current: PanelId
  /** Code de l'écran ouvert à la place du graphique (« EQ », « OMON »…). */
  screen: string | null
  menu: boolean
  onPanel: (id: PanelId) => void
  onMenu: () => void
}

export function PhoneTabs({ current, screen, menu, onPanel, onMenu }: TabsProps) {
  return (
    <nav className="tabs">
      {TABS.map(([id, code]) => {
        const on = !menu && id === current
        const main = id === 'MAIN' && screen
        return (
          <button key={id} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined} onClick={() => onPanel(id)}>
            <b>{main || code}</b>
            <span>{t(main ? 'tab.SCREEN' : `tab.${id}`)}</span>
          </button>
        )
      })}
      <button className={menu ? 'on' : ''} aria-expanded={menu} onClick={onMenu}>
        <b>≡</b>
        <span>{t('tab.MENU')}</span>
      </button>
    </nav>
  )
}
