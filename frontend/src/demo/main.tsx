import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import '../mobile.css'
import '../modules/modules.css'
import '../modules/portfolio/portfolio.css'
import './demo.css'
import { DemoApp } from './DemoApp'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DemoApp />
  </StrictMode>,
)
