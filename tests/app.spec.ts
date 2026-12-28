import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'
import { withoutAi, withoutTour } from './withoutAi'

// These tests check the draft as it is saved. tests/textView.spec.ts has the view without LaTeX.
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5181', localStorage: [{ name: 'view', value: 'latex' }] }] } })

const AI_TEST = 'sets up the AI, cites by itself, shows the source, and does not ask again for small edits'
test.beforeEach(async ({ context }, { title }) => {
  await (title === AI_TEST ? withoutTour : withoutAi)(context)
})

const root = process.env.RA_TEST_ROOT!
const projectDir = join(root, 'My Paper')
const uploads = join(root, 'uploads')

const BIBTEX = `@article{someone, title={A Test Paper About Encoders}, author={Devlin, Jacob and Chang, Ming-Wei}, year={2019}}`

/** One page of real text, small enough to write by hand. */
function pdf(lines: string[]): string {
  const text = lines.map((l, i) => `${i ? '0 -18 Td ' : ''}(${l}) Tj`).join(' ')
  const stream = `BT /F1 12 Tf 60 720 Td ${text} ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  return `${out}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
}

test('create a project, add a PDF, cite it, export it and reopen it', async ({ page, context }) => {
  mkdirSync(uploads)
  const pdfPath = join(uploads, 'encoders.pdf')
  writeFileSync(pdfPath, pdf(['Zzyzx unpublished local note', 'The encoder reads the whole sentence at once.']))
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(`${m.text()} ${m.location().url}`))

  await page.goto('/')
  await page.screenshot({ path: 'test-results/start.png' })
  await page.getByLabel('New project').fill('My Paper')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByRole('heading', { name: 'My Paper' })).toBeVisible()

  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add PDFs' }).click()
  await (await chooser).setFiles(pdfPath)
  const details = page.getByRole('button', { name: /Add details|Check details/ })
  await expect(details).toBeVisible({ timeout: 45_000 })
  await details.click()
  await page.getByLabel('BibTeX').fill(BIBTEX)
  await page.getByRole('button', { name: /^(Save|Yes, use this)$/ }).click()
  await expect(page.getByText('Jacob Devlin and Ming-Wei Chang, 2019')).toBeVisible()

  const editor = page.locator('.cm-content')
  await editor.getByText('Introduction').click()
  await page.keyboard.press('End')
  await page.keyboard.type('\nEncoders read the whole sentence. @devlin')
  await expect(page.locator('.cm-tooltip-autocomplete')).toBeVisible()
  await page.waitForTimeout(150)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Home')
  await expect(editor.getByText('[Devlin 2019]')).toBeVisible()
  await page.screenshot({ path: 'test-results/workspace.png' })

  await page.getByRole('button', { name: /A Test Paper About Encoders/ }).first().click()
  await expect(page.locator('.viewer canvas').first()).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'test-results/viewer.png' })

  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.screenshot({ path: 'test-results/export.png' })
  await page.getByRole('button', { name: 'Word, IEEE style' }).click()
  await expect(page.getByText(/Exported a Word document/)).toBeVisible()
  expect(readFileSync(join(root, 'Exports', 'My Paper.docx')).subarray(0, 2).toString()).toBe('PK')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.getByRole('button', { name: 'For Overleaf' }).click()
  await expect(page.getByText(/Exported paper\.tex/)).toBeVisible()
  const exported = join(root, 'Exports', 'My Paper export')
  expect(readFileSync(join(exported, 'paper.tex'), 'utf8')).toMatch(/\\cite\{devlin2019\w+\}/)
  expect(readFileSync(join(exported, 'references.bib'), 'utf8')).toMatch(/@article\{devlin2019\w+,/)

  // Closing right after typing must not lose the last words.
  await editor.getByText('Introduction').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' LASTWORDS')
  await page.close({ runBeforeUnload: true })
  await expect.poll(() => readFileSync(join(projectDir, 'paper.tex'), 'utf8')).toContain('LASTWORDS')
  // The online lookup may fail, which the app allows for.
  expect(problems.filter((problem) => !problem.endsWith('/api/identify'))).toEqual([])

  const again = await context.newPage()
  await again.goto('/')
  await again.getByRole('button', { name: /My Paper/ }).click()
  await expect(again.locator('.cm-content').getByText('[Devlin 2019]')).toBeVisible()
})

