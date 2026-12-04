import type { ElectronApplication } from '@playwright/test'
import { test, expect } from './fixtures'
import { git, gitMaybe, makeRepo, sidebarBranch, toast, waitForRepo, write } from './helpers'

/** main and "konflikt" both change line 2 of app.txt; "sauber" only adds a file. */
function repoWithConflict(name: string) {
  return makeRepo(name, (d) => {
    git(d, 'branch', 'sauber')
    git(d, 'switch', '-q', '-c', 'konflikt')
    write(d, 'app.txt', 'eins\nZWEI vom Branch\ndrei\n')
    git(d, 'commit', '-q', '-am', 'Branch ändert Zeile zwei')
    git(d, 'switch', '-q', 'sauber')
    write(d, 'neu.txt', 'neu\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Neue Datei')
    git(d, 'switch', '-q', 'main')
    write(d, 'app.txt', 'eins\nZWEI von main\ndrei\n')
    git(d, 'commit', '-q', '-am', 'main ändert Zeile zwei')
  })
}

/** Records every confirm dialog and answers with `answers` in turn (0 = action, 1 = cancel). */
async function recordConfirms(app: ElectronApplication, answers: number[]) {
  await app.evaluate(({ dialog }, answers) => {
    const g = globalThis as { __confirms?: { message: string; detail: string; buttons: string[] }[] }
    g.__confirms = []
    const queue = [...answers]
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = args[args.length - 1] as Electron.MessageBoxOptions
      g.__confirms!.push({ message: o.message, detail: o.detail ?? '', buttons: o.buttons ?? [] })
      return { response: queue.shift() ?? 0, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  }, answers)
}
const confirms = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { __confirms?: { message: string; detail: string; buttons: string[] }[] }).__confirms ?? [])

test('conflict preview: warns before a conflicting merge, check from the branch menu', async ({ start }) => {
  const repo = repoWithConflict('preview')
  const { app, page } = await start({ open: repo })
  await waitForRepo(page)
  const head = git(repo, 'rev-parse', 'HEAD')

  // context menu: check without doing anything
  await sidebarBranch(page, 'konflikt').click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: 'Konflikte mit aktuellem Branch prüfen' }).click()
  await expect(toast(page, 'konflikt → main: Wird in 1 Datei Konflikte haben: app.txt')).toBeVisible()
  await sidebarBranch(page, 'sauber').click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: 'Konflikte mit aktuellem Branch prüfen' }).click()
  await expect(toast(page, 'sauber → main: Konfliktfrei')).toBeVisible()

  // merging "konflikt" asks first; cancel leaves everything as it was
  await recordConfirms(app, [1])
  await sidebarBranch(page, 'konflikt').click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: '„konflikt“ in „main“ mergen', exact: true }).click()
  await expect.poll(async () => (await confirms(app)).length).toBe(1)
  const [c] = await confirms(app)
  expect(c.message).toBe('Konflikte erwartet')
  expect(c.detail).toBe('Wird in 1 Datei Konflikte haben: app.txt')
  expect(c.buttons[0]).toBe('Trotzdem mergen')
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(head)
  expect(gitMaybe(repo, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).toBeNull()

  // rebasing onto "konflikt" names the commit where it would stop
  await recordConfirms(app, [1])
  await sidebarBranch(page, 'konflikt').click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: '„main“ auf „konflikt“ rebasen' }).click()
  await expect.poll(async () => (await confirms(app)).length).toBe(1)
  expect((await confirms(app))[0].detail).toContain('Der Rebase hält bei Commit')
  expect((await confirms(app))[0].detail).toContain('„main ändert Zeile zwei“')
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(head)

  // a conflict-free merge goes through without a dialog
  await recordConfirms(app, [])
  await sidebarBranch(page, 'sauber').click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: '„sauber“ in „main“ mergen', exact: true }).click()
  await expect(toast(page, 'sauber gemergt')).toBeVisible()
  expect(await confirms(app)).toEqual([])
  expect(git(repo, 'log', '--format=%s', 'main')).toContain('Neue Datei')
})
