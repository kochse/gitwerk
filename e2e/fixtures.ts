import { test as base } from '@playwright/test'
import { cleanup, launch, type Gitwerk, type LaunchOptions } from './helpers'

/**
 * `start(options)` launches Gitwerk; every instance is closed after the test,
 * with a screenshot attached when the test failed.
 */
export const test = base.extend<{ start: (opts?: LaunchOptions) => Promise<Gitwerk> }, { tempRoot: void }>({
  // throwaway repositories and settings folders are removed when the worker ends
  tempRoot: [
    async ({}, use) => {
      await use()
      cleanup()
    },
    { scope: 'worker', auto: true }
  ],
  start: async ({}, use, testInfo) => {
    const running: Gitwerk[] = []
    await use(async (opts) => {
      const gw = await launch(opts)
      running.push(gw)
      return gw
    })
    for (const gw of running) {
      if (testInfo.status !== testInfo.expectedStatus && !gw.page.isClosed()) {
        const shot = await gw.page.screenshot().catch(() => null)
        if (shot) await testInfo.attach('screenshot', { body: shot, contentType: 'image/png' })
      }
      await gw.close()
    }
  }
})

export { expect } from '@playwright/test'
