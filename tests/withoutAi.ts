import type { BrowserContext } from '@playwright/test'

/** The AI settings are shared by all tests, which run at the same time. Only one test uses them. */
export async function withoutAi(context: BrowserContext, hasKey = true) {
  await withoutTour(context)
  await context.route('**/api/aiStatus', (route) =>
    route.fulfill({
      json: {
        keys: hasKey ? [{ service: 'openrouter', address: '', from: 'env', end: '-key' }] : [], choices: [],
        isSetUp: false, isReady: false, usedToday: 0, pausedUntil: 0,
        settings: {
          service: 'openrouter', address: '', model: 'test/model:free', modelName: '', effort: '', adviceEffort: '', auto: true, backup: '',
          noRetention: false, dailyLimit: 50
        }
      }
    })
  )
}

/** The tour is shown the first time a project is opened, and would cover the window. */
export const withoutTour = (context: BrowserContext) =>
  context.addInitScript(() => {
    if (!localStorage.getItem('preferences')) localStorage.setItem('preferences', '{"toured":true}')
  })
