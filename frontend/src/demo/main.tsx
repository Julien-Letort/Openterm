import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isLang, setLang } from '../i18n'
import '../index.css'
import '../mobile.css'
import '../modules/modules.css'
import '../modules/portfolio/portfolio.css'
import './demo.css'
import { DemoApp } from './DemoApp'

// « /demo?lang=es » : la langue de la page d'où l'on vient, sans remplacer celle choisie sur cet appareil.
const asked = new URLSearchParams(location.search).get('lang')
if (isLang(asked)) setLang(asked, false)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DemoApp />
  </StrictMode>,
)
