import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { activeTab, commitRow, makeRepo, queueFolders, tabs, waitForRepo, write, git } from './helpers'

/** how the window names the system file browser */
const FOLDER_APP = process.platform === 'darwin' ? 'Finder' : process.platform === 'win32' ? 'Explorer' : 'Dateimanager'
test('tabs: open a second repo, switch, start page, close, restore after restart', async ({ start }) => {
  const one = makeRepo('eins')
  const two = makeRepo('zwei', (d) => {
    write(d, 'zwei.txt', 'nur in zwei\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Nur im zweiten Repo')
  })
  const first = await start({ folders: [one] })
  let page = first.page

  // first repository from the start page
  await page.getByRole('button', { name: 'Repository öffnen…' }).click()
  await waitForRepo(page)
  await expect(tabs(page)).toHaveCount(1)

  // "+" shows the start page; the open tab stays
  await page.locator('.rtab-add').click()
  await expect(page.locator('.welcome h1')).toBeVisible()
  await expect(tabs(page)).toHaveCount(1)
  await expect(page.locator('.rtab.on')).toHaveCount(0)

  // second repository in a new tab
  await queueFolders(first.app, two)
  await page.getByRole('button', { name: 'Repository öffnen…' }).click()
  await waitForRepo(page)
  await expect(tabs(page)).toHaveCount(2)
  await expect(activeTab(page)).toHaveText('zwei')
  await expect(commitRow(page, 'Nur im zweiten Repo')).toBeVisible()

  // switch back to the first tab
  await page.locator('.rtab', { hasText: 'eins' }).click()
  await expect(activeTab(page)).toHaveText('eins')
  await expect(commitRow(page, 'Nur im zweiten Repo')).toHaveCount(0)
  await expect(page.locator('.status .path-btn')).toHaveAttribute('title', `${one}\nKlicken: im ${FOLDER_APP} zeigen`)

  // tabs are saved in the test's settings folder (never the real one)
  await expect.poll(() => JSON.parse(readFileSync(join(first.userData, 'tabs.json'), 'utf8'))).toEqual({ open: [one, two], active: one })

  // restart: both tabs come back, the active one is open
  await first.close()
  const second = await start({ userData: first.userData })
  page = second.page
  await waitForRepo(page)
  await expect(tabs(page)).toHaveCount(2)
  await expect(activeTab(page)).toHaveText('eins')

  // close the active tab with ×: the other one takes over
  await page.locator('.rtab.on .rtab-x').click()
  await expect(tabs(page)).toHaveCount(1)
  await expect(activeTab(page)).toHaveText('zwei')
  await expect(commitRow(page, 'Nur im zweiten Repo')).toBeVisible()

  // closing the last tab leads to the start page, which lists both repos as recent
  await page.locator('.rtab.on .rtab-x').click()
  await expect(page.locator('.welcome h1')).toBeVisible()
  await expect(tabs(page)).toHaveCount(0)
  await expect
    .poll(() => page.locator('.recent .recent-card').evaluateAll((els) => els.map((e) => e.getAttribute('title'))))
    .toEqual([two, one])
  // with branch and last commit
  await expect(page.locator('.recent .recent-card').first()).toContainText('Nur im zweiten Repo')
  await expect.poll(() => JSON.parse(readFileSync(join(second.userData, 'tabs.json'), 'utf8'))).toEqual({ open: [], active: null })
})

test('GITWERK_OPEN sessions do not save tabs or recent repositories', async ({ start }) => {
  const repo = makeRepo('fluechtig')
  const gw = await start({ open: repo })
  await waitForRepo(gw.page)
  await gw.close()
  expect(() => readFileSync(join(gw.userData, 'tabs.json'))).toThrow()
  expect(() => readFileSync(join(gw.userData, 'recent.json'))).toThrow()
})
