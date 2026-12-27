import { expect, type Page, test } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withoutAi } from './withoutAi'

const root = process.env.RA_TEST_ROOT!

test.beforeEach(({ context }) => withoutAi(context))

test('write a paper without seeing LaTeX', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(`${m.text()} ${m.location().url}`))
  const saved = () => readFileSync(join(root, 'Plain Paper', 'paper.tex'), 'utf8')
  const body = () => saved().split('\\maketitle')[1].split('\\bibliographystyle')[0].trim()

  await page.goto('/')
  await page.getByLabel('New project').fill('Plain Paper')
  await page.getByRole('button', { name: 'Create' }).click()
  const draft = page.locator('.cm-content')
  await expect(draft.locator('.tv-title')).toHaveText('Plain Paper')
  await expect(draft).not.toContainText('\\')

  // The title, then the authors, then the empty line below the heading.
  await draft.locator('.tv-title').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' & More')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Ada Example')
  await expect(draft.locator('.tv-author')).toHaveText('Ada Example')
  await draft.locator('.cm-line').nth(3).click()
  await page.keyboard.type('We gain 5% & more_or_less win. This is ')
  await page.keyboard.press('Control+b')
  await expect(page.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.type('bold')
  await page.keyboard.press('Control+b')
  await page.keyboard.type(' text.')
  await page.keyboard.press('Enter')
  await page.keyboard.type('First')
  await page.getByRole('button', { name: 'Bulleted list' }).click()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Second')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Method')
  await page.getByLabel('Paragraph style').selectOption('subsection')
  await expect(draft.locator('.tv-subsection')).toHaveText('1.1Method')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Here ')
  await expect(draft).not.toContainText('\\')

  // A formula, typed the way it is said.
  await page.getByRole('button', { name: 'Formula', exact: true }).click()
  const field = page.locator('math-field')
  await expect(field).toBeFocused()
  await page.keyboard.type('x^2')
  await page.screenshot({ path: 'test-results/formula.png' })
  await page.locator('.formula-dialog').getByRole('button', { name: 'Insert' }).click()
  await page.keyboard.type(' holds.')
  await expect(draft.locator('.tv-formula')).toBeVisible()
  await page.screenshot({ path: 'test-results/text-view.png' })
  const written = [
    '\\section{Introduction}',
    'We gain 5\\% \\& more\\_or\\_less win. This is \\textbf{bold} text.',
    '\\begin{itemize}\n\\item First\n\\item Second\n\\end{itemize}',
    '\\subsection{Method}',
    'Here $x^2$ holds.'
  ].join('\n\n')
  await expect.poll(body).toBe(written)
  expect(saved()).toContain('\\title{Plain Paper \\& More}\n\\author{Ada Example}')

  // Changing the formula.
  await draft.locator('.tv-formula').click()
  await expect(field).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type('+1')
  await page.keyboard.press('Enter')
  await expect.poll(body).toContain('$x^2+1$')

  // The other view shows the same draft at the same place, and undo goes on.
  await page.getByRole('button', { name: 'LaTeX', exact: true }).click()
  await expect(draft).toContainText('\\subsection{Method}')
  await page.keyboard.press('Control+z')
  await expect(draft).toContainText('Here $x^2$ holds.')
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await expect(draft).not.toContainText('\\')
  await expect.poll(body).toBe(written)

  // The small letters at the start of list items are fine, and a mistake in one is still marked.
  await draft.getByText('Second').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('an encoder that reads teh whole sentence, and')
  await draft.locator('.tv-title').click()
  await page.getByRole('button', { name: 'Review', exact: true }).click()
  await page.getByLabel('Spelling and grammar').selectOption('American English')
  await expect(draft.locator('.tv-list .language-mark')).toHaveText(['teh'], { timeout: 30_000 })
  await page.getByLabel('Spelling and grammar').selectOption('Off')
  await page.getByRole('button', { name: 'Close review' }).click()

  // Other programs get the text. The app itself keeps the formatting.
  await draft.getByText('We gain').click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.keyboard.press('Control+c')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('We gain 5% & more_or_less win. This is bold text.')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+v')
  await expect.poll(() => body().split('\\textbf{bold}').length).toBe(3)

  // The choice is kept.
  await page.getByRole('button', { name: 'LaTeX', exact: true }).click()
  await page.reload()
  await expect(draft).toContainText('\\section{Introduction}')
  expect(problems).toEqual([])
})

