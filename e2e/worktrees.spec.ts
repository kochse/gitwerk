import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { branchChip, git, makeRepo, tempDir, toast, waitForRepo, write } from './helpers'

/** A repository with two extra worktrees: "wt-clean" (one commit ahead) and "wt-dirty" (an uncommitted file). */
function repoWithWorktrees() {
  const repo = makeRepo('wtrepo', (d) => git(d, 'remote', 'add', 'origin', 'https://github.com/example/demo.git'))
  const parent = tempDir('worktrees')
  const clean = join(parent, 'wt-clean')
  const dirty = join(parent, 'wt-dirty')
  git(repo, 'worktree', 'add', '-q', '-b', 'wt-clean', clean)
  git(repo, 'worktree', 'add', '-q', '-b', 'wt-dirty', dirty)
  write(clean, 'clean.txt', 'neu\n')
  git(clean, 'add', '.')
  git(clean, 'commit', '-q', '-m', 'Arbeit im sauberen Worktree')
  write(dirty, 'wip.txt', 'noch nicht fertig\n')
  return { repo, clean, dirty }
}

const overviewRow = (page: import('@playwright/test').Page, path: string) => page.locator(`.worktrees .wt-row[data-path="${path}"]`)

test('worktrees: overview shows status per worktree, opens one as a tab and removes only clean ones', async ({ start }) => {
  const { repo, clean, dirty } = repoWithWorktrees()
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.locator('aside.side').getByTitle('Worktree-Übersicht').click()
  const modal = page.locator('.worktrees')
  await expect(modal.locator('.wt-row')).toHaveCount(3)

  const main = overviewRow(page, repo)
  await expect(main).toContainText('main')
  await expect(main).toContainText('dieser Tab')
  await expect(main.getByRole('button', { name: 'Entfernen' })).toHaveCount(0)

  const c = overviewRow(page, clean)
  await expect(c).toContainText('wt-clean')
  await expect(c).toContainText('sauber')
  await expect(c).toContainText('Arbeit im sauberen Worktree')

  const d = overviewRow(page, dirty)
  await expect(d).toContainText('1 geändert')
  const removeDirty = d.getByRole('button', { name: 'Entfernen' })
  await expect(removeDirty).toBeDisabled()
  await expect(removeDirty).toHaveAttribute('title', /uncommittete Änderungen/)

  // removing the clean one (the confirm dialog is answered with "Entfernen")
  await c.getByRole('button', { name: 'Entfernen' }).click()
  await expect(toast(page, 'Worktree entfernt')).toBeVisible()
  await expect(modal.locator('.wt-row')).toHaveCount(2)
  expect(existsSync(clean)).toBe(false)
  expect(git(repo, 'worktree', 'list')).not.toContain('wt-clean')
  // the branch stays
  expect(git(repo, 'branch', '--list', 'wt-clean')).toContain('wt-clean')

  // open the dirty one as a tab
  await d.getByRole('button', { name: 'Als Tab öffnen' }).click()
  await expect(modal).toHaveCount(0)
  await expect(branchChip(page)).toContainText('wt-dirty')
  await expect(page.locator('.rtab')).toHaveCount(2)
})

test('worktrees: shows a /ship run that is going on in another worktree', async ({ start }) => {
  test.skip(process.platform === 'win32', 'fake claude is a shell script')
  // Claude Code is replaced by a script that starts and then waits
  const bin = tempDir('bin')
  writeFileSync(
    join(bin, 'claude'),
    `#!/usr/bin/env node\nconsole.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-wt' }))\nsetInterval(() => {}, 1000)\n`
  )
  chmodSync(join(bin, 'claude'), 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`

  const { repo, clean } = repoWithWorktrees()
  const { page } = await start({ open: clean })
  await waitForRepo(page, 'wt-clean')

  // start /ship in the worktree
  await page.locator('.titlebar').getByRole('button', { name: /Ship/ }).click()
  const panel = page.locator('.ship-modal')
  await panel.getByRole('button', { name: '/ship starten' }).click()
  await expect(panel.locator('.ship-badge')).toHaveText('läuft')
  await panel.getByRole('button', { name: 'Im Hintergrund weiterlaufen lassen' }).click()
  await expect(page.locator('.ship-modal')).toHaveCount(0)

  // the overview, seen from the main worktree, shows it running and refuses to remove it
  await page.locator('aside.side').getByTitle('Worktree-Übersicht').click()
  await overviewRow(page, repo).getByRole('button', { name: 'Als Tab öffnen' }).click()
  await waitForRepo(page)
  await page.locator('aside.side').getByTitle('Worktree-Übersicht').click()
  const row = overviewRow(page, clean)
  await expect(row.locator('.wt-ship')).toContainText('/ship läuft')
  await expect(row.getByRole('button', { name: 'Entfernen' })).toBeDisabled()
  await expect(row.getByRole('button', { name: 'Entfernen' })).toHaveAttribute('title', /läuft gerade \/ship/)

  // stop the run again (a running /ship would hold up quitting with a question)
  await row.getByRole('button', { name: 'Als Tab öffnen' }).click()
  await waitForRepo(page, 'wt-clean')
  await page.locator('.titlebar').getByRole('button', { name: /Ship/ }).click()
  await panel.getByRole('button', { name: '/ship abbrechen' }).click()
  await expect(panel.locator('.ship-badge')).toHaveText('abgebrochen')
})
