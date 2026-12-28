import { pathToFileURL } from 'node:url'
import { expect, type Page, test } from '@playwright/test'

const url = pathToFileURL('site/index.html').href
/** 0 is the start and 1 the end. */
const scroll = (page: Page, to: number) => page.evaluate(async (to) => {
  scrollTo(0, (document.querySelector<HTMLElement>('.track')!.offsetHeight - innerHeight) * to)
  // The page starts to move only in the next frames.
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
}, to)

test('the website writes the paper on the way down and takes it back on the way up', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', ({ message }) => errors.push(message))
  await page.goto(url)
  const headline = page.locator('.headline')
  const ghosts = () => page.locator('.ghost').allTextContents().then((texts) => texts.join('').length)
  await expect(headline).toHaveText('You are the\nwriter.')
  const all = await ghosts()
  expect(all).toBeGreaterThan(400)
  await scroll(page, 1)
  await expect.poll(ghosts).toBe(0)
  await expect(page.getByText('Take your paper with you.').last()).toBeVisible()
  await expect(page.locator('.cite')).toHaveText(['[Bhat 2026]', '[Lou 2025]', '[Reimers 2019]'])
  // Every piece of the app has landed.
  for (const piece of await page.locator('.piece').all()) await expect(piece).toHaveCSS('opacity', '1')
  await expect(page.locator('.piece.review')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  await scroll(page, 0)
  await expect(headline).toHaveText('You are the\nwriter.')
  await expect.poll(ghosts).toBe(all)
  await expect(page.getByRole('link', { name: 'Download' }).first()).toHaveAttribute('href', 'https://github.com/exc33ded/research-assistant/releases/latest')
  expect(errors).toEqual([])
})

test('on a phone, text that moves up does not cover the headline', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(url)
  await scroll(page, 0.34)
  const cut = () => page.evaluate(() => {
    const feed = document.querySelector<HTMLElement>('.feed')!
    return [parseFloat(feed.style.clipPath.slice(6)), -parseFloat(feed.style.translate.split(' ')[1])]
  })
  await expect.poll(async () => (await cut())[1]).toBeGreaterThan(20)
  const [hidden, up] = await cut()
  expect(hidden).toBeCloseTo(up)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('without movement, the website shows a still picture for each scene', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(url)
  await expect(page.locator('.headline')).toHaveText([
    'You are the\nwriter.', 'Every word\nis yours.', 'Your sources\nfall into place.', 'AI asks.\nYou decide.', 'Bring your\nown AI.', 'Bring your\nown AI.', 'Bring your\nown AI.'
  ])
  await expect(page.getByText('It was the app all along.').nth(-2)).toBeVisible()
})

test('turning a phone stays at the same moment of the story', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(url)
  await scroll(page, 0.42)
  await expect(page.locator('.headline')).toHaveText('Your sources\nfall into place.')
  await expect(page.locator('.cite').first()).toBeVisible()
  await page.setViewportSize({ width: 844, height: 390 })
  await page.waitForTimeout(500)
  await expect(page.locator('.headline')).toHaveText('Your sources\nfall into place.')
  // The whole headline is above the row of sources.
  const words = (await page.locator('.headline').boundingBox())!
  const sources = (await page.locator('.nodes').first().boundingBox())!
  expect(words.y + words.height).toBeLessThan(sources.y)
})

test('without JavaScript, the website is plain text that can be read', async ({ browser }) => {
  const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage()
  await page.goto(url)
  await expect(page.locator('.track')).toBeHidden()
  expect((await page.getByRole('heading', { name: 'AI asks. You decide.' }).boundingBox())!.width).toBeGreaterThan(100)
})

test('the AI knocks the paper once, by the clock and not by the scroll', async ({ page }) => {
  await page.goto(url)
  const isKnocked = () => page.evaluate(() => [...document.querySelectorAll('.waves .echo')].some((echo) => Number(getComputedStyle(echo).opacity) > 0))
  await scroll(page, 8.7 / 16.8)
  await expect(page.locator('.headline')).toHaveText('AI asks.\nYou decide.')
  await page.waitForFunction(() => !document.querySelector('.is-moving'))
  expect(await isKnocked()).toBe(false)
  await scroll(page, 8.95 / 16.8)
  await page.waitForFunction(() => [...document.querySelectorAll('.waves .echo')].some((echo) => Number(getComputedStyle(echo).opacity) > 0.2))
  // It goes away without any scrolling.
  await expect.poll(isKnocked).toBe(false)
  // And going back does not show it.
  await page.evaluate(() => {
    const seen = window as unknown as { knocked: boolean }
    new MutationObserver(() => {
      seen.knocked ||= [...document.querySelectorAll('.waves .echo')].some((echo) => Number(getComputedStyle(echo).opacity) > 0)
    }).observe(document.querySelector('.waves')!, { attributes: true, subtree: true })
  })
  await scroll(page, 8.7 / 16.8)
  await page.waitForTimeout(800)
  expect(await page.evaluate(() => (window as unknown as { knocked?: boolean }).knocked ?? false)).toBe(false)
})