test('the arrow keys and the mouse in a paper with everything', async ({ page }) => {
  const rich = readFileSync('tests/samples/rich.tex', 'utf8')
  mkdirSync(join(root, 'Rich Paper'))
  writeFileSync(join(root, 'Rich Paper', 'paper.tex'), rich)
  await page.goto('/')
  await page.getByRole('button', { name: /Rich Paper/ }).first().click()
  const draft = page.locator('.cm-content')
  await expect(draft.locator('.tv-title')).toBeVisible()

  // Down through the whole paper, one line at a time, and up again.
  await draft.locator('.tv-title').click()
  const line = () => page.evaluate(() => getSelection()!.anchorNode!.parentElement!.closest('.cm-line, .cm-content')!.textContent)
  // About 50 presses reach the end. A slow computer needs one or two more, and extra ones do no harm.
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowDown')
  expect(await line()).toContain('of the same paragraph.')
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowUp')
  expect(await line()).toContain('Attention Models for Translation')

  // A table opens at its place in the LaTeX.
  await page.keyboard.press('Control+End')
  await draft.getByRole('button', { name: 'Edit in LaTeX' }).last().scrollIntoViewIfNeeded()
  await draft.getByRole('button', { name: 'Edit in LaTeX' }).last().click()
  await expect(draft).toContainText('\\begin{verbatim}')
  // Looking around changes nothing.
  expect(readFileSync(join(root, 'Rich Paper', 'paper.tex'), 'utf8')).toBe(rich)
})

async function open(page: Page, name: string, body: string) {
  mkdirSync(join(root, name))
  writeFileSync(join(root, name, 'paper.tex'), `\\documentclass{article}\n\\title{${name}}\n\\author{Ada}\n\\begin{document}\n\\maketitle\n\n${body}\n\n\\end{document}\n`)
  await page.goto('/')
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await expect(page.locator('.tv-title')).toBeVisible()
  return () => readFileSync(join(root, name, 'paper.tex'), 'utf8').split('\\maketitle')[1].split('\\end{document}')[0].trim()
}