test('import a draft, and refuse one that is not UTF-8', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('New project').fill('Imported')
  await page.getByRole('button', { name: 'Create' }).click()
  const choose = async (files: { name: string; mimeType: string; buffer: Buffer }[]) => {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Import draft' }).click()
    await (await chooser).setFiles(files)
  }
  await choose([{ name: 'old.tex', mimeType: 'text/plain', buffer: Buffer.from('Caf\u00e9', 'latin1') }])
  await expect(page.getByText('old.tex is not saved as UTF-8')).toBeVisible()
  await choose([
    { name: 'mine.tex', mimeType: 'text/plain', buffer: Buffer.from('Caf\u00e9 study \\cite{smith2020}. \\includegraphics{plot.png}') },
    { name: 'plot.png', mimeType: 'image/png', buffer: Buffer.from('\x89PNG', 'latin1') },
    { name: 'mine.bib', mimeType: 'text/plain', buffer: Buffer.from('@article{smith2020, title={Mine}}') }
  ])
  await expect(page.locator('.cm-content')).toContainText('Caf\u00e9 study')
  await expect(page.locator('.cm-content')).toContainText('[Mine]')
  await expect(page.getByText(/no \\bibliography command/)).toBeVisible()
  await expect(page.getByText(/Not imported: plot\.png\..*not in the project folder: plot\.png\./)).toBeVisible()
  expect(readFileSync(join(root, 'Imported', 'references.bib'), 'utf8')).toContain('@article{smith2020, title={Mine}}')
})

test('two tabs on one project never overwrite each other silently', async ({ page, context }) => {
  await page.goto('/')
  await page.getByLabel('New project').fill('Two Tabs')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.locator('.cm-content')).toBeVisible()
  const other = await context.newPage()
  await other.goto('/')
  await other.getByRole('button', { name: /Two Tabs/ }).click()
  const write = async (tab: typeof page, words: string) => {
    await tab.locator('.cm-content').getByText('Introduction').click()
    await tab.keyboard.press('End')
    await tab.keyboard.type(words)
  }
  const file = () => readFileSync(join(root, 'Two Tabs', 'paper.tex'), 'utf8')
  const backups = () => {
    const dir = join(root, 'Two Tabs', '.assistant', 'backups')
    return readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8'))
  }

  await write(other, ' SECOND')
  await expect.poll(file).toContain('SECOND')
  await write(page, ' FIRST')
  await expect(page.getByText(/changed in another tab/)).toBeVisible()
  expect(file()).not.toContain('FIRST')
  await page.getByRole('button', { name: 'Keep mine' }).click()
  await expect.poll(file).toContain('FIRST')
  expect(backups().some((text) => text.includes('SECOND'))).toBe(true)

  await write(other, ' THIRD')
  await other.getByRole('button', { name: 'Use the other version' }).click()
  await expect(other.locator('.cm-content')).toContainText('FIRST')
  expect(backups().some((text) => text.includes('THIRD'))).toBe(true)
  await write(other, ' FOURTH')
  await expect.poll(file).toContain('FOURTH')
})