test('a mark or a citation opens its card, with a link to the paper', async ({ page, context }) => {
  await page.goto(url)
  await scroll(page, 0.99)
  const card = (text: string) => page.locator('.remark', { hasText: text })
  await expect(page.locator('.piece.review')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  await expect(card('Reactive Writers')).toBeHidden()
  await scroll(page, 8.25 / 16.8)
  await page.waitForFunction(() => !document.querySelector('.is-moving'))
  const cite = page.locator('.cite').last()
  await cite.hover()
  await expect(card('Sentence-BERT')).toBeVisible()
  // The mouse can move on to the card without losing it.
  const link = card('Sentence-BERT').getByRole('link', { includeHidden: true })
  await link.hover()
  await page.waitForTimeout(400)
  await expect(link).toHaveAttribute('href', 'https://arxiv.org/abs/1908.10084')
  await expect(card('Sentence-BERT')).toBeVisible()
  await page.mouse.move(5, 400)
  await expect(card('Sentence-BERT')).toBeHidden()
  await context.route('https://arxiv.org/**', (route) => route.fulfill({ body: 'arXiv' }))
  const opened = page.waitForEvent('popup')
  await cite.click()
  const paper = await opened
  expect(paper.url()).toBe('https://arxiv.org/abs/1908.10084')
  // A page in the background does not move.
  await paper.close()
  await page.bringToFront()

  await scroll(page, 10.72 / 16.8)
  await page.waitForFunction(() => !document.querySelector('.is-moving'))
  await expect(card('Needs a source')).toBeHidden()
  await page.locator('.sign.uncited').hover()
  await expect(card('Needs a source').getByText('Look for a source')).toBeVisible()
})

test('at the end, the editor of the app can be tried out', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', ({ message }) => errors.push(message))
  await page.goto(url)
  await scroll(page, 0.98)
  const frame = page.locator('iframe.editor')
  // The page plays the whole story up to here first.
  await expect(frame).toHaveCSS('opacity', '1', { timeout: 20_000 })
  const editor = page.frameLocator('iframe.editor')
  const draft = editor.getByRole('textbox', { name: 'Paper draft' })
  await expect(draft).toContainText('[Bhat 2026]')
  // All of it is on the screen.
  const { y, height } = (await frame.boundingBox())!
  expect(y + height).toBeLessThanOrEqual(821)

  // Before somebody writes, the wheel moves the page and not the draft.
  await page.waitForFunction(() => !document.querySelector('.is-moving'))
  await frame.hover()
  const before = await page.evaluate(() => scrollY)
  await page.mouse.wheel(0, -60)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(before)
  await scroll(page, 1)
  await page.waitForFunction(() => !document.querySelector('.is-moving'))

  await draft.getByText('and the author decides').click()
  // Writing gives the paper more room: the app moves up.
  await expect.poll(async () => (await frame.boundingBox())!.y).toBeLessThan(140)
  await page.waitForFunction(() => !document.querySelector('.is-moving'))
  await page.keyboard.press('End')
  await page.keyboard.type(' Mine')
  await page.keyboard.press('Control+Shift+ArrowLeft')
  await editor.getByRole('button', { name: 'Bold' }).click()
  await expect(editor.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')
  await editor.getByRole('button', { name: 'Insert', exact: true }).click()
  await editor.locator('#insert-menu').getByRole('button', { name: /^Table/ }).first().click()
  await editor.getByRole('dialog', { name: 'Table' }).locator('td input, th input, td textarea, th textarea').first().fill('BLEU')
  await editor.getByRole('dialog', { name: 'Table' }).getByRole('button', { name: 'Insert' }).click()
  await expect(draft).toContainText('BLEU')

  // Much text scrolls inside it, with the cursor in view.
  const scroller = editor.locator('.cm-scroller')
  const top = () => scroller.evaluate((element) => element.scrollTop)
  await draft.getByText('Most researchers check').click()
  await page.keyboard.press('End')
  for (let i = 0; i < 15; i++) {
    await page.keyboard.insertText('One more paragraph.')
    await page.keyboard.press('Enter')
  }
  await page.keyboard.insertText('The very end.')
  await expect(draft.getByText('The very end.')).toBeInViewport()
  expect(await top()).toBeGreaterThan(100)

  // At the start of the draft the wheel stops. After a rest, it moves the page.
  const at = () => page.evaluate(() => scrollY)
  const end = await at()
  const { x, y: frameTop, width } = (await frame.boundingBox())!
  await page.mouse.move(x + width / 2, frameTop + 250)
  for (let i = 0; i < 40 && (await top()) > 0; i++) await page.mouse.wheel(0, -200)
  await expect.poll(top).toBe(0)
  expect(await at()).toBe(end)
  await page.waitForTimeout(500)
  await page.mouse.wheel(0, -100)
  await expect.poll(at).toBeLessThan(end)

  // Escape leaves the draft, and the app goes back down.
  await scroll(page, 1)
  await draft.getByText('An Assistant').click()
  await expect.poll(async () => (await frame.boundingBox())!.y).toBeLessThan(140)
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await frame.boundingBox())!.y).toBeGreaterThan(200)
  expect(errors).toEqual([])
})

