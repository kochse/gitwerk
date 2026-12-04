import { test, expect } from './fixtures'
import { activeTab, branchChip, commitRow, git, makeRepo, queueFolders, waitForRepo } from './helpers'

test('opens a repository from the start page', async ({ start }) => {
  const repo = makeRepo('alpha')
  const { page, app } = await start()
  await expect(page.locator('.welcome h1')).toHaveText('Gitwerk')
  await queueFolders(app, repo)
  await page.getByRole('button', { name: 'Repository öffnen…' }).click()
  await waitForRepo(page)
  await expect(activeTab(page)).toHaveText('alpha')
  await expect(commitRow(page, 'App-Datei hinzugefügt')).toBeVisible()
  await expect(commitRow(page, 'Erster Commit')).toBeVisible()
  await expect(page.locator('.status')).toContainText('2 Commits')
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe('alpha — Gitwerk')
})

test('GITWERK_OPEN opens a repository directly', async ({ start }) => {
  const repo = makeRepo('beta', (d) => git(d, 'switch', '-q', '-c', 'feature'))
  const { page } = await start({ open: repo })
  await waitForRepo(page, 'feature')
  await expect(branchChip(page)).toContainText('feature')
})
