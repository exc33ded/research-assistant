// Uses the packaged desktop app like a user. First: npm run electron:pack. Then: node tests/desktop.mjs [path of the .exe]
import { _electron } from '@playwright/test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const executablePath = path.resolve(process.argv[2] ?? 'dist/win-unpacked/Research Assistant.exe')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-desktop-'))
const at = (...names) => path.join(root, ...names)
for (const name of ['papers', 'exports']) fs.mkdirSync(at(name))
const env = { ...process.env, RA_DATA_DIR: at('data'), RA_TEST_USER_DATA: at('user') }
delete env.OPENROUTER_API_KEY
const start = async () => {
  const app = await _electron.launch({ executablePath, env })
  const page = await app.firstWindow()
  page.on('pageerror', (error) => assert.fail(error))
  await page.evaluate(() => localStorage.setItem('preferences', '{"toured":true}'))
  await page.reload()
  return { app, page }
}
/** Answers the next question for a file or folder, and gives back what was asked. */
const answer = (app, ...filePaths) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async (_win, options) => {
      globalThis.asked = options
      return { canceled: !filePaths.length, filePaths }
    }
  }, filePaths)
const asked = (app) => app.evaluate(() => globalThis.asked)

let { app, page } = await start()
try {
  // Where to create it is up to the user, who can also change their mind.
  await page.getByLabel('New project').fill('My Paper')
  await answer(app)
  await page.getByRole('button', { name: 'Create' }).click()
  assert.match((await asked(app)).title, /where to create “My Paper”/)
  assert.deepEqual(fs.readdirSync(at('papers')), [])
  await answer(app, at('papers'))
  await page.getByRole('button', { name: 'Create' }).click()
  await page.locator('.cm-content').waitFor()
  assert.match(fs.readFileSync(at('papers', 'My Paper', 'paper.tex'), 'utf8'), /a4paper/)
  console.log('ok  creates a project in the chosen folder')

  await page.locator('.cm-line').last().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('Written in the desktop app.')
  await page.getByText('Saved').waitFor()

  const pdf = process.env.RA_TEST_PDF ?? at('bananas.pdf')
  if (!process.env.RA_TEST_PDF) {
    const bytes = await app.evaluate(async ({ BrowserWindow }) => {
      const page = new BrowserWindow({ show: false })
      await page.loadURL(`data:text/html,<h1>Zzyzx unpublished local note</h1>${'<p>Bananas ripen faster in warm rooms than in cold ones.</p>'.repeat(60)}`)
      const made = await page.webContents.printToPDF({})
      page.destroy()
      return made.toString('base64')
    })
    fs.writeFileSync(pdf, bytes, 'base64')
  }
  {
    await answer(app, pdf)
    // Keys and clicks pass through this process, so it must never be busy for long.
    await app.evaluate(() => {
      let last = performance.now()
      globalThis.longest = 0
      setInterval(() => {
        globalThis.longest = Math.max(globalThis.longest, performance.now() - last)
        last = performance.now()
      }, 20)
    })
    await page.getByRole('button', { name: 'Add PDFs' }).click()
    await page.getByRole('button', { name: /^(Details|Add details|Check details) of/ }).first().waitFor({ timeout: 60_000 })
    const vectors = at('papers', 'My Paper', '.assistant')
    for (let i = 0; i < 240 && !fs.readdirSync(vectors, { recursive: true }).some((f) => String(f).endsWith('.bin')); i++) await page.waitForTimeout(250)
    assert(fs.readdirSync(vectors, { recursive: true }).some((f) => String(f).endsWith('.bin')), 'no search index')
    const longest = await app.evaluate(() => globalThis.longest)
    assert(longest < 400, `the window did not react for ${Math.round(longest)} ms`)
    console.log('ok  reads a PDF and prepares the search by meaning')
  }

  for (const [name, file] of [['For Overleaf', 'My Paper export'], ['Word, IEEE style', 'My Paper.docx']]) {
    await answer(app, at('exports'))
    await page.getByRole('button', { name: 'Export' }).click()
    await page.getByRole('button', { name: new RegExp(name) }).click()
    await page.getByText(/^Exported/).filter({ hasText: file }).waitFor()
    assert.equal((await asked(app)).title, 'Choose where to export')
    assert(fs.existsSync(at('exports', file)))
  }
  assert.match(fs.readFileSync(at('exports', 'My Paper export', 'paper.tex'), 'utf8'), /Written in the desktop app/)
  console.log('ok  exports to the chosen folder')

  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  await app.close()
  ;({ app, page } = await start())
  await page.getByRole('button', { name: /^My Paper/ }).click()
  await page.getByText('Written in the desktop app.').waitFor()
  console.log('ok  opens the project again after a restart')
} finally {
  await app.close()
  fs.rmSync(root, { recursive: true, force: true })
}