test('images, tables, references, footnotes and links without LaTeX', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const body = await open(page, 'Insert Paper', 'The adapter helps.')
  const draft = page.locator('.cm-content')
  const insert = async (item: RegExp) => {
    await page.getByRole('button', { name: 'Insert', exact: true }).click()
    await page.locator('#insert-menu').getByRole('button', { name: item }).click()
  }
  const dialog = page.getByRole('dialog')
  await draft.getByText('The adapter helps.').click()
  await page.keyboard.press('End')

  await insert(/^Image/)
  await page.getByLabel('Image file').setInputFiles('tests/samples/figures/bars.png')
  await expect(dialog.locator('img')).toBeVisible()
  await dialog.getByRole('button', { name: 'Insert' }).click()
  // The cursor is in the caption.
  await page.keyboard.type('Scores & hours.')
  await expect(draft.locator('.tv-caption')).toHaveText('Figure 1: Scores & hours.')
  await page.keyboard.press('Enter')

  await insert(/^Table Type/)
  await page.evaluate(() => navigator.clipboard.writeText('Model\tBLEU\nBase\t27.3\nAdapter\t28.4\n'))
  await expect(dialog.getByLabel('Row 1, column 1')).toBeFocused()
  await page.keyboard.press('Control+v')
  await expect(dialog.getByLabel('Row 3, column 2')).toHaveValue('28.4')
  await dialog.getByRole('button', { name: 'Insert' }).click()
  await page.keyboard.type('Costs.')
  await page.keyboard.press('Enter')

  await page.keyboard.type('As ')
  await insert(/^Reference/)
  await dialog.getByRole('button', { name: /^Table 1/ }).click()
  await page.keyboard.type(' shows')
  await insert(/^Footnote/)
  await page.keyboard.type('On one GPU.')
  await page.keyboard.press('Enter')
  await page.keyboard.type(', it works. See ')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('example.org/a_b')
  await page.keyboard.press('Tab')
  await page.keyboard.type('our code')
  await page.keyboard.press('Enter')
  await page.keyboard.type('.')
  await expect(draft).not.toContainText('\\')
  await expect(draft).toContainText('As Table 1 shows')

  await expect.poll(body).toContain('\\href{https://example.org/a_b}{our code}.')
  const text = body()
  expect(text).toMatch(/\\begin\{figure\}[^]*\\includegraphics\[width=0\.8\\\w+\]\{figures\/bars\.png\}\s*\\caption\{Scores \\& hours\.\}[^]*\\end\{figure\}/)
  expect(text).toMatch(/\\begin\{table\}[^]*\\caption\{Costs\.\}\s*\\label\{(tab:[^{}]*)\}\s*\\smallskip\s*\\begin\{tabular\}\{lr\}\s*\\toprule[^]*Adapter & 28\.4 \\\\[^]*\\end\{table\}\n\nAs Table~\\ref\{\1\} shows\\footnote\{On one GPU\.\}, it works\./)
  expect(readFileSync(join(root, 'Insert Paper', 'figures', 'bars.png'))).toEqual(readFileSync('tests/samples/figures/bars.png'))
})

test('typing where the LaTeX is hidden, lists, and an image from the clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const table = '\\begin{table}\n\\centering\n\\caption{}\n\\begin{tabular}{l}\nCell \\\\\n\\end{tabular}\n\\end{table}'
  const body = await open(page, 'Hidden Paper', `${table}\n\nLast.`)
  const draft = page.locator('.cm-content')
  await draft.locator('.tv-caption').click()
  await page.keyboard.type('Our costs')
  await expect.poll(body).toBe(`${table.replace('{}\n', '{Our costs}\n')}\n\nLast.`)

  await draft.getByText('Last.').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('a) small')
  await page.keyboard.press('Enter')
  await page.keyboard.type('large')
  await expect(draft.locator('.tv-list')).toHaveText([/^a\)\s*small$/, /^b\)\s*large$/])
  await page.getByRole('button', { name: 'Kinds of lists' }).click()
  await page.locator('#list-menu').getByRole('button', { name: /Roman numbers/ }).click()
  await expect(draft.locator('.tv-list')).toHaveText([/^i\.\s*small$/, /^ii\.\s*large$/])
  await expect.poll(body).toContain('Last.\n\n\\begin{enumerate}[label=\\roman*.]\n\\item small\n\\item large\n\\end{enumerate}')

  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(40, 30)
    canvas.getContext('2d')!.fillRect(0, 0, 20, 30)
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await canvas.convertToBlob() })])
  })
  await page.keyboard.press('Control+v')
  const dialog = page.getByRole('dialog', { name: 'Image' })
  await expect(dialog.locator('img')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  // Dropped, it is put in where the mouse is.
  await draft.getByText('large').evaluate((line, bytes) => {
    const { left, top } = line.getBoundingClientRect()
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([new Uint8Array(bytes)], 'My bars.png', { type: 'image/png' }))
    line.dispatchEvent(new DragEvent('drop', { dataTransfer, clientX: left + 5, clientY: top + 5, bubbles: true, cancelable: true }))
  }, [...readFileSync('tests/samples/figures/bars.png')])
  await expect(dialog.locator('img')).toBeVisible()
  await dialog.getByRole('button', { name: 'Insert' }).click()
  await expect.poll(body).toMatch(/\\end\{enumerate\}\n\n\\begin\{figure\}[^]*\\includegraphics\[[^\]]*\]\{figures\/My-bars\.png\}/)
})

