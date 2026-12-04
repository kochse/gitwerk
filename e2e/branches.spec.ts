import { test, expect } from './fixtures'
import { branchChip, commitRow, git, hoverClick, makeRepo, sidebarBranch, toast, waitForRepo, write } from './helpers'

/** main plus a branch "feature" with one extra commit and an untouched branch "release". */
function repoWithFeature(name: string) {
  return makeRepo(name, (d) => {
    git(d, 'branch', 'release')
    git(d, 'switch', '-q', '-c', 'feature')
    write(d, 'feature.txt', 'neu\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Feature-Arbeit')
    git(d, 'switch', '-q', 'main')
  })
}

const log = (repo: string, ref: string) => git(repo, 'log', '--format=%s', ref).split('\n')

test('create a branch, check it out and switch back', async ({ start }) => {
  const repo = makeRepo('branch')
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.getByRole('button', { name: '⑂ Branch' }).click()
  const modal = page.locator('.modal')
  await expect(modal.locator('h2')).toHaveText('Neuer Branch')
  await modal.getByPlaceholder('z. B. feature/neues-feature').fill('feature/test')
  await expect(modal.getByLabel('Direkt auschecken')).toBeChecked()
  await modal.getByRole('button', { name: 'Erstellen' }).click()

  await expect(toast(page, 'Branch feature/test erstellt')).toBeVisible()
  await expect(branchChip(page)).toContainText('feature/test')
  expect(git(repo, 'branch', '--show-current')).toBe('feature/test')
  await expect(sidebarBranch(page, 'feature/test')).toHaveClass(/current/)

  // check out main again with the sidebar's button
  await hoverClick(sidebarBranch(page, 'main'), 'Auschecken')
  await expect(toast(page, 'Ausgecheckt: main')).toBeVisible()
  await expect(branchChip(page)).toContainText('main')
  expect(git(repo, 'branch', '--show-current')).toBe('main')

  // and back by double-click
  await sidebarBranch(page, 'feature/test').dblclick()
  await expect(branchChip(page)).toContainText('feature/test')
  expect(git(repo, 'branch', '--show-current')).toBe('feature/test')
})

test('drag a branch onto a branch: merge menu', async ({ start }) => {
  const repo = repoWithFeature('merge')
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await sidebarBranch(page, 'feature').dragTo(sidebarBranch(page, 'main'))
  const menu = page.locator('.ctx')
  await expect(menu.locator('.ctx-head')).toHaveText('feature → main')
  await expect(menu.getByRole('menuitem', { name: '„feature“ auf „main“ rebasen' })).toBeVisible()
  await menu.getByRole('menuitem', { name: '„feature“ in „main“ mergen', exact: true }).click()

  await expect(toast(page, 'feature in main gemergt')).toBeVisible()
  await expect.poll(() => log(repo, 'main')).toContain('Feature-Arbeit')
  await expect(commitRow(page, 'Feature-Arbeit').locator('.ref.head.current')).toHaveText('main')

  // the merge can be undone
  await page.getByRole('button', { name: '↶ Rückgängig' }).click()
  await expect(toast(page, 'Rückgängig gemacht: Merge')).toBeVisible()
  expect(log(repo, 'main')).not.toContain('Feature-Arbeit')
})

test('drag a commit onto a branch: cherry-pick', async ({ start }) => {
  const repo = repoWithFeature('pick')
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  const hash = git(repo, 'rev-parse', '--short=7', 'feature')

  await commitRow(page, 'Feature-Arbeit').dragTo(sidebarBranch(page, 'release'))
  const menu = page.locator('.ctx')
  await expect(menu.locator('.ctx-head')).toHaveText(`${hash} → release`)
  await menu.getByRole('menuitem', { name: `Commit ${hash} in „release“ übernehmen (Cherry-pick)` }).click()

  await expect(toast(page, `${hash} in release übernommen`)).toBeVisible()
  expect(log(repo, 'release')[0]).toBe('Feature-Arbeit')
  // a new commit, not a fast-forward
  expect(git(repo, 'rev-parse', 'release')).not.toBe(git(repo, 'rev-parse', 'feature'))
  // the app switches to the target branch to cherry-pick there
  await expect(branchChip(page)).toContainText(git(repo, 'branch', '--show-current'))

  // undo moves release back and returns to main
  await page.getByRole('button', { name: '↶ Rückgängig' }).click()
  await expect(toast(page, 'Rückgängig gemacht: Cherry-Pick')).toBeVisible()
  expect(log(repo, 'release')[0]).toBe('App-Datei hinzugefügt')
  expect(git(repo, 'branch', '--show-current')).toBe('main')
  await expect(branchChip(page)).toContainText('main')
})
