import { test, expect } from './fixtures'
import { branchChip, git, makeRepo, toast, waitForRepo } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

test('command palette: open with ⌘K, search, run commands', async ({ start }) => {
  const repo = makeRepo('palette', (d) => git(d, 'branch', 'nebenzweig'))
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  const palette = page.locator('.palette')
  const input = palette.locator('.pal-input')

  // ⌘K toggles; without a query only actions are listed
  await page.keyboard.press(`${mod}+k`)
  await expect(input).toBeFocused()
  await expect(palette.locator('.pal-item').first()).toContainText('Aktion')
  await page.keyboard.press('Escape')
  await expect(palette).toHaveCount(0)

  // run an action: "Neuer Branch…" opens the prompt
  await page.keyboard.press(`${mod}+k`)
  await input.fill('neuer branch')
  await expect(palette.locator('.pal-item.on')).toContainText('Neuer Branch…')
  await page.keyboard.press('Enter')
  await expect(palette).toHaveCount(0)
  await expect(page.locator('.modal h2')).toHaveText('Neuer Branch')
  await page.keyboard.press('Escape')
  await expect(page.locator('.modal')).toHaveCount(0)

  // a commit: selects it and shows its details
  await page.keyboard.press(`${mod}+k`)
  await input.fill('Erster Commit')
  await expect(palette.locator('.pal-item.on .pal-group')).toHaveText('Commit')
  await page.keyboard.press('Enter')
  await expect(page.locator('.crow.sel')).toContainText('Erster Commit')

  // a branch: checks it out
  await page.keyboard.press(`${mod}+k`)
  await input.fill('nebenzweig')
  await expect(palette.locator('.pal-item.on')).toContainText('Branch')
  await page.keyboard.press('Enter')
  await expect(toast(page, 'Ausgecheckt: nebenzweig')).toBeVisible()
  await expect(branchChip(page)).toContainText('nebenzweig')
  expect(git(repo, 'branch', '--show-current')).toBe('nebenzweig')

  // nothing found
  await page.keyboard.press(`${mod}+k`)
  await input.fill('xyzxyzxyz')
  await expect(palette.locator('.empty')).toHaveText('Nichts gefunden')
})
