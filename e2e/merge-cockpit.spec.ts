import { test, expect } from './fixtures'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, gitMaybe, makeRepo, tempDir, toast, waitForRepo, write } from './helpers'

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

  // the commit message is prefilled with how each file was resolved
  const modal = page.locator('.modal', { hasText: 'Merge abschließen' })
  const msg = modal.locator('textarea')
  await expect(msg).toHaveValue(
    /^Merge branch 'feat'\n\nKonflikte gelöst:\n- app\.txt: 1× deren\n- imports\.ts: trivial\n- notes\.txt: 1× unsere\n$/
  )
  await modal.getByRole('button', { name: 'Committen & fortsetzen' }).click()
  await expect(cockpit).toHaveCount(0)
  expect(gitMaybe(repo, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).toBeNull()
  expect(git(repo, 'log', '-1', '--format=%b')).toContain('- app.txt: 1× deren')
})

/** A stand-in for Claude Code that resolves the conflicts by rewriting the files (nothing staged). */
function fakeResolvingClaude(): { log: string } {
  const bin = tempDir('bin')
  const log = join(bin, 'calls.txt')
  const files = {
    'notes.txt': 'erste\nzweite (main + Feature)\ndritte\n',
    'imports.ts': "import { a } from 'a'\nimport { m } from 'm'\nimport { f } from 'f'\nexport const x = 1\n"
  }
  const lines = [
    { type: 'system', subtype: 'init', session_id: 'r-1' },
    { type: 'system', subtype: 'task_summary', detail: 'Resolving notes.txt' },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'notes.txt: kept both. imports.ts: all imports.' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Resolved 2 files.', total_cost_usd: 0.1 }
  ]
  const script = [
    '#!/usr/bin/env node',
    "const fs = require('fs')",
    `fs.appendFileSync(${JSON.stringify(log)}, process.cwd() + ' ' + process.argv.slice(2).join(' ') + '\\n')`,
    `for (const [f, t] of Object.entries(${JSON.stringify(files)})) fs.writeFileSync(f, t)`,
    `for (const l of ${JSON.stringify(lines)}) console.log(JSON.stringify(l))`
  ].join('\n')
  const file = join(bin, 'claude')
  writeFileSync(file, script)
  chmodSync(file, 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
  return { log }
}

test('merge cockpit: word-level differences, editing a block, Claude Code resolves the rest for review', async ({ start }) => {
  test.skip(process.platform === 'win32', 'fake claude is a shell script')
  const { log } = fakeResolvingClaude()
  const repo = mergeInProgress()
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  const cockpit = page.getByTestId('merge-cockpit')
  await cockpit.getByRole('button', { name: 'Konflikte lösen ⇥' }).click()
  const editor = page.locator('.conflict')
  await expect(editor.locator('.dh-title')).toHaveText('app.txt')

  // only the words that differ are marked
  await expect(editor.locator('.dl.ours .wd')).toHaveText(['von', 'main'])
  await expect(editor.locator('.dl.theirs .wd')).toHaveText(['vom', 'Feature'])
  if (process.env.WORD_SHOT) await page.screenshot({ path: process.env.WORD_SHOT })

  // e opens the block for editing, prefilled with both sides; ⌘↩ applies
  await expect(editor.locator('.cf-head.current')).toBeVisible()
  await page.keyboard.press('e')
  const box = editor.locator('textarea.cf-edit')
  await expect(box).toHaveValue('ZWEI von main\nZWEI vom Feature\n')
  await box.fill('ZWEI von beiden')
  await box.press('ControlOrMeta+Enter')
  await expect(editor.locator('.cf-bar.resolved')).toContainText('von Hand bearbeitet')
  await page.keyboard.press('Enter')
  await expect(editor.locator('.dh-title')).toHaveText('imports.ts')
  expect(git(repo, 'show', ':app.txt')).toBe('eins\nZWEI von beiden\ndrei')

  // Claude Code resolves the remaining files; they stay unmerged until reviewed
  await cockpit.getByRole('button', { name: '✨ Alle mit Claude Code lösen' }).click()
  const panel = page.locator('.ship-modal')
  await expect(panel.locator('.ship-badge')).toHaveText('fertig')
  await expect(panel).toContainText('Resolved 2 files.')
  await panel.getByRole('button', { name: 'Schließen' }).click()
  expect(readFileSync(log, 'utf8')).toContain('git diff --name-only --diff-filter=U')
  await expect(cockpit.locator('.ck-file', { hasText: 'notes.txt' })).toContainText('prüfen')

  // the open file shows Claude's result for review; "Verwerfen" brings the markers back
  await expect(editor).toContainText('Von Claude Code gelöst')
  if (process.env.RESOLVE_SHOT) await page.screenshot({ path: process.env.RESOLVE_SHOT })
  await editor.getByRole('button', { name: 'Verwerfen' }).click()
  await expect(toast(page, 'Konfliktmarker wiederhergestellt')).toBeVisible()
  await expect(editor.locator('.cf-head.current')).toBeVisible()
  await page.keyboard.press('t')
  await page.keyboard.press('Enter')
  await expect(editor.locator('.dh-title')).toHaveText('notes.txt')
  await expect(editor).toContainText('Von Claude Code gelöst')
  await editor.getByRole('button', { name: 'Übernehmen & als gelöst markieren' }).click()
  await expect(cockpit).toContainText('Alle Konflikte gelöst')
  expect(git(repo, 'show', ':notes.txt')).toBe('erste\nzweite (main + Feature)\ndritte')

  await cockpit.getByRole('button', { name: 'Fortsetzen' }).click()
  const msg = page.locator('.modal', { hasText: 'Merge abschließen' }).locator('textarea')
  await expect(msg).toHaveValue(/- app\.txt: 1× von Hand\n- imports\.ts: 1× trivial\n- notes\.txt: von Claude Code gelöst\n$/)
})

/**
 * main and "feat" both rewrite the signature of load() in code.ts. The project has a
 * typecheck script (check.js) that fails while code.ts contains the feature's signature.
 */
function signatureConflict() {
  return makeRepo('extras', (d) => {
    write(d, 'package.json', JSON.stringify({ name: 'extras', private: true, scripts: { typecheck: 'node check.js' } }, null, 2) + '\n')
    write(
      d,
      'check.js',
      "const t = require('fs').readFileSync('code.ts', 'utf8')\nif (t.includes('x = 0')) { console.log('Fehler: code.ts:3 – x ist unbekannt'); process.exit(1) }\nconsole.log('ok')\n"
    )
    write(d, 'code.ts', "import { a } from 'a'\n\nexport function load() {\n  return 0\n}\n")
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Basis')
    git(d, 'switch', '-q', '-c', 'feat')
    write(d, 'code.ts', "import { a } from 'a'\n\nexport function load(x = 0) {\n  return 2\n}\n")
    git(d, 'commit', '-q', '-am', 'load bekommt einen Parameter')
    git(d, 'switch', '-q', 'main')
    write(d, 'code.ts', "import { a } from 'a'\n\nexport function load(): number {\n  return 1\n}\n")
    git(d, 'commit', '-q', '-am', 'load mit Rückgabetyp')
    gitMaybe(d, 'merge', '-q', 'feat')
  })
}

test('merge editor: why a block conflicts, check before saving, project check, rerere remembers the resolution', async ({ start }) => {
  const repo = signatureConflict()
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  const cockpit = page.getByTestId('merge-cockpit')

  // rerere is off: the cockpit offers it; turning it on records the conflict that is open now
  await cockpit.getByRole('button', { name: '↻ Lösungen merken' }).click()
  await expect(toast(page, 'Konfliktlösungen werden ab jetzt gemerkt (git rerere)')).toBeVisible()
  await expect(cockpit.getByRole('button', { name: '↻ Lösungen merken' })).toHaveCount(0)
  expect(git(repo, 'config', '--get', 'rerere.enabled')).toBe('true')

  // why: both sides changed the lines; the merge base is shown on request
  await cockpit.getByRole('button', { name: 'Konflikte lösen ⇥' }).click()
  const editor = page.locator('.conflict')
  await expect(editor.locator('.cf-why')).toContainText('Beide Seiten haben diese Zeilen geändert')
  await editor.getByRole('button', { name: '◆ Basis zeigen' }).click()
  await expect(editor.locator('.dl .tx.dim', { hasText: 'export function load() {' })).toBeVisible()

  // "both" declares load() twice and leaves a brace open: the check stops the save
  await expect(editor.locator('.cf-head.current')).toBeVisible()
  await page.keyboard.press('3')
  await page.keyboard.press('Enter')
  const warn = editor.locator('.cf-check')
  await expect(warn).toContainText('„load“ ist jetzt zweimal deklariert')
  await expect(warn).toContainText('Klammern {} gehen nicht mehr auf')
  if (process.env.CHECK_SHOT) await page.screenshot({ path: process.env.CHECK_SHOT })
  expect(git(repo, 'diff', '--name-only', '--diff-filter=U')).toBe('code.ts')
  await warn.getByRole('button', { name: 'Zurück zum Bearbeiten' }).click()
  await expect(warn).toHaveCount(0)
  await editor.getByRole('button', { name: '↺ Ändern' }).click()
  await page.keyboard.press('2')
  await page.keyboard.press('Enter')
  await expect(cockpit).toContainText('Alle Konflikte gelöst')

  // the project check runs the typecheck script and shows why it failed
  await cockpit.getByRole('button', { name: '▶ Prüfen: npm run typecheck' }).click()
  const out = page.locator('.modal', { hasText: 'Prüfung fehlgeschlagen: npm run typecheck' })
  await expect(out.locator('textarea')).toHaveValue(/Fehler: code\.ts:3 – x ist unbekannt/)
  await out.getByRole('button', { name: 'Schließen' }).click()
  await expect(cockpit.getByRole('button', { name: '✗ Prüfung fehlgeschlagen' })).toBeVisible()

  await cockpit.getByRole('button', { name: 'Fortsetzen' }).click()
  await page.locator('.modal', { hasText: 'Merge abschließen' }).getByRole('button', { name: 'Committen & fortsetzen' }).click()
  await expect(cockpit).toHaveCount(0)

  // the same merge again: git replays the resolution, Gitwerk shows it for review
  git(repo, 'reset', '-q', '--hard', 'HEAD~1')
  gitMaybe(repo, 'merge', '-q', 'feat')
  await expect(cockpit).toContainText('↻ 1 Datei wie zuvor gelöst')
  await cockpit.locator('.ck-file', { hasText: 'code.ts' }).click()
  await expect(editor).toContainText('Wie beim letzten Mal gelöst (git rerere)')
  if (process.env.RERERE_SHOT) await page.screenshot({ path: process.env.RERERE_SHOT })
  await editor.getByRole('button', { name: 'Übernehmen & als gelöst markieren' }).click()
  await expect(cockpit).toContainText('Alle Konflikte gelöst')
  expect(git(repo, 'show', ':code.ts')).toContain('load(x = 0)')
})
