import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// Always a new temporary folder, never the user's projects: the tests delete it. Workers inherit it.
process.env.RA_TEST_ROOT ??= mkdtempSync(join(tmpdir(), 'ra-web-'))

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  timeout: 60_000,
  // Each test uses its own project, so they can share the server.
  fullyParallel: true,
  workers: 3,
  globalTeardown: './tests/teardown.ts',
  use: { baseURL: 'http://127.0.0.1:5181', channel: 'msedge', viewport: { width: 1360, height: 820 } },
  webServer: {
    command: 'npm run site && npm run build && npm run serve',
    url: 'http://127.0.0.1:5181',
    env: {
      PORT: '5181',
      RA_PROJECTS_DIR: process.env.RA_TEST_ROOT,
      RA_DATA_DIR: join(process.env.RA_TEST_ROOT, '.data'),
      // The search model is downloaded once and shared with the real app.
      RA_MODEL_DIR: process.env.RA_MODEL_DIR ?? join(homedir(), '.research-assistant', 'models'),
      // Never the real key or service. tests/app.spec.ts answers on this port.
      OPENROUTER_API_KEY: 'test-key',
      AI_BASE_URL: 'http://127.0.0.1:5182/v1',
      // Never the real Zotero of this computer. tests/zotero.spec.ts answers on this port.
      RA_ZOTERO_URL: 'http://127.0.0.1:5183'
    }
  }
})