test('a damaged PDF is listed and does not stop the others', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('New project').fill('Damaged')
  await page.getByRole('button', { name: 'Create' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add PDFs' }).click()
  await (await chooser).setFiles([
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a pdf') },
    { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not really a pdf') }
  ])
  await expect(page.getByText(/not added: notes\.txt.*broken\.pdf is damaged/)).toBeVisible()
  await expect(page.getByText('No readable text')).toBeVisible()
  // A PDF that was deleted outside the app gives a message, and the server goes on.
  renameSync(join(root, 'Damaged', 'papers', 'broken.pdf'), join(root, 'moved.pdf'))
  await page.getByRole('button', { name: /^broken/ }).click()
  await expect(page.getByRole('alert')).toContainText(/broken\.pdf|ENOENT/)
  renameSync(join(root, 'moved.pdf'), join(root, 'Damaged', 'papers', 'broken.pdf'))
  await page.getByRole('button', { name: 'Delete broken' }).click()
  await page.getByRole('button', { name: 'Keep it' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('No readable text')).toBeVisible()
  await page.getByRole('button', { name: 'Add details of broken' }).click()
  await page.getByRole('button', { name: 'Delete\u2026' }).click()
  await page.getByRole('button', { name: 'Keep it' }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Delete broken' }).click()
  await page.getByRole('button', { name: 'Delete paper' }).click()
  // Not toBeHidden, which fails at once while both the paper and its details are still open.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('No readable text')).toBeHidden()
})

test('a hundred PDFs are added, searched and listed while the user writes', async ({ page }) => {
  test.setTimeout(120_000)
  // Never the real databases, which would be asked a hundred times.
  await page.route('**/api/identify', (route) => {
    const [text] = route.request().postDataJSON()
    const title = /Study number \d+/.exec(text)![0]
    return route.fulfill({ json: { title, authors: ['Ada Example'], year: '2020', bibtex: `@misc{x, title={${title}}}`, confident: true } })
  })
  await page.goto('/')
  await page.getByLabel('New project').fill('Review')
  await page.getByRole('button', { name: 'Create' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add PDFs' }).click()
  await (await chooser).setFiles(
    Array.from({ length: 100 }, (_, i) => ({
      name: `${i}.pdf`, mimeType: 'application/pdf',
      buffer: Buffer.from(pdf([`Study number ${i}`, `This study measures how fast bananas ripen in ${i} warm rooms.`]))
    }))
  )
  await expect(page.getByRole('status').filter({ hasText: /Reading \d+ of 100/ })).toBeVisible({ timeout: 30_000 })
  await page.locator('.cm-content').getByText('Introduction').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' to bananas')
  const vectors = join(root, 'Review', '.assistant', 'vectors')
  await expect.poll(() => (existsSync(vectors) ? readdirSync(vectors) : []).filter((name) => name.endsWith('.bin')).length, { timeout: 90_000 }).toBe(100)
  await expect(page.getByText(/^(Reading|Preparing) \d+ of/)).toBeHidden()
  await expect(page.getByRole('button', { name: /^Details of/ })).toHaveCount(100)
  expect(readFileSync(join(root, 'Review', 'paper.tex'), 'utf8')).toContain('to bananas')
})

test(AI_TEST, async ({ page }) => {
  // Finds the passage about masking for the first sentence, and calls every other sentence unclear.
  const requests: { sentences: { text: string }[] }[] = []
  const model = (id: string, name: string) => ({
    id, name, pricing: { prompt: '0', completion: '0' }, architecture: { output_modalities: ['text'] }, supported_parameters: []
  })
  const lists: Record<string, unknown> = {
    '/v1/models': [model('nvidia/nemotron-3.5-super-vl:free', 'Nemotron'), model('test/backup:free', 'Backup Model')],
    '/v1/endpoints/zdr': [{ model_id: 'test/backup:free' }],
    '/v1/key': { free_model_daily_requests: { used: 2, limit: 1000 } }
  }
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(req.headers.authorization?.includes('wrong') ? 401 : 200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ data: lists[req.url!] }))
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const { sentences, library, draft } = JSON.parse(JSON.parse(body).messages[1].content)
    if (draft) {
      const points = [{ sentence: 1, kind: 'claim', advice: 'Which model is this?' }]
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ understood: draft, points }) } }] }))
    }
    const passages = library.flatMap((paper: { passages: object[] }) => paper.passages)
    requests.push({ sentences })
    const answers = sentences.map(({ id, text }: { id: number; text: string }) => {
      const known = text.includes('hides')
      return {
        id, unclear: known ? '' : 'It is not clear what this refers to.', needsCitation: known, reason: '', mentions: '',
        support: known ? 'strong' : 'none',
        passage: known ? passages.findIndex((p: { text: string }) => p.text.includes('mask some')) + 1 : 0,
        quote: known ? 'We mask some of the input tokens at random' : ''
      }
    })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ sentences: answers }) } }] }))
  })
  await new Promise<void>((resolve) => server.listen(5182, '127.0.0.1', resolve))

  await page.goto('/')
  await page.getByLabel('New project').fill('Automatic')
  await page.getByRole('button', { name: 'Create' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add PDFs' }).click()
  const text = ['Zxqv Notes', 'We mask some of the input tokens at random and then predict', 'those masked tokens from the words on both sides of them.']
  await (await chooser).setFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf(text), 'latin1') })
  await page.getByRole('button', { name: /^(Add|Check) details of/ }).click({ timeout: 40_000 })
  await page.getByLabel('BibTeX').fill(BIBTEX)
  await page.getByRole('button', { name: /^(Save|Yes, use this)$/ }).click()

  // Nothing is sent before the user has seen what is sent, and to whom.
  await page.getByRole('button', { name: 'Set up the AI' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('button', { name: /^API key/ }).click()
  await expect(settings).toContainText('Your key ends in -key and is in the .env file. OpenRouter accepts it: 1,000 free requests a day')
  await expect(settings.getByLabel('Most requests in a day')).toHaveValue('1000')
  await settings.getByRole('button', { name: 'Use another key' }).click()
  await settings.getByLabel('OpenRouter key').fill('sk-or-wrong-key')
  await settings.getByRole('button', { name: 'Add key' }).click()
  await expect(settings.getByRole('alert')).toContainText('did not accept this key')
  await settings.getByLabel('OpenRouter key').fill('sk-or-good-1234')
  await settings.getByRole('button', { name: 'Add key' }).click()
  await expect(settings).toContainText('Your key ends in 1234.')
  expect(await page.content()).not.toContain('sk-or-good')

  await settings.getByText('When it is busy').click()
  await settings.getByLabel('Search: When it is busy').fill('backup')
  await settings.getByRole('button', { name: /^Backup Model/ }).click()
  // No service offers Nemotron like this, so it cannot be saved.
  const save = settings.getByRole('button', { name: 'Save', exact: true })
  await settings.getByLabel('Only use services that do not keep my text').check()
  await expect(settings).toContainText('No service offers Nemotron without keeping your text.')
  await expect(save).toBeDisabled()
  await settings.getByLabel('Only use services that do not keep my text').uncheck()
  await expect(settings).toContainText('may keep your text, and may use it for training')
  await settings.getByRole('button', { name: 'Test', exact: true }).click()
  await expect(settings).toContainText('It works. Your key is accepted, and Nemotron answered')
  expect(requests.splice(0)).toMatchObject([{ sentences: [{ text: expect.stringContaining('Zorb') }] }])
  await page.screenshot({ path: 'test-results/settings.png' })
  await save.click()
  await expect(settings).toBeHidden()
  await expect(page.getByText('Checks while you write: on.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Set up the AI' })).toBeHidden()

  const file = () => readFileSync(join(root, 'Automatic', 'paper.tex'), 'utf8')
  const content = page.locator('.cm-content')
  await content.getByText('Introduction').click()
  await page.keyboard.press('End')
  await page.keyboard.type('\nThe model hides masked words at random. This changes it a lot.')
  // The citation is added once it cannot move the text being written. Undo then takes back the typing, not the citation.
  const review = page.getByRole('region', { name: 'Review' })
  await expect(review.getByText('This will be cited when you leave the paragraph.')).toBeVisible({ timeout: 15_000 })
  await expect(content).not.toContainText('[Devlin 2019]')
  await page.keyboard.press('Control+Home')
  await expect(content).toContainText('at random\u00a0[Devlin 2019].')
  await expect(content.locator('.review-cited')).toHaveText('\u00a0[Devlin 2019]')
  await page.keyboard.type('x')
  await page.keyboard.press('Control+z')
  await expect(content).toContainText('at random\u00a0[Devlin 2019].')
  await expect.poll(file).toContain('hides masked words at random~\\cite{devlin2019test}. This changes')
  expect(requests).toHaveLength(1)
  expect(requests[0].sentences).toHaveLength(2)

  await expect(review.getByText('Cited for you')).toBeVisible()
  await expect(review.getByText('page 1: We mask some of the input tokens at random')).toBeVisible()
  await expect(review.getByText('It is not clear what this refers to.')).toBeVisible()
  await content.getByText('[Devlin 2019]').hover()
  await expect(page.locator('.cite-card').getByText('notes.pdf, page 1')).toBeVisible()
  await page.locator('.cite-card').getByRole('button', { name: 'Keep' }).click()
  await expect(review.getByText('Cited for you')).toBeHidden()
  await review.getByRole('button', { name: 'Ignore' }).click()
  await expect(review.getByText('Unclear')).toBeHidden()

  // Punctuation, spacing and capitals do not need another check. A changed word does.
  await content.getByText('This changes it a lot').click()
  // The first press goes to the end of the row, since the line is wrapped.
  await page.keyboard.press('End')
  await page.keyboard.press('End')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('!')
  await page.waitForTimeout(4000)
  expect(requests).toHaveLength(1)
  await page.keyboard.press('Backspace')
  await page.keyboard.type(' now.')
  await expect.poll(() => requests.length, { timeout: 10_000 }).toBe(2)
  expect(requests[1].sentences.map((s) => s.text)).toEqual(['This changes it a lot now.'])

  // Advice on the whole draft.
  await page.getByRole('button', { name: 'Analyze' }).click()
  const advice = page.getByRole('region', { name: 'Advice' })
  await expect(advice).toContainText('# Introduction [1] The model hides masked words at random. [cited]')
  await expect(advice.getByText('Which model is this?')).toBeVisible()
  await page.screenshot({ path: 'test-results/advice.png' })
  await advice.getByRole('button', { name: 'Done' }).click()
  await expect(advice.getByText('Which model is this?')).toBeHidden()

  // Undoing a sentence takes along the citation it was given, and leaves the others.
  await content.getByText('bibliographystyle').click()
  await page.keyboard.press('Home')
  await page.keyboard.type('\nEvery model hides masked words.\n')
  await page.keyboard.press('ArrowLeft')
  const waiting = review.getByText('This will be cited when you leave the paragraph.')
  await expect(waiting).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Control+Home')
  await expect(content).toContainText('Every model hides masked words\u00a0[Devlin 2019].')
  for (let i = 0; i < 9 && (await content.innerText()).includes('Every model'); i++) await page.keyboard.press('Control+z')
  await page.waitForTimeout(1500)
  await expect(content.getByText('Devlin 2019')).toHaveCount(1)
  expect(file().match(/\\cite\{/g)).toHaveLength(1)
  expect(file()).toContain('at random~\\cite{devlin2019test}. This changes it a lot now.')

  // A click on a button for a waiting citation does what the button says, although it takes the focus from the editor.
  await content.getByText('bibliographystyle').click()
  await page.keyboard.press('Home')
  await page.keyboard.type('\nNo model hides masked words.\n')
  await page.keyboard.press('ArrowLeft')
  await expect(waiting).toBeVisible({ timeout: 15_000 })
  await review.getByRole('button', { name: 'Ignore' }).last().click({ delay: 150 })
  await expect(waiting).toBeHidden()
  await page.keyboard.press('Control+Home')
  await page.waitForTimeout(500)
  await expect(content).toContainText('No model hides masked words.')

  // Clicking the citation opens the page with the quote marked, and the card does not stay in front of it.
  await content.getByText('Devlin 2019').hover()
  await expect(page.locator('.cite-card').first()).toBeVisible()
  await content.getByText('Devlin 2019').click()
  await expect(page.locator('.cite-card')).toHaveCount(0)
  await expect(page.locator('.viewer canvas').first()).toBeVisible()
  await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get('pdf-passage') ?? [])].join(''))).toContain('mask some')
  server.closeAllConnections()
  server.close()
})

