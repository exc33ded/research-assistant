import { expect, type Page, test } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withoutAi, withoutTour } from './withoutAi'

const root = process.env.RA_TEST_ROOT!
const DARK = 'rgb(26, 24, 24)'
const LIGHT = 'rgb(255, 255, 255)'

async function open(page: Page, name: string, body: string) {
  mkdirSync(join(root, name))
  writeFileSync(join(root, name, 'paper.tex'), `\\documentclass{article}\n\\title{${name}}\n\\begin{document}\n\\maketitle\n\n${body}\n\n\\end{document}\n`)
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

test('light and dark follow the computer until the user chooses, and are remembered', async ({ page, context }) => {
  await withoutAi(context)
  await page.emulateMedia({ colorScheme: 'light' })
  await open(page, 'Colours', 'One sentence is enough here.')
  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  expect(await background()).toBe(LIGHT)
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await background()).toBe(DARK)

  await page.getByRole('button', { name: 'Light mode' }).click()
  expect(await background()).toBe(LIGHT)
  await page.reload()
  expect(await background()).toBe(LIGHT)

  // The start screen has the same settings.
  await page.getByRole('button', { name: '← All projects' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings.getByRole('link', { name: 'Read more on GitHub' })).toHaveAttribute('href', 'https://github.com/exc33ded/research-assistant#license')
  await settings.getByRole('button', { name: 'Writing' }).click()
  await settings.getByRole('radio', { name: 'Same as this computer' }).check()
  const accent = () => page.evaluate(() => getComputedStyle(document.querySelector('.settings .primary')!).backgroundColor)
  await settings.getByRole('radio', { name: 'Blue' }).check()
  await expect.poll(accent).toBe('rgb(156, 196, 236)')
  await settings.getByRole('radio', { name: 'Wine red' }).check()
  await expect.poll(accent).toBe('rgb(234, 169, 177)')
  expect(await background()).toBe(DARK)
  await settings.getByLabel(/^Text size/).fill('24')
  await settings.getByRole('button', { name: 'Done' }).click()
  await expect(settings).toBeHidden()
  await page.getByRole('button', { name: /^Colours/ }).click()
  await expect(page.locator('.cm-content')).toHaveCSS('font-size', '24px')
})

test('focus mode shows only the draft, keeps the line in the middle, and changes nothing in it', async ({ page, context }) => {
  await withoutAi(context)
  const paragraphs = Array.from({ length: 40 }, (_, i) => `Teh paragraph with number ${i} is here.`)
  await open(page, 'Quiet', paragraphs.join('\n\n'))
  const draft = page.locator('.cm-content')
  const mark = draft.locator('.language-mark').first()
  await expect(mark).toHaveCSS('text-decoration-line', 'underline', { timeout: 15_000 })

  await draft.getByText('number 3 is').click()
  await page.getByRole('button', { name: 'Focus', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Export' })).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Papers' })).toBeHidden()
  await expect(mark).toHaveCSS('text-decoration-line', 'none')
  const line = (number: number) => draft.locator('.cm-line', { hasText: `number ${number} is` })
  await expect(line(3)).toHaveCSS('opacity', '1')
  await expect(line(4)).toHaveCSS('opacity', '0.35')

  // The keyboard is in the draft already.
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await page.keyboard.type(' Written in peace.')
  const written = draft.locator('.being-written')
  await expect(written).toContainText('Written in peace.')
  await expect.poll(async () => Math.abs((await written.boundingBox())!.y - 430)).toBeLessThan(80)

  // With a selection, everything can be read.
  await page.keyboard.press('Shift+Home')
  await expect(line(4)).toHaveCSS('opacity', '1')
  await page.keyboard.press('End')

  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Export' })).toBeVisible()
  await expect(mark).toHaveCSS('text-decoration-line', 'underline')
  await expect(line(4)).toHaveCSS('opacity', '1')
  const saved = () => readFileSync(join(root, 'Quiet', 'paper.tex'), 'utf8')
  await expect.poll(saved).toContain('Written in peace.')
  expect(saved().replace(' Written in peace.', '')).toContain(`\\maketitle\n\n${paragraphs.join('\n\n')}\n\n\\end{document}\n`)
})

