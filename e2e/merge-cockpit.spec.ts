import { test, expect } from './fixtures'
import { git, gitMaybe, makeRepo, toast, waitForRepo, write } from './helpers'

/**
 * main and "feat" both change three files:
 * - app.txt: a real conflict (line two),
 * - imports.ts: both add an import (trivial),
 * - notes.txt: another real conflict.
 * The merge is started from the command line, so Gitwerk opens with the operation running.
 */
function mergeInProgress() {
  return makeRepo('cockpit', (d) => {
    write(d, 'imports.ts', "import { a } from 'a'\nexport const x = 1\n")
    write(d, 'notes.txt', 'erste\nzweite\ndritte\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Basis')
    git(d, 'switch', '-q', '-c', 'feat')
    write(d, 'app.txt', 'eins\nZWEI vom Feature\ndrei\n')
    write(d, 'imports.ts', "import { a } from 'a'\nimport { f } from 'f'\nexport const x = 1\n")
    write(d, 'notes.txt', 'erste\nzweite (Feature)\ndritte\n')
    git(d, 'commit', '-q', '-am', 'Feature ändert Zeile zwei (#7)')
    git(d, 'switch', '-q', 'main')
    write(d, 'app.txt', 'eins\nZWEI von main\ndrei\n')
    write(d, 'imports.ts', "import { a } from 'a'\nimport { m } from 'm'\nexport const x = 1\n")
    write(d, 'notes.txt', 'erste\nzweite (main)\ndritte\n')
    git(d, 'commit', '-q', '-am', 'main ändert Zeile zwei')
    gitMaybe(d, 'merge', '-q', 'feat')
  })
}

test('merge cockpit: progress over all files, trivial blocks, commit context, keyboard and next file', async ({ start }) => {
  const repo = mergeInProgress()
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  const cockpit = page.getByTestId('merge-cockpit')
  await expect(cockpit).toContainText('Merge läuft')
  await expect(cockpit).toContainText('3 Dateien · 3 Blöcke offen')
  await expect(cockpit.locator('.ck-file')).toHaveCount(3)

  // the import-only block needs no decision
  await cockpit.getByRole('button', { name: '1 Block trivial – übernehmen' }).click()
  await expect(toast(page, '1 Blöcke gelöst, 1 Dateien fertig')).toBeVisible()
  await expect(cockpit).toContainText('2 Dateien · 2 Blöcke offen')
  expect(git(repo, 'show', ':imports.ts')).toBe("import { a } from 'a'\nimport { m } from 'm'\nimport { f } from 'f'\nexport const x = 1")

  // open the first file: who changed which side, with the PR number
  await cockpit.getByRole('button', { name: 'Konflikte lösen ⇥' }).click()
  const editor = page.locator('.conflict')
  await expect(editor.locator('.dh-title')).toHaveText('app.txt')
  await expect(editor.locator('.cf-ctxrow-ours')).toContainText('main ändert Zeile zwei')
  await expect(editor.locator('.cf-mid', { hasText: 'deren' })).toContainText('Feature ändert Zeile zwei (#7)')
  await page.screenshot({ path: process.env.COCKPIT_SHOT ?? test.info().outputPath('cockpit.png') })

  // keyboard: 2 = theirs, Enter saves, the next file opens by itself
  await expect(editor.locator('.cf-head.current')).toBeVisible()
  await page.keyboard.press('2')
  await expect(editor).toContainText('1 von 1 gelöst')
  await page.keyboard.press('Enter')
  await expect(editor.locator('.dh-title')).toHaveText('notes.txt')
  expect(git(repo, 'show', ':app.txt')).toBe('eins\nZWEI vom Feature\ndrei')

  await expect(editor.locator('.cf-head.current')).toBeVisible()
  await page.keyboard.press('1')
  await expect(editor).toContainText('1 von 1 gelöst')
  await page.keyboard.press('Enter')
  await expect(cockpit).toContainText('Alle Konflikte gelöst')
  await expect(editor).toHaveCount(0)
  await cockpit.getByRole('button', { name: 'Fortsetzen' }).click()
  await expect(cockpit).toHaveCount(0)
  expect(gitMaybe(repo, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).toBeNull()
})
