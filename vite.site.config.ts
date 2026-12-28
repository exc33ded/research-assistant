import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** Too large for a website: the spelling, which is off there, and PDFs as images. */
const LEFT_OUT = /^harper\.js|\/pdf\/load$/

/** The editor of the app as one plain script, which also works when site/index.html is opened as a file. */
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'left-out',
      enforce: 'pre',
      resolveId: (id) => (LEFT_OUT.test(id) ? '\0left-out' : null),
      load: (id) => (id === '\0left-out' ? "const none = () => { throw new Error('This works in the app, but not on the website.') }\nexport { none as openPdf, none as WorkerLinter, none as LocalLinter, none as binary, none as binaryInlined, none as createBinaryModuleFromUrl, none as Dialect }" : null)
    }
  ],
  define: { 'process.env.NODE_ENV': '"production"' },
  publicDir: false,
  build: {
    outDir: 'site/editor',
    lib: { entry: 'src/site/editor.tsx', formats: ['iife'], name: 'editor', fileName: () => 'editor.js', cssFileName: 'editor' },
    chunkSizeWarningLimit: 5000
  }
})