test('the outline goes to a heading', async ({ page, context }) => {
  await withoutAi(context)
  const text = Array.from({ length: 25 }, () => 'A paragraph that fills the page.').join('\n\n')
  await open(page, 'Long One', `\\section{First \\& foremost}\n\n${text}\n\n\\subsection{Small part}\n\n${text}\n\n\\section{Last}\n\n${text}`)
  const outline = page.getByRole('navigation', { name: 'Outline' })
  await expect(outline.getByRole('button')).toHaveText(['First & foremost', 'Small part', 'Last'])
  await outline.getByRole('button', { name: 'Last' }).click()
  await expect(page.locator('.cm-line', { hasText: /Last$/ })).toBeInViewport()
  await page.keyboard.type('At ')
  await expect(outline.getByRole('button')).toHaveText(['First & foremost', 'Small part', 'At Last'])
})

test('the models inside OpenCode are separated by service, each with a tag', async ({ page, context }) => {
  await withoutAi(context, false)
  const model = (provider: string, n: number, more = {}) => ({
    id: `${provider}/${n}`, name: `Model ${n}`, provider, free: false, cost: n, noRetention: false, structured: true, reasoning: false, efforts: [], ...more
  })
  const models = [
    model('OpenCode', 1, { name: 'DeepSeek Free', free: true, cost: 0 }),
    ...Array.from({ length: 70 }, (_, n) => model('OpenRouter', n)), model('NVIDIA', 1), model('NVIDIA', 2)
  ]
  await context.route('**/api/aiProgram', (route) =>
    route.fulfill({ json: route.request().postDataJSON()[0] === 'opencode' ? { state: 'ready', text: '', models } : { state: 'missing', text: '', models: [] } })
  )
  await open(page, 'Services', 'One sentence is enough here.')
  await page.getByRole('button', { name: 'Set up the AI' }).click()
  const cli = page.getByRole('dialog', { name: 'Settings' }).getByRole('region', { name: 'CLI' })
  await cli.getByRole('button', { name: /^CLI/ }).click()
  await cli.getByRole('radio', { name: /OpenCode/ }).check()
  const picker = cli.locator('.picker')
  await picker.locator('summary').click()
  await expect(picker.locator('.provider')).toHaveText(['OpenCode 1', 'OpenRouter 70', 'NVIDIA 2'])
  await expect(picker.getByRole('button', { name: /^DeepSeek Free OpenCode Free/ })).toBeVisible()
  await expect(picker.locator('.tag')).toHaveCount(1 + 5 + 2)
  await picker.getByRole('button', { name: 'Show all 70 of OpenRouter' }).click()
  await expect(picker.locator('.provider')).toHaveText(['OpenRouter 70'])
  await expect(picker.getByText('10 more. Type a name')).toBeVisible()
  await picker.getByRole('searchbox').fill('model 69')
  await expect(picker.locator('.tag')).toHaveCount(1)
  await picker.getByRole('searchbox').fill('')
  await picker.getByRole('group', { name: 'Show models of' }).getByRole('button', { name: 'NVIDIA' }).click()
  await picker.getByRole('button', { name: /^Model 2/ }).click()
  await expect(picker.locator('summary')).toContainText('Model 2 · NVIDIA')
})

