import { test, expect } from './fixtures'
import { fileRow, git, hoverClick, makeRepo, toast, waitForRepo, write } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

test('commit convention: set in the repository settings, flagged while typing, warned on commit', async ({ start }) => {
  const repo = makeRepo('convention', (d) => write(d, 'app.txt', 'eins\nzwei\ndrei\nvier\n'))
  const { app, page } = await start({ open: repo })
  await waitForRepo(page)

  // repository settings → Commit-Vorlage → Conventional Commits with own types
  await page.keyboard.press(`${mod}+k`)
  await page.locator('.palette .pal-input').fill('Repository-Einstellungen')
  await page.keyboard.press('Enter')
  const modal = page.locator('.config-modal')
  await modal.getByRole('button', { name: 'Commit-Vorlage' }).click()
  await modal.getByLabel('Konvention', { exact: true }).selectOption('conventional')
  await modal.getByPlaceholder(/^feat, fix/).fill('feat, fix, chore')
  await modal.getByPlaceholder('Beispiel-Zusammenfassung').fill('docs: Readme')
  await expect(modal.locator('.conv-bad')).toContainText('Unbekannter Typ „docs“')
  await modal.getByRole('button', { name: 'Speichern' }).click()
  await expect(modal).toHaveCount(0)
  await expect.poll(() => git(repo, 'config', '--local', 'gitwerk.commitConvention')).toBe('conventional')
  expect(git(repo, 'config', '--local', 'gitwerk.commitTypes')).toBe('feat,fix,chore')

  // the commit box flags violations while typing
  await hoverClick(fileRow(page, 'app.txt', false), 'Stage')
  await expect(fileRow(page, 'app.txt', true)).toBeVisible()
  const summary = page.locator('.cb-summary')
  await expect(summary).toHaveAttribute('placeholder', 'typ(bereich): Zusammenfassung')
  await summary.fill('Zeile vier ergänzt')
  await expect(page.locator('.cb-conv')).toContainText('Erwartet: „typ(bereich): beschreibung“')
  await summary.fill('feat(app): Zeile vier ergänzt')
  await expect(page.locator('.cb-conv')).toHaveCount(0)

  // committing a violation asks; "Korrigieren" keeps the message, "Trotzdem committen" commits
  await summary.fill('Zeile vier ergänzt')
  await app.evaluate(({ dialog }) => {
    const g = globalThis as { __msgs?: string[] }
    g.__msgs = []
    const answers = [1, 0]
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = args[args.length - 1] as Electron.MessageBoxOptions
      g.__msgs!.push(`${o.message} | ${o.buttons?.join(' / ')}`)
      return { response: answers.shift() ?? 0, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  })
  const msgs = () => app.evaluate(() => (globalThis as { __msgs?: string[] }).__msgs ?? [])
  await page.locator('.cb-commit').click()
  await expect.poll(msgs).toEqual(['Die Nachricht passt nicht zur Commit-Konvention | Trotzdem committen / Korrigieren'])
  await expect(summary).toHaveValue('Zeile vier ergänzt')
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('App-Datei hinzugefügt')

  await page.locator('.cb-commit').click()
  await expect(toast(page, 'Commit erstellt')).toBeVisible()
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('Zeile vier ergänzt')
})

test('commit.template from the git config fills the commit box', async ({ start }) => {
  const repo = makeRepo('template', (d) => {
    write(d, '.gitmessage', '# Kommentar wird entfernt\nGW-: \n\nWarum:\n')
    git(d, 'config', 'commit.template', '.gitmessage')
    write(d, 'app.txt', 'eins\n')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  await expect(page.locator('.cb-summary')).toHaveValue('GW-: ')
  await expect(page.locator('.cb-body')).toHaveValue('Warum:')
})
