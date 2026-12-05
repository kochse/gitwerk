import { test, expect } from './fixtures'
import { git, makeRepo, sidebarBranch, toast, waitForRepo, write } from './helpers'

test('Zeitmaschine: restore a deleted branch', async ({ start }) => {
  let lost = ''
  const repo = makeRepo('reflog', (d) => {
    git(d, 'switch', '-q', '-c', 'weg')
    write(d, 'weg.txt', 'bald verloren\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Arbeit auf weg')
    lost = git(d, 'rev-parse', 'HEAD')
    git(d, 'switch', '-q', 'main')
    git(d, 'branch', '-q', '-D', 'weg')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  await expect(sidebarBranch(page, 'weg')).toHaveCount(0)

  // the time machine is no longer in the sidebar: open it from the command palette
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  await page.locator('.palette .pal-input').fill('zeitmaschine')
  await expect(page.locator('.palette .pal-item.on')).toContainText('Zeitmaschine (Reflog)')
  await page.keyboard.press('Enter')
  const modal = page.locator('.modal.reflog')
  await expect(modal.locator('h2')).toHaveText('Zeitmaschine')
  const row = modal.locator('.rl-deleted .rl-row', { hasText: '⑂ weg' })
  await expect(row).toContainText(lost.slice(0, 7))

  // the lost commit is listed as unreachable
  await modal.getByLabel(/nur nicht erreichbare/).check()
  await expect(modal.locator('.rl-row.lost', { hasText: lost.slice(0, 7) }).first()).toBeVisible()

  await row.getByRole('button', { name: 'Wiederherstellen' }).click()
  await expect(modal).toHaveCount(0)
  await expect(toast(page, 'Branch weg wiederhergestellt')).toBeVisible()
  expect(git(repo, 'rev-parse', 'weg')).toBe(lost)
  await expect(sidebarBranch(page, 'weg')).toBeVisible()
  expect(git(repo, 'branch', '--show-current')).toBe('main')
})
