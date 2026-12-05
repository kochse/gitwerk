import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { git, makeRepo, tempDir, waitForRepo, write } from './helpers'

/**
 * Local checks (.gitwerk/checks.json) run harmless shell commands in a temporary worktree.
 * The repositories have no GitHub remote, so nothing is reported to GitHub.
 */

const config = (checks: { name: string; run: string }[]) => JSON.stringify({ checks }, null, 2) + '\n'

test('local checks: run one after another in a temporary worktree, working tree untouched', async ({ start }) => {
  test.skip(process.platform === 'win32', 'commands use a POSIX shell')
  const repo = makeRepo('checks', (d) => {
    write(
      d,
      '.gitwerk/checks.json',
      config([
        { name: 'hallo', run: 'echo "hallo-$GITWERK_CHECK" && echo marker > marker.txt' },
        { name: 'zweiter', run: 'node -e "console.log(6 * 7)"' }
      ])
    )
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Checks eingerichtet')
    // not committed: must neither be checked nor touched
    write(d, 'app.txt', 'lokal geändert\n')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.locator('.titlebar .checks-btn').click()
  const panel = page.locator('.checks-modal')
  await expect(panel.locator('.check-item')).toHaveCount(2)
  await panel.getByRole('button', { name: 'Checks ausführen' }).click()

  await expect(panel.locator('.checks-badge')).toHaveText('bestanden')
  await expect(panel.locator('.checks-log')).toContainText('hallo-hallo')
  await expect(panel.locator('.checks-log')).toContainText('42')
  await expect(panel.locator('.checks-log')).toContainText('✓ zweiter bestanden')
  await expect(panel.locator('.check-item.success')).toHaveCount(2)
  await expect(page.locator('.titlebar .checks-btn.success')).toBeVisible()

  // the commands ran elsewhere: the working tree is as it was
  expect(existsSync(join(repo, 'marker.txt'))).toBe(false)
  expect(readFileSync(join(repo, 'app.txt'), 'utf8')).toBe('lokal geändert\n')
  // and the temporary worktree is gone again
  await expect.poll(() => git(repo, 'worktree', 'list').split('\n').length).toBe(1)
})

test('local checks: a failing check before a push asks whether to push anyway', async ({ start }) => {
  test.skip(process.platform === 'win32', 'commands use a POSIX shell')
  const origin = join(tempDir('origin'), 'origin.git')
  const repo = makeRepo('checks-push', (d) => {
    git(d, 'init', '-q', '--bare', origin)
    git(d, 'remote', 'add', 'origin', origin)
    git(d, 'push', '-q', '-u', 'origin', 'main')
    write(
      d,
      '.gitwerk/checks.json',
      config([
        { name: 'gut', run: 'echo ok' },
        { name: 'kaputt', run: 'echo "etwas ging schief" >&2; exit 3' },
        { name: 'danach', run: 'echo nie' }
      ])
    )
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Checks mit Fehler')
  })
  const before = git(origin, 'rev-parse', 'main')
  const { app, page } = await start({ open: repo })
  await waitForRepo(page)

  // switch "before every push" on in the panel
  await page.locator('.titlebar .checks-btn').click()
  const panel = page.locator('.checks-modal')
  await panel.getByLabel('Vor jedem Push ausführen').check()
  await panel.getByRole('button', { name: 'Schließen' }).click()

  // first push: the checks fail and the answer is "Nicht pushen"
  await app.evaluate(() => (globalThis as { __gitwerkConfirm?: number[] }).__gitwerkConfirm!.push(1))
  await page.locator('.titlebar .sync-more').click()
  await page.locator('.ctx').getByRole('menuitem', { name: 'Push', exact: true }).click()
  await expect(panel.locator('.checks-badge')).toHaveText('fehlgeschlagen')
  await expect(panel.locator('.checks-log')).toContainText('etwas ging schief')
  await expect(panel.locator('.checks-log')).toContainText('✕ kaputt fehlgeschlagen (Code 3')
  await expect(panel.locator('.check-item.skipped')).toContainText('danach')
  await expect.poll(() => app.evaluate(() => (globalThis as { __gitwerkConfirm?: number[] }).__gitwerkConfirm!.length)).toBe(0)
  expect(git(origin, 'rev-parse', 'main')).toBe(before)

  // second push: "Trotzdem pushen"
  await panel.getByRole('button', { name: 'Schließen' }).click()
  await page.locator('.titlebar .sync-more').click()
  await page.locator('.ctx').getByRole('menuitem', { name: 'Push', exact: true }).click()
  await expect.poll(() => git(origin, 'rev-parse', 'main')).toBe(git(repo, 'rev-parse', 'HEAD'))
})

test('local checks: without a configuration the run: steps of the workflows are suggested', async ({ start }) => {
  const repo = makeRepo('checks-suggest', (d) => {
    write(
      d,
      '.github/workflows/ci.yml',
      [
        'name: CI',
        'on: [push]',
        'jobs:',
        '  check:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '      - run: npm ci',
        '      - name: Typen',
        '        run: npm run typecheck',
        ''
      ].join('\n')
    )
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.locator('.titlebar .checks-btn').click()
  const panel = page.locator('.checks-modal')
  await expect(panel).toContainText('Vorschlag aus den run:-Schritten')
  const editor = panel.locator('textarea.checks-editor')
  await expect(editor).toHaveValue(/"run": "npm run typecheck"/)
  await expect(editor).toHaveValue(/"name": "Typen"/)
  await panel.getByRole('button', { name: 'Übernehmen' }).click()

  await expect(panel.locator('.check-item')).toHaveCount(2)
  await expect(panel.locator('.check-item').nth(1)).toContainText('Typen')
  expect(JSON.parse(readFileSync(join(repo, '.gitwerk/checks.json'), 'utf8'))).toEqual({
    checks: [
      { name: 'npm ci', run: 'npm ci' },
      { name: 'Typen', run: 'npm run typecheck' }
    ]
  })
})
