// Runs only the renderer in a plain browser, backed by the demo bridge
// (src/renderer/src/demo.ts). Handy for working on the UI without admin rights.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  server: { port: 5199, strictPort: true }
})