test('CLI and API key are two windows, and the AI can be switched while writing', async ({ page, context }) => {
  await withoutAi(context, false)
  const model = (id: string, name: string, efforts: string[]) => ({ id, name, efforts, free: false, cost: 0, noRetention: false, structured: true, reasoning: true })
  let isInstalled = false
  await context.route('**/api/aiProgram', (route) => {
    const [program] = route.request().postDataJSON()
    const isHere = program === 'claude' && isInstalled
    return route.fulfill({
      json: { state: isHere ? 'ready' : 'missing', text: '', models: isHere ? [model('sonnet', 'Claude Sonnet', ['low', 'medium', 'high', 'max'])] : [] }
    })
  })
  await context.route('**/api/aiModels', (route) => {
    const [service] = route.request().postDataJSON()
    return route.fulfill({ json: service === 'deepseek' ? [model('flash', 'DeepSeek Flash', ['low', 'high']), model('new', 'DeepSeek New', [])] : [] })
  })
  const saved: any[] = []
  const choices: any[] = []
  const status = () => ({
    keys: [{ service: 'deepseek', address: '', from: 'app', end: '4321' }], choices, isSetUp: choices.length > 0, isReady: choices.length > 0,
    settings: saved.at(-1), usedToday: 0, pausedUntil: 0
  })
  await context.route('**/api/saveAiSettings', async (route) => {
    const [settings] = route.request().postDataJSON()
    saved.push(settings)
    choices.splice(0, choices.length, settings, ...choices.filter(({ service }) => service !== settings.service))
    await context.unroute('**/api/aiStatus')
    await context.route('**/api/aiStatus', (route) => route.fulfill({ json: status() }))
    return route.fulfill({ json: status() })
  })
  await open(page, 'Two Windows', 'One sentence is enough here.')
  await page.getByRole('button', { name: 'Set up the AI' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const cli = settings.getByRole('region', { name: 'CLI' })
  const api = settings.getByRole('region', { name: 'API key' })
  const save = settings.getByRole('button', { name: 'Save', exact: true })
  const widths = async () => [(await cli.boundingBox())!.width, (await api.boundingBox())!.width]

  // Half and half, until the user chooses.
  const [left, right] = await widths()
  expect(Math.abs(left - right)).toBeLessThan(2)
  await expect(save).toBeDisabled()
  await cli.getByRole('button', { name: /^CLI/ }).click()
  await expect.poll(async () => (await widths())[1]).toBeLessThan(60)
  await expect(cli.getByRole('heading', { name: 'CLI' })).toBeFocused()

  // Nothing is installed.
  await expect(cli.getByText('Not installed.')).toHaveCount(3)
  await expect(cli.getByRole('radio', { name: /Claude Code/ })).toBeDisabled()
  await cli.getByRole('button', { name: 'Use an API key instead' }).click()
  await expect.poll(async () => (await widths())[0]).toBeLessThan(60)
  await expect(api.getByLabel('OpenRouter key')).toBeVisible()
  isInstalled = true
  await cli.getByRole('button', { name: 'CLI' }).click()
  await cli.getByRole('radio', { name: /Claude Code/ }).check()
  await expect(cli).toContainText('Installed and signed in')
  await expect(cli.locator('.picker')).toContainText('Claude Sonnet')
  await expect(cli).toContainText('Your text goes to Anthropic')
  await expect(cli.getByLabel('Thinking for checks')).toHaveValue('low')
  await expect(cli.getByLabel('Thinking for checks').getByRole('option')).toHaveText(['Default', 'Low', 'Medium', 'High', 'Max'])
  await expect(cli.getByLabel('Thinking for Analyze')).toHaveValue('medium')
  await save.click()
  await expect(settings).toBeHidden()
  expect(saved).toMatchObject([{ service: 'claude', model: 'sonnet', effort: 'low', adviceEffort: 'medium' }])

  // The other window, with another service.
  const review = page.getByRole('region', { name: 'Review' })
  const current = review.locator('.ai-switch .opens')
  await expect(current).toHaveText('AI Claude Sonnet · LowClaude Code')
  await current.click()
  await page.getByRole('button', { name: 'AI settings' }).click()
  await api.getByRole('button', { name: 'API key' }).click()
  await api.getByRole('combobox', { name: 'Service' }).selectOption('DeepSeek')
  await expect(api).toContainText('Your key ends in 4321')
  await expect(save).toBeDisabled()
  await api.locator('.picker summary').click()
  await api.getByRole('button', { name: /^DeepSeek New/ }).click()
  await expect(api).toContainText('This model has no levels of thinking to choose from.')
  await api.locator('.picker summary').click()
  await api.getByRole('button', { name: /^DeepSeek Flash/ }).click()
  await expect(api.getByLabel('Thinking for checks').getByRole('option')).toHaveText(['Default', 'Low', 'High'])
  await save.click()
  await expect(current).toContainText('DeepSeek Flash · Low')

  // Back again, without the settings.
  await current.click()
  await page.getByLabel('Thinking for checks').selectOption('High')
  await expect(current).toContainText('DeepSeek Flash · High')
  await page.getByRole('button', { name: /^Claude Sonnet/ }).click()
  await expect(current).toContainText('Claude Sonnet · Low')
  expect(saved.at(-1)).toMatchObject({ service: 'claude', model: 'sonnet', effort: 'low' })
})

test('Ollama takes the name of any model, and needs no key', async ({ page, context }) => {
  await withoutAi(context, false)
  await context.route('**/api/aiModels', (route) => route.fulfill({
    json: [{ id: 'qwen3:4b', name: 'qwen3:4b', efforts: undefined, free: false, cost: 0, noRetention: false, structured: false, reasoning: false }]
  }))
  let saved: any
  await context.route('**/api/saveAiSettings', (route) => {
    saved = route.request().postDataJSON()[0]
    return route.fulfill({ json: { keys: [], choices: [saved], isSetUp: true, isReady: true, settings: saved, usedToday: 0, pausedUntil: 0 } })
  })
  await open(page, 'Own Model', 'One sentence is enough here.')
  await page.getByRole('button', { name: 'Set up the AI' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('button', { name: /^API key/ }).click()
  await settings.getByRole('combobox', { name: 'Service' }).selectOption('Ollama (on this computer)')
  await expect(settings.getByRole('heading', { name: 'Key', exact: true })).toBeHidden()
  await expect(settings.locator('#ollama-models option')).toHaveAttribute('value', 'qwen3:4b')
  const save = settings.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeDisabled()
  await settings.getByLabel('Name of the model').fill('my-own-model')
  await expect(settings.getByRole('button', { name: 'Test' })).toBeEnabled()
  await expect(settings).toContainText('Your text goes to Ollama on this computer')
  await settings.screenshot({ path: 'test-results/ollama.png' })
  await save.click()
  await expect(settings).toBeHidden()
  expect(saved).toMatchObject({ service: 'ollama', model: 'my-own-model', modelName: 'my-own-model' })
})

test('an open draft shows the AI that was chosen in another tab', async ({ page, context }) => {
  await withoutTour(context)
  let modelName = 'Old Model'
  await context.route('**/api/aiStatus', (route) => {
    const settings = { service: 'claude', address: '', model: modelName, modelName, effort: '', adviceEffort: '', backup: '', noRetention: false, auto: false, dailyLimit: 50 }
    return route.fulfill({ json: { keys: [], choices: [settings], isSetUp: true, isReady: true, usedToday: 0, pausedUntil: 0, settings } })
  })
  await open(page, 'Other Tab', 'One sentence is enough here.')
  await page.getByRole('button', { name: /^Review/ }).click()
  await expect(page.getByTitle('Choose the AI')).toContainText('Old Model')
  modelName = 'New Model'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByTitle('Choose the AI')).toContainText('New Model')
})

test('says that the AI is not set up, and opens its settings instead of failing', async ({ page, context }) => {
  await withoutAi(context, false)
  await open(page, 'No Key', 'One sentence is enough here.')
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await page.getByRole('button', { name: 'Analyze' }).click()
  await expect(settings.getByLabel('OpenRouter key')).toBeHidden()
  await settings.getByRole('button', { name: /^API key/ }).click()
  await expect(settings.getByLabel('OpenRouter key')).toBeVisible()
  await expect(settings.getByRole('region', { name: 'API key' }).getByRole('button', { name: 'Test' })).toBeDisabled()
  await settings.getByRole('button', { name: 'Cancel' }).click()

  const hint = page.getByText('Set up an AI to get citations')
  await expect(hint).toBeVisible()
  await page.getByRole('button', { name: 'Do not show this again' }).click()
  await expect(hint).toBeHidden()
  await page.reload()
  await expect(page.locator('.cm-content')).toContainText('One sentence')
  await expect(hint).toBeHidden()
})

test('a sign after a sentence opens a card that can be reached, and a list explains every mark', async ({ page, context }) => {
  const settings = {
    service: 'openrouter', address: '', model: 'a/b', modelName: '', effort: '', adviceEffort: '', auto: true, backup: '', noRetention: false, dailyLimit: 9
  }
  await withoutTour(context)
  await context.route('**/api/aiStatus', (route) =>
    route.fulfill({ json: { keys: [], choices: [settings], isSetUp: true, isReady: true, settings, usedToday: 0, pausedUntil: 0 } })
  )
  const results = [
    { unclear: '', needsCitation: true, reason: 'Say who found this.', mentions: '', support: 'none' },
    { unclear: 'Which work is this?', needsCitation: true, reason: 'This needs a source.', mentions: '', support: 'none' },
    { unclear: '', needsCitation: false, reason: '', mentions: '', support: 'none' }
  ]
  await context.route('**/api/checkSentences', (route) => route.fulfill({ json: results }))
  const first = 'Models of this kind are now used in most of the products that people open each day at home and at work.'
  const second = 'And the work is done for smaller weights and for gravitation in a way that saves a lot of memory while training.'
  await open(page, 'Signs', `${first} ${second} We like short sentences.`)
  const draft = page.locator('.cm-content')
  const citation = draft.getByRole('button', { name: 'Citation needed' })
  const warning = draft.getByRole('button', { name: 'Unclear' })
  await expect(citation).toHaveCount(2, { timeout: 15_000 })
  await expect(warning).toHaveCount(1)
  const card = page.locator('.cite-card')

  // The text itself opens nothing.
  await draft.getByText('gravitation').hover()
  await page.waitForTimeout(700)
  await expect(card).toHaveCount(0)

  // Each sign is about one thing. The way to the far corner of its card leads over the other sentences.
  await warning.hover()
  await expect(card).toContainText('Which work is this?')
  await expect(card).not.toContainText('This needs a source.')
  await expect(page.locator('.review-open')).toHaveText(second)
  const box = (await card.boundingBox())!
  await page.mouse.move(box.x + 30, box.y + box.height + 30, { steps: 5 })
  await page.mouse.move(box.x + 30, box.y + 12, { steps: 10 })
  await page.waitForTimeout(700)
  await expect(card).toBeVisible()
  await page.screenshot({ path: 'test-results/signs.png' })
  await page.mouse.move(5, 700)
  await expect(card).toHaveCount(0)

  // After a click it stays, wherever the pointer goes, until Escape or a click somewhere else.
  await citation.first().click()
  await page.mouse.move(5, 700, { steps: 5 })
  await warning.hover()
  await page.waitForTimeout(700)
  await expect(card).toContainText('Say who found this.')
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  await citation.first().click()
  await draft.getByText('We like short').click()
  await expect(card).toHaveCount(0)
  await citation.first().click()
  await card.getByRole('button', { name: 'Ignore' }).click()
  await expect(card).toHaveCount(0)
  await expect(citation).toHaveCount(1)
  await expect(warning).toHaveCount(1)

  await page.getByRole('button', { name: 'What the marks mean' }).click()
  const legend = page.getByRole('group', { name: 'What the marks mean' })
  await expect(legend.locator('dt')).toHaveCount(5)
  await page.screenshot({ path: 'test-results/legend.png' })
  await page.keyboard.press('Escape')
  await expect(legend).toBeHidden()

  await page.getByRole('button', { name: 'Focus', exact: true }).click()
  await expect(citation).toBeHidden()
})

test('a project has its own address, Back saves the draft first, and the side bar can be made small', async ({ page, context }) => {
  await withoutAi(context)
  const name = 'Über & Co 100%'
  await open(page, name, 'One sentence is enough here.')
  const file = () => readFileSync(join(root, name, 'paper.tex'), 'utf8')
  const draft = page.locator('.cm-content')
  expect(new URL(page.url()).hash).toBe(`#/${encodeURIComponent(name)}`)

  await page.reload()
  await expect(draft).toContainText('One sentence')

  // At once, before the draft is saved by itself.
  await draft.getByText('One sentence').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' The last words.')
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Your projects' })).toBeVisible()
  expect(file()).toContain('The last words.')
  await page.goForward()
  await expect(draft).toContainText('The last words.')

  // When it cannot be saved, the draft stays open.
  await page.route('**/api/saveTex', (route) => route.abort())
  await draft.getByText('One sentence').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Not lost.')
  await page.goBack()
  await expect(page.getByRole('alert')).toContainText('local server is not running')
  await expect(draft).toContainText('Not lost.')
  await expect.poll(() => new URL(page.url()).hash).toBe(`#/${encodeURIComponent(name)}`)
  await page.unroute('**/api/saveTex')
  await page.keyboard.type(' Really.')
  await expect.poll(file).toContain('Not lost. Really.')

  // The draft gets the room, also after a refresh.
  const width = async () => (await page.getByRole('region', { name: 'Draft' }).boundingBox())!.width
  const before = await width()
  const toggle = page.getByRole('button', { name: 'Side bar' })
  const title = page.getByRole('heading', { name, exact: true })
  await toggle.click()
  await expect(title).toBeHidden()
  expect(await width()).toBeGreaterThan(before + 190)
  await page.reload()
  await expect(draft).toContainText('The last words.')
  await expect(title).toBeHidden()

  // Everything can still be reached, and each icon has its word.
  const bar = page.getByRole('complementary', { name: 'Papers' })
  await expect(bar.getByRole('button')).toHaveText(['Open', 'Projects', 'Papers', 'Add PDFs', 'Import', 'Settings', /^(Dark|Light)$/])
  expect(await bar.getByRole('button').evaluateAll((all) => all.filter((b) => !b.querySelector('svg') || b.scrollWidth > b.clientWidth).length)).toBe(0)
  await bar.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('dialog', { name: 'Settings' }).press('Escape')
  const chooser = page.waitForEvent('filechooser')
  await bar.getByRole('button', { name: 'Add PDFs' }).click()
  await chooser
  await bar.getByRole('button', { name: 'Papers' }).click()
  await expect(title).toBeVisible()
  expect(await width()).toBe(before)

  await toggle.click()
  await bar.getByRole('button', { name: 'Projects' }).click()
  await expect(page.getByRole('heading', { name: 'Your projects' })).toBeVisible()
  expect(new URL(page.url()).hash).toBe('')
  await page.goto('/#/Nothing here')
  await expect(page.getByRole('alert')).toContainText('There is no project called “Nothing here”.')
})