test('the tour shows each part once, and can be opened again', async ({ browser }) => {
  // Not `withoutAi`, which leaves the tour out.
  const page = await browser.newPage({ baseURL: 'http://127.0.0.1:5181', viewport: { width: 1360, height: 820 } })
  await open(page, 'Tour Paper', 'One line.')
  const tour = page.getByRole('dialog')
  const next = tour.getByRole('button', { name: 'Next' })
  await expect(tour).toContainText('Write here')
  await expect(next).toBeFocused()
  for (const [title, menu] of [['Headings', ''], ['Bold, italic', 'style-menu'], ['Lists', 'list-menu'], ['Cite a paper', ''], ['Images, tables', 'insert-menu']]) {
    await next.click()
    await expect(tour.getByRole('heading')).toContainText(title)
    await expect(page.locator('.menu:popover-open')).toHaveCount(menu ? 1 : 0)
    if (menu) await expect(page.locator(`#${menu}`)).toBeVisible()
  }
  await page.keyboard.press('ArrowLeft')
  await expect(tour.getByRole('heading')).toHaveText('Cite a paper')
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight')
  await expect(tour).toContainText('11 of 11')
  await tour.getByRole('button', { name: 'Start writing' }).click()
  await expect(tour).toBeHidden()

  await page.reload()
  await expect(page.locator('.tv-title')).toBeVisible()
  await expect(tour).toBeHidden()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Show the tour again' }).click()
  await expect(tour).toContainText('1 of 11')
  await page.keyboard.press('Escape')
  await expect(tour).toBeHidden()
  await page.close()
})

test('formulas that Overleaf can read, and leaving the window', async ({ page }) => {
  const body = await open(page, 'Formula Paper', 'Here')
  await page.locator('.cm-content').getByText('Here').click()
  await page.keyboard.press('End')
  const formula = page.getByRole('dialog', { name: 'Formula' })
  const start = async () => {
    await page.getByRole('button', { name: 'Formula', exact: true }).click()
    await expect(formula.locator('math-field')).toBeFocused()
  }
  await start()
  await page.keyboard.type('zz')
  await page.keyboard.press('Escape')
  await expect(formula).toBeHidden()

  await start()
  await page.keyboard.type("int f''dx")
  await formula.getByRole('button', { name: 'Words' }).click()
  await page.keyboard.type(' for ')
  await formula.getByRole('button', { name: 'Words' }).click()
  await formula.getByRole('button', { name: 'Matrix' }).click()
  await page.keyboard.type('a')
  await formula.getByRole('button', { name: 'Add row' }).click()
  await formula.getByRole('button', { name: 'Insert' }).click()
  await expect(formula).toBeHidden()
  await expect.poll(body).toBe('Here$\\int_{}^{}f^{\\prime\\prime}dx\\text{ for }\\begin{bmatrix}a & \\\\  & \\\\  & \\end{bmatrix}$')
  const tex = readFileSync(join(root, 'Formula Paper', 'paper.tex'), 'utf8')
  expect(tex).toContain('\\usepackage{amsmath}\n\\begin{document}')
})