test('marks spelling and grammar on this computer, fixes a word, and remembers the dictionary', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('New project').fill('Language')
  await page.getByRole('button', { name: 'Create' }).click()
  await page.getByRole('button', { name: 'Review', exact: true }).click()
  await page.getByLabel('Spelling and grammar').selectOption('American English')
  const content = page.locator('.cm-content')
  await content.getByText('Introduction').click()
  await page.keyboard.press('End')
  await page.keyboard.type('\nWe analyse teh \\emph{color} of wav2vec with a zorbifier~\\cite{none}. It is an useful idea.')
  await page.waitForTimeout(700)
  await page.getByLabel('Spelling and grammar').selectOption('British English')
  const marks = content.locator('.language-mark')
  await expect(marks).toHaveText(['teh', 'color', 'zorbifier', 'an'], { timeout: 30_000 })
  await page.screenshot({ path: 'test-results/language.png' })

  await marks.first().hover()
  await page.locator('.cite-card').getByRole('button', { name: 'the', exact: true }).click()
  await expect(content).toContainText('We analyse the')
  await expect(marks).toHaveText(['color', 'zorbifier', 'an'])
  await marks.nth(1).hover()
  await page.locator('.cite-card').getByRole('button', { name: 'Add to dictionary' }).click()
  await expect(marks).toHaveText(['color', 'an'])
  // With the keyboard alone.
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('F8')
  await expect(page.locator('.cite-card')).toContainText('“color”')
  await page.keyboard.press('Escape')
  await page.keyboard.press('F8')
  await expect(page.locator('.cite-card')).toContainText('Grammar')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cite-card')).toBeHidden()

  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  // The project stays open.
  await page.reload()
  await expect(marks).toHaveText(['color', 'an'], { timeout: 30_000 })
  await page.getByRole('button', { name: 'Review', exact: true }).click()
  await page.getByLabel('Spelling and grammar').selectOption('Off')
  await expect(marks).toHaveCount(0)
})

test('other websites cannot use the local server, and the key file is not served', async ({ request }) => {
  const blocked = [
    await request.post('/api/recentProjects', { data: '[]' }),
    await request.post('/api/recentProjects', { data: '[]', headers: { 'X-Research-Assistant': '1', Origin: 'https://example.com' } })
  ]
  expect(blocked.map((r) => r.status())).toEqual([403, 403])
  const outside = await request.post('/api/openProject', {
    data: JSON.stringify(['C:\\Windows']),
    headers: { 'X-Research-Assistant': '1' }
  })
  expect(outside.status()).toBe(400)
  // An address that cannot be read, sent as another website could, does not stop the server.
  const status = await new Promise((resolve) => {
    http.get('http://127.0.0.1:5181/api//', (res) => resolve(res.statusCode)).on('error', () => resolve('closed'))
  })
  expect(status).toBe('closed')
  expect((await request.get('/')).status()).toBe(200)

  const envFile = join(process.cwd(), '.env').replaceAll('\\', '/')
  for (const url of [`/@fs/${envFile}`, `/@fs/${envFile}?raw`, '/../../.env']) {
    expect(await (await request.get(url)).text()).not.toContain('OPENROUTER_API_KEY')
  }
})
