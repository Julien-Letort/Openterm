import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Le front appelle /api/* ; Vite relaie vers le serveur Python (port 8000).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
})