test('text from Word keeps its format, and a paper can start again from nothing', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const body = await open(page, 'Pasted Paper', 'Old text.\n\nMore old text.')
  const draft = page.locator('.cm-content')
  const paste = async (html: string, text: string) => {
    await page.evaluate(async ([html, text]) => {
      const blob = (type: string, part: string) => new Blob([part], { type })
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': blob('text/html', html), 'text/plain': blob('text/plain', text) })])
    }, [html, text])
    await page.keyboard.press('Control+v')
  }
  await draft.getByText('More old text.').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type('New start. ')
  await expect.poll(body).toBe('New start.')
  await paste(
    '<p>We use <b>low rank</b> updates and <i>5% &amp; more</i>.</p><h2>Our method</h2><ul><li>First</li><li>Second</li></ul>',
    'We use low rank updates and 5% & more.\nOur method\nFirst\nSecond'
  )
  await expect.poll(body).toMatch(/^New start\. We use \\textbf\{low rank\} updates and \\emph\{5\\% \\& more\}\.\n\n\\section\{Our method\}\s+\\begin\{itemize\}\s+\\item First\s+\\item Second/)
  await expect(draft).not.toContainText('\\')
  await draft.getByText('New start.').click()
  await page.keyboard.press('Home')
  await paste('<table><tr><td>Model</td><td>BLEU<br>score</td></tr><tr><td>Base</td><td>27.3</td></tr></table>', 'Model\t"BLEU\nscore"\nBase\t27.3')
  await expect.poll(body).toMatch(/\\begin\{tabular\}\{lr\}\s*\\toprule\s*Model & BLEU score \\\\\s*\\midrule\s*Base & 27\.3 \\\\\s*\\bottomrule/)
})

test('a photo is put upright, and a dropped PDF becomes a paper', async ({ page }) => {
  const body = await open(page, 'Dropped Paper', 'Here.')
  const dialog = page.getByRole('dialog', { name: 'Image' })
  const drop = (type: string, name: string) =>
    page.evaluate(async ([type, name]) => {
      let bytes = new TextEncoder().encode('%PDF-1.4 not a whole file')
      if (type === 'image/jpeg') {
        const canvas = new OffscreenCanvas(60, 30)
        canvas.getContext('2d')!.fillRect(0, 0, 20, 30)
        const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type })).arrayBuffer())
        // The note of a phone that was held upright: turn it a quarter to the right.
        const note = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]
        bytes = new Uint8Array([...jpeg.slice(0, 2), ...note, ...jpeg.slice(2)])
      }
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File([bytes], name, { type }))
      document.querySelector('.cm-line')!.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
    }, [type, name])

  await drop('image/jpeg', 'phone.jpg')
  await expect(dialog.locator('img')).toBeVisible()
  await dialog.getByRole('button', { name: 'Insert' }).click()
  await expect.poll(body).toContain('{figures/phone.jpg}')
  const saved = [...readFileSync(join(root, 'Dropped Paper', 'figures', 'phone.jpg'))]
  const size = await page.evaluate(async (bytes) => {
    const { width, height } = await createImageBitmap(new Blob([new Uint8Array(bytes)]), { imageOrientation: 'none' })
    return [width, height]
  }, saved)
  expect(size).toEqual([30, 60])

  await drop('application/pdf', 'dropped.pdf')
  await expect(page.getByRole('alert')).toContainText('dropped.pdf')
  expect(readFileSync(join(root, 'Dropped Paper', 'papers', 'dropped.pdf'), 'latin1')).toContain('%PDF')
})

