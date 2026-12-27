import { pathToFileURL } from 'node:url'
import { expect, type Page, test } from '@playwright/test'

const url = pathToFileURL('site/index.html').href
/** 0 is the start and 1 the end. */
const scroll = (page: Page, to: number) => page.evaluate((to) => scrollTo(0, (document.querySelector<HTMLElement>('.track')!.offsetHeight - innerHeight) * to), to)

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

test('the demo page plays the video with its subtitles', async ({ page }) => {
  // The browser blocks subtitles of a file opened directly, so the page is served here.
  await page.route('http://site.test/**', (route) => route.fulfill({ path: 'site' + new URL(route.request().url()).pathname }))
  await page.goto('http://site.test/index.html')
  await expect(page.locator('footer').getByRole('link', { name: 'My portfolio' })).toHaveAttribute('href', 'https://mohd-sarim.me/')
  await page.getByRole('link', { name: 'Watch the demo' }).click()
  const video = page.locator('video')
  const state = () => video.evaluate(async (v: HTMLVideoElement) => {
    v.textTracks[0].mode = 'showing'
    v.muted = true
    await v.play()
    return [v.currentTime > 0.2, v.duration > 140, (v.textTracks[0].cues?.length ?? 0) > 40]
  })
  await expect.poll(state).toEqual([true, true, true])
})