test('the editor is also there when the page opens at its end, as after a refresh', async ({ page }) => {
  await page.goto(url)
  await scroll(page, 1)
  await page.waitForFunction(() => !document.querySelector('.is-moving'))
  await page.reload()
  await expect(page.locator('iframe.editor')).toHaveCSS('opacity', '1', { timeout: 20_000 })
})

test('on a phone, a tap on a citation opens its card and stays on the page', async ({ browser }) => {
  const page = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })).newPage()
  await page.goto(url)
  await scroll(page, 8.25 / 16.8)
  await page.waitForFunction(() => !document.querySelector('.is-moving'))
  const card = page.locator('.remark', { hasText: 'Sentence-BERT' })
  await page.locator('.cite').last().tap()
  await expect(card).toBeVisible()
  await page.waitForTimeout(400)
  await expect(card).toBeVisible()
  const { x, width } = (await card.boundingBox())!
  expect(x >= 0 && x + width <= 390).toBe(true)
  expect(page.context().pages()).toHaveLength(1)
  await page.touchscreen.tap(20, 200)
  await expect(card).toBeHidden()
})

test('the page turns into the demo, which plays with its subtitles, and comes back as it was', async ({ page }) => {
  // The browser blocks subtitles of a file opened directly, so the page is served here.
  await page.route('http://site.test/**', (route) => route.fulfill({ path: 'site' + new URL(route.request().url()).pathname }))
  await page.goto('http://site.test/index.html')
  await expect(page.locator('footer').getByRole('link', { name: 'My portfolio' })).toHaveAttribute('href', 'https://mohd-sarim.me/')
  // In the middle of a scroll: the page stands still under the film, and goes on afterwards.
  await page.evaluate(async () => {
    // With its fonts, the page starts anew.
    await document.fonts.ready
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
    scrollTo(0, 4000)
    for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame)
    document.querySelector<HTMLElement>('a[href="demo.html"]')!.click()
  })
  await expect(page.locator('.stage')).toHaveClass(/is-moving/)
  const feed = page.locator('.sheet .feed')
  const place = () => feed.evaluate((element) => element.innerHTML)
  const frozen = await place()
  const at = await page.evaluate(() => scrollY)
  await page.mouse.move(600, 400)
  await page.mouse.wheel(0, 600)
  const demo = page.getByRole('dialog', { name: 'See how it works' })
  const video = demo.locator('video')
  await expect(video).toBeVisible({ timeout: 15_000 })
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false)
  expect(await place()).toBe(frozen)
  expect(await page.evaluate(() => scrollY)).toBe(at)
  const state = () => page.locator('video').evaluate(async (v: HTMLVideoElement) => {
    v.textTracks[0].mode = 'showing'
    v.muted = true
    await v.play()
    return [v.currentTime > 0.2, v.duration > 140, (v.textTracks[0].cues?.length ?? 0) > 40]
  })
  await expect.poll(state).toEqual([true, true, true])
  await page.keyboard.press('Escape')
  await expect(demo).toBeHidden()
  expect(await page.locator('video').evaluate((v: HTMLVideoElement) => v.paused)).toBe(true)
  expect(page.url()).toBe('http://site.test/index.html')
  await page.waitForFunction(() => !document.querySelector('.is-moving'))
  expect(await place()).not.toBe(frozen)
  // Closing it while it still opens.
  await page.getByRole('link', { name: 'Watch the demo' }).click()
  await demo.getByRole('button', { name: 'Close' }).click()
  await expect(demo).toBeHidden()
  // For links from elsewhere, such as the README.
  await page.goto('http://site.test/demo.html')
  await expect.poll(state).toEqual([true, true, true])
})