test('a paper that is only named is found, shown, and cited when the user wants it', async ({ page, context }) => {
  const work = {
    title: 'GloVe: Global Vectors', authors: ['Jeffrey Pennington'], year: '2014', abstract: 'Words as vectors.', doi: '10.1/a', arxivId: '',
    url: 'https://doi.org/10.1/a', source: 'OpenAlex'
  }
  const answer = (name: string, json: unknown) => context.route(`**/api/${name}`, (route) => route.fulfill({ json }))
  const settings = {
    service: 'openrouter', address: '', model: 'a/b', modelName: '', effort: '', adviceEffort: '', auto: true, backup: '', noRetention: false, dailyLimit: 9
  }
  await answer('aiStatus', { keys: [], choices: [settings], isSetUp: true, isReady: true, settings, usedToday: 0, pausedUntil: 0 })
  await answer('checkSentences', [{ unclear: '', needsCitation: true, reason: '', mentions: work.title, support: 'none' }])
  await answer('findWork', work)
  await answer('addWork', { key: 'pennington2014glove', name: 'Pennington 2014', title: work.title, authors: work.authors, year: '2014', url: work.url, origin: { from: 'web', name: 'OpenAlex' } })
  const list = '\n\n\\bibliography{references}'
  const body = await open(page, 'Named Paper', `We start from GloVe.${list}`)
  await page.locator('.cm-content').getByRole('button', { name: 'Not among your papers' }).hover({ timeout: 15_000 })
  await expect(page.locator('.review-open')).toHaveText('We start from GloVe.')
  const card = page.locator('.cite-card')
  await expect(card.getByRole('link', { name: work.title })).toHaveAttribute('href', work.url)
  await expect(card).toContainText('Words as vectors.')
  await card.getByRole('button', { name: 'Add and cite' }).click()
  await expect.poll(body).toBe(`We start from GloVe~\\cite{pennington2014glove}.${list}`)
  // It looks like any other citation, and a click opens its page.
  const label = page.locator('.cite-key')
  await expect(page.locator('.cite-label')).toHaveText('\u00a0[Pennington 2014]')
  await page.mouse.move(5, 5)
  await label.hover()
  await expect(card).toContainText(work.title)
  await expect(card).toContainText('Jeffrey Pennington · 2014')
  await expect(card).toContainText('Found online, OpenAlex.')
  // The reference list and the side bar say where it came from.
  await expect(page.locator('.tv-references li')).toHaveText('[Pennington 2014] Jeffrey Pennington. GloVe: Global Vectors. 2014. Found online, OpenAlex')
  const side = page.getByRole('region', { name: 'Found online' })
  await expect(side.getByRole('listitem')).toHaveText(/GloVe: Global Vectors.*OpenAlex · Cited once/)
  await context.route('https://doi.org/**', (route) => route.fulfill({ body: 'The page of the paper' }))
  const opened = context.waitForEvent('page')
  await label.click()
  await expect((await opened).locator('body')).toHaveText('The page of the paper')
  await expect(page.locator('.cite-missing')).toHaveCount(0)
  // The side bar can be searched, and the work can be deleted.
  const search = page.getByRole('searchbox', { name: 'Search your papers' })
  await search.fill('nothing')
  await expect(side.getByText('No match here.')).toBeVisible()
  await search.fill('pennington glove')
  await expect(side.getByRole('listitem')).toHaveCount(1)
  await side.getByRole('button', { name: `Delete ${work.title}` }).click()
  const question = page.getByRole('dialog')
  await expect(question).toContainText('Your draft cites it once')
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(side.getByRole('listitem')).toHaveCount(1)
  await side.getByRole('button', { name: `Delete ${work.title}` }).click()
  await question.getByRole('button', { name: 'Delete' }).click()
  await expect(side.getByRole('listitem')).toHaveCount(0)
  // The citation says what is gone.
  await expect(label).toHaveText('Pennington 2014, deleted')
  await page.mouse.move(5, 5)
  await label.hover()
  await expect(card).toContainText('You deleted this paper from the project. Add the paper again, or delete this citation.')
  await page.mouse.move(5, 5)
  // It can also be found by any word.
  await answer('searchWorks', [{ ...work, citedBy: 30_000 }])
  await side.getByRole('button', { name: 'Find online' }).click()
  await question.getByRole('searchbox').fill('glove')
  await question.getByRole('searchbox').press('Enter')
  await expect(question.getByRole('listitem')).toContainText(/Jeffrey Pennington, 2014, OpenAlex.*Cited 30.000 times/)
  await question.getByRole('button', { name: `Add ${work.title}` }).click()
  await expect(question.getByRole('button', { name: `Add ${work.title}` })).toHaveText('Added')
  await question.getByRole('button', { name: 'Close' }).click()
  await expect(question).toHaveCount(0)
  await expect(side.getByRole('listitem')).toHaveCount(1)
  await expect(label).toHaveText('Pennington 2014')
})
