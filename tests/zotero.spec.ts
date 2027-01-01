import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeZotero } from './fakeZotero'
import { withoutAi } from './withoutAi'

test.beforeEach(({ context }) => withoutAi(context))

test('a project gets a folder in Zotero, and new references go there by themselves', async ({ page }) => {
  const dir = join(process.env.RA_TEST_ROOT!, 'Speech translation')
  const library = ['@article{known, title={Known work}, doi={10.1/k}}', '@article{late, title={Preprint first}, author={Print, P.}, year=2020, doi={10.1/p}}']
  await page.goto('/')
  await page.getByLabel('New project').fill('Speech translation')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByRole('heading', { name: 'Speech translation' })).toBeVisible()
  writeFileSync(join(dir, 'references.bib'), library.join('\n'))

  await page.getByRole('button', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Zotero' }).click()
  await expect(settings.getByText('Open Zotero on this computer')).toBeVisible()
  const zotero = await fakeZotero(5183)
  try {
    zotero.isOn = false
    const known = zotero.add({ itemType: 'journalArticle', title: 'Known work', DOI: '10.1/K', collections: [zotero.addCollection('Reading list')] })
    zotero.add({ itemType: 'preprint', title: 'Preprint first', archiveID: 'arXiv:2001.00001', date: '2019', creators: [{ lastName: 'Print' }] })
    await settings.getByRole('button', { name: 'Check again' }).click()
    await expect(settings.getByText('Allow other applications on this computer')).toBeVisible()
    await page.screenshot({ path: 'test-results/zotero-off.png' })

    zotero.isOn = true
    zotero.answer = 'deny'
    await settings.getByRole('button', { name: 'Check again' }).click()
    await settings.getByRole('button', { name: 'Connect' }).click()
    await expect(settings.getByRole('alert')).toContainText('did not allow it')
    zotero.answer = 'always'
    await settings.getByRole('button', { name: 'Connect' }).click()
    await expect(settings.getByText('makes a folder named')).toBeVisible()
    await page.screenshot({ path: 'test-results/zotero-folder.png' })

    await settings.getByRole('button', { name: 'Make a new folder' }).click()
    await expect(settings.getByText('1 reference of this project is in Zotero.')).toBeVisible()
    await expect(settings.getByText('Preprint in Zotero: Preprint first, Print, 2019')).toBeVisible()
    await page.screenshot({ path: 'test-results/zotero-linked.png' })
    expect(zotero.items.get(known)?.collections).toHaveLength(2)
    expect(zotero.items.size).toBe(2)
    await settings.getByRole('button', { name: 'Done' }).click()
    await page.screenshot({ path: 'test-results/zotero-side.png' })
    await page.getByRole('button', { name: 'Zotero: 1 paper needs your decision' }).click()
    await settings.getByRole('button', { name: 'Use Preprint first, 2019' }).click()
    await expect(settings.getByText('2 references of this project are in Zotero.')).toBeVisible()
    expect(zotero.items.size).toBe(2)
    await settings.getByRole('button', { name: 'Done' }).click()
    await expect(page.getByRole('button', { name: /your decision/ })).toBeHidden()

    // Coming back to the window is enough.
    writeFileSync(join(dir, 'references.bib'), [...library, '@article{fresh, title={Fresh work}}'].join('\n'))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(() => [...zotero.items.values()].map(({ title }) => title)).toContain('Fresh work')
  } finally {
    await zotero.close()
  }
})
