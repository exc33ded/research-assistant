import { rmSync } from 'node:fs'

/** The folder is always one that playwright.config.ts made for this run. */
export default () => rmSync(process.env.RA_TEST_ROOT!, { recursive: true, force: true, maxRetries: 5 })
