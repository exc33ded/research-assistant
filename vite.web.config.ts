import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { projectServer } from './src/web/server.ts'

const port = Number(process.env.PORT ?? 5180)

/** This computer only, and no access for other websites. */
const onlyHere = { host: '127.0.0.1', port, strictPort: true, cors: false }

export default defineConfig({
  root: 'src/renderer',
  // One cache and one build per port, so the tests can run while the app is open.
  cacheDir: `../../node_modules/.vite/web-${port}`,
  plugins: [react(), projectServer],
  // Vite warns about large files because they are slow to download. These come from this computer.
  build: { outDir: `../../out/web-${port}`, emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: onlyHere,
  preview: onlyHere
})
