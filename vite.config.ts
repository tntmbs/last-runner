import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'
export default defineConfig({ base: './', worker: { format: 'es' }, plugins: [preact()], server: { port: 5199, strictPort: true }, build: { chunkSizeWarningLimit: 1500 } })
