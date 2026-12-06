import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { commitRow, git, makeRepo, tempDir, toast, waitForRepo, write } from './helpers'

const subjects = (repo: string, ref = 'HEAD') => git(repo, 'log', '--format=%s', ref).split('\n')

test('bisect: start from the context menu, mark commits, find the first bad one', async ({ start }) => {
  const repo = makeRepo('bisect', (d) => {
    for (let i = 3; i <= 8; i++) {
      write(d, 'n.txt', `${i}\n`)
      git(d, 'add', '.')
      git(d, 'commit', '-q', '-m', `Schritt ${i}`)
    }
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await commitRow(page, 'Schritt 8').click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: 'Hier ist der Fehler – Bisect starten' }).click()
  const bar = page.locator('.bisectbar')
  await expect(bar).toContainText('Markiere einen Commit')

  await commitRow(page, 'Erster Commit').click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: 'Als gut markieren (Fehler noch nicht da)' }).click()
  await expect(bar).toContainText('Teste den ausgecheckten Commit')

  // the "bug" came with Schritt 6
  const found = () => git(repo, 'bisect', 'log').includes('first bad commit')
  for (let i = 0; i < 6 && !found(); i++) {
    const n = Number(git(repo, 'show', 'HEAD:n.txt').trim() || 0)
    const before = git(repo, 'rev-parse', 'HEAD')
    await bar.getByRole('button', { name: n >= 6 ? '✕ Schlecht' : '✓ Gut' }).click()
    await expect.poll(() => git(repo, 'rev-parse', 'HEAD') !== before || found()).toBe(true)
    // wait for the bar to show the new state before the next click
    if (!found()) await expect(bar.getByRole('button', { name: '✓ Gut' })).toBeEnabled()
  }
  await expect(bar).toContainText('Erster schlechter Commit')
  await expect(bar).toContainText('Schritt 6')
  await expect(commitRow(page, 'Schritt 6').locator('.ref.bisect.found')).toBeVisible()

  await bar.getByRole('button', { name: 'Bisect beenden' }).click()
  await expect(bar).toBeHidden()
  expect(git(repo, 'branch', '--show-current')).toBe('main')
})

test('multi-select: ⌘/Ctrl-click two commits and cherry-pick both', async ({ start }) => {
  const repo = makeRepo('multi', (d) => {
    git(d, 'switch', '-q', '-c', 'feature')
    for (const n of ['eins', 'zwei', 'drei']) {
      write(d, `${n}.txt`, n)
      git(d, 'add', '.')
      git(d, 'commit', '-q', '-m', `Feature ${n}`)
    }
    git(d, 'switch', '-q', 'main')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

  await commitRow(page, 'Feature eins').click()
  await commitRow(page, 'Feature drei').click({ modifiers: [mod] })
  const panel = page.locator('.detail')
  await expect(panel.locator('h3')).toHaveText('2 Commits ausgewählt')
  await expect(panel.locator('.files .sec')).toContainText(/Gemeinsame Änderungen ?\(3\)/)
  await panel.getByRole('button', { name: 'Alle cherry-picken' }).click()
  await expect(toast(page, '2 Commits übernommen')).toBeVisible()
  expect(subjects(repo).slice(0, 3)).toEqual(['Feature drei', 'Feature eins', 'App-Datei hinzugefügt'])
})

test('code search finds the commit that removed a text', async ({ start }) => {
  const repo = makeRepo('pickaxe', (d) => {
    write(d, 'app.txt', 'eins\ndrei\n')
    git(d, 'commit', '-q', '-am', 'Zwei entfernt')
    write(d, 'other.txt', 'x\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Etwas anderes')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.getByLabel('Suchart').selectOption('string')
  await page.locator('.search').fill('zwei')
  await expect(page.locator('.search-count')).toHaveText('2 Treffer')
  await expect(page.locator('.crow')).toHaveCount(2)
  await expect(commitRow(page, 'Zwei entfernt')).toBeVisible()
  await expect(commitRow(page, 'Etwas anderes')).toHaveCount(0)
})

test('image diff shows both versions of a changed picture', async ({ start }) => {
  const png = (bytes: string) => Buffer.from(bytes, 'base64')
  const red = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const blue = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  const repo = makeRepo('image', (d) => {
    writeFileSync(join(d, 'logo.png'), png(red))
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Logo')
    writeFileSync(join(d, 'logo.png'), png(blue))
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.locator('.files .f', { hasText: 'logo.png' }).click()
  const view = page.locator('.imgdiff')
  await expect(view.locator('figcaption', { hasText: 'Vorher' })).toBeVisible()
  await expect(view.locator('img')).toHaveCount(2)
  await view.getByRole('button', { name: 'Überblenden' }).click()
  await expect(view.getByLabel('Überblenden')).toBeVisible()
  await view.getByRole('button', { name: 'Differenz' }).click()
  await expect(view.locator('.img-stack.difference')).toBeVisible()
})

test('ignore an untracked file from its context menu', async ({ start }) => {
  const repo = makeRepo('ignore', (d) => write(d, 'logs/debug.log', 'x\n'))
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.locator('.files .f', { hasText: 'debug.log' }).click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: 'Alle *.log-Dateien' }).click()
  await expect(toast(page, '„*.log“ in .gitignore eingetragen')).toBeVisible()
  await expect(page.locator('.files .f', { hasText: 'debug.log' })).toHaveCount(0)
  await expect(page.locator('.files .f', { hasText: '.gitignore' })).toBeVisible()
})

test('push rejected after amend: force push with lease from the error', async ({ start }) => {
  const origin = join(tempDir('origin'), 'origin.git')
  const repo = makeRepo('force', (d) => {
    git(d, 'init', '-q', '--bare', origin)
    git(d, 'remote', 'add', 'origin', origin)
    git(d, 'push', '-q', '-u', 'origin', 'main')
    git(d, 'commit', '-q', '--amend', '-m', 'App-Datei hinzugefügt (neu)')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.locator('.titlebar .sync-more').click()
  await page.locator('.ctx').getByRole('menuitem', { name: 'Push', exact: true }).click()
  const t = toast(page, 'Push abgelehnt')
  await expect(t).toBeVisible()
  await t.getByRole('button', { name: 'Force-Push (sicher)…' }).click()
  await expect(toast(page, 'Force-Push abgeschlossen')).toBeVisible()
  expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('App-Datei hinzugefügt (neu)')
})

test('tags: push one tag and delete it on the remote', async ({ start }) => {
  const origin = join(tempDir('origin'), 'origin.git')
  const repo = makeRepo('tags', (d) => {
    git(d, 'init', '-q', '--bare', origin)
    git(d, 'remote', 'add', 'origin', origin)
    git(d, 'push', '-q', '-u', 'origin', 'main')
    git(d, 'tag', 'v1.0')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  const tag = page.locator('aside.side .item', { hasText: 'v1.0' })
  await tag.click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: 'Tag pushen' }).click()
  await expect(toast(page, 'Tag v1.0 gepusht')).toBeVisible()
  expect(git(origin, 'tag')).toBe('v1.0')

  await tag.click({ button: 'right' })
  await page.locator('.ctx').getByRole('menuitem', { name: 'Tag auf dem Remote löschen…' }).click()
  await expect(toast(page, 'Tag v1.0 auf dem Remote gelöscht')).toBeVisible()
  expect(git(origin, 'tag')).toBe('')
  expect(git(repo, 'tag')).toBe('v1.0')
})

test('English UI: switching the language in the settings', async ({ start }) => {
  const repo = makeRepo('lang')
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  await page.getByRole('button', { name: 'Einstellungen und Darstellung' }).click()
  await page.locator('.ctx').getByRole('menuitem', { name: 'Einstellungen…' }).click()
  await page.locator('.settings').getByRole('button', { name: 'English' }).click()
  await expect(page.locator('.settings h2')).toHaveText('Settings')
  await page.locator('.settings').getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.titlebar').getByRole('button', { name: 'Undo', exact: true })).toBeVisible()
  await expect(page.locator('.tabs button').first()).toContainText('Changes')

  // and back
  await page.getByRole('button', { name: 'Settings and appearance' }).click()
  await page.locator('.ctx').getByRole('menuitem', { name: 'Settings…' }).click()
  await page.locator('.settings').getByRole('button', { name: 'Deutsch' }).click()
  await expect(page.locator('.settings h2')).toHaveText('Einstellungen')
})

test('look: accent color, compact rows, day separators and the message log', async ({ start }) => {
  const repo = makeRepo('look')
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  // the history starts with a day separator and the commits show initials
  await expect(page.locator('.dayrow').first()).toContainText('Heute')
  await expect(commitRow(page, 'Erster Commit').locator('.avatar')).toHaveText('TP')

  const row = commitRow(page, 'Erster Commit')
  const tall = (await row.boundingBox())!.height
  await page.getByRole('button', { name: 'Einstellungen und Darstellung' }).click()
  await page
    .locator('.ctx')
    .getByRole('menuitem', { name: /Kompakte Zeilen/ })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact')
  await expect.poll(async () => (await row.boundingBox())!.height).toBeLessThan(tall)

  await page.getByRole('button', { name: 'Einstellungen und Darstellung' }).click()
  await page.locator('.ctx').getByRole('menuitem', { name: 'Einstellungen…' }).click()
  await page.locator('.settings').getByRole('button', { name: 'Grün' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'green')
  await page.locator('.settings').getByRole('button', { name: 'Fertig' }).click()

  // "?" shows the shortcuts
  await page.keyboard.press('?')
  await expect(page.locator('.modal.shortcuts')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.modal.shortcuts')).toBeHidden()

  // messages stay readable in the log after their toast is gone
  await page.locator('.bell').click()
  await expect(page.locator('.log-panel')).toBeVisible()
})

test('diff: syntax colors, change navigation and the whole file', async ({ start }) => {
  const lines = Array.from({ length: 150 }, (_, i) => `const v${i} = ${i}`)
  const repo = makeRepo('diffui', (d) => {
    write(d, 'code.ts', lines.join('\n') + '\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Code')
  })
  const changed = [...lines]
  changed[2] = 'const v2 = "zwei"'
  changed[135] = 'const v135 = 3500'
  write(repo, 'code.ts', changed.join('\n') + '\n')
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  await page.locator('.f', { hasText: 'code.ts' }).first().click()

  const diff = page.locator('.diff')
  await expect(diff.locator('.dl.add .sy-str', { hasText: '"zwei"' })).toBeVisible()
  await expect(diff.locator('.dl.add .sy-kw').first()).toHaveText('const')
  // the lines between the two hunks are hidden and can be expanded
  await expect(diff.locator('.dl.gap')).toHaveCount(1)
  await diff.locator('.dl.gap').click()
  await expect(diff.getByText('const v70 = 70')).toBeAttached()
  // the whole file is longer than the view: the minimap shows both changes, n jumps to the next
  await expect(page.locator('.minimap .mm-add')).toHaveCount(2)
  await page.keyboard.press('n')
  await page.keyboard.press('n')
  await expect(diff.getByText('const v135 = 3500')).toBeInViewport()
  await expect(diff.locator('.dl.gap')).toHaveCount(0)
  await page.getByRole('button', { name: '⇕ Nur Änderungen' }).click()
  await expect(diff.locator('.dl.gap')).toHaveCount(1)
})

test('history with commits out of date order (merged older branch) still renders', async ({ start }) => {
  const repo = makeRepo('order', (d) => {
    git(d, 'checkout', '-q', '-b', 'alt')
    write(d, 'alt.txt', 'a\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Alter Commit', '--date', '2020-01-02T10:00:00')
    git(d, 'checkout', '-q', 'main')
    write(d, 'neu.txt', 'n\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Neuer Commit')
    git(d, 'merge', '-q', '--no-ff', '-m', 'Merge alt', 'alt')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  await expect(commitRow(page, 'Alter Commit')).toBeVisible()
  await expect(commitRow(page, 'Merge alt')).toBeVisible()
})

test('new layout: local changes in the graph, sync button, history filters', async ({ start }) => {
  const origin = join(tempDir('origin'), 'origin.git')
  const repo = makeRepo('layout', (d) => {
    git(d, 'init', '-q', '--bare', origin)
    git(d, 'remote', 'add', 'origin', origin)
    git(d, 'push', '-q', '-u', 'origin', 'main')
    git(d, 'checkout', '-q', '-b', 'seite')
    write(d, 'seite.txt', 's\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Auf der Seite')
    git(d, 'checkout', '-q', 'main')
    git(d, 'merge', '-q', '--no-ff', '-m', 'Seite gemergt', 'seite')
    write(d, 'app.txt', 'geändert\n')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  // uncommitted changes sit on top of the graph; clicking them opens "Änderungen"
  const wc = page.locator('.wcrow')
  await expect(wc).toContainText('Lokale Änderungen')
  await expect(wc).toContainText('1 geändert')
  await page.locator('.detail .tabs button', { hasText: 'Commit-Details' }).click()
  await wc.click()
  await expect(page.locator('.detail .tabs button.on')).toContainText('Änderungen')
  await expect(page.locator('.f', { hasText: 'app.txt' }).locator('.delta')).toHaveText(/^\+1−\d+$/)

  // filters: without merges, the merge commit is gone (and the graph with it)
  await expect(commitRow(page, 'Seite gemergt')).toBeVisible()
  await page.getByRole('button', { name: 'Merges ausblenden' }).click()
  await expect(commitRow(page, 'Seite gemergt')).toHaveCount(0)
  await expect(commitRow(page, 'Auf der Seite')).toBeVisible()
  await expect(wc).toHaveCount(0)
  await page.getByRole('button', { name: 'Merges ausblenden' }).click()
  await expect(commitRow(page, 'Seite gemergt')).toBeVisible()

  // one button for fetch, pull and push: the two local commits go to the remote
  const sync = page.locator('.titlebar .sync-main')
  await expect(sync).toContainText('↑2')
  await sync.click()
  await expect(toast(page, 'Synchronisiert: gepusht')).toBeVisible()
  expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('Seite gemergt')
  await expect(sync).not.toContainText('↑')
  await sync.click()
  await expect(toast(page, 'Alles auf dem neuesten Stand')).toBeVisible()
})

test('the native window follows the app appearance (macOS vibrancy behind sidebar and title bar)', async ({ start }) => {
  const repo = makeRepo('appearance')
  const { page, app } = await start({ open: repo })
  await waitForRepo(page)
  const native = () => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
  for (const [label, mode] of [
    ['Dunkel', 'dark'],
    ['Hell', 'light'],
    ['System', 'system']
  ] as const) {
    await page.getByRole('button', { name: 'Einstellungen und Darstellung' }).click()
    await page
      .locator('.ctx')
      .getByRole('menuitem', { name: new RegExp(`${label}$`) })
      .click()
    await expect.poll(native).toBe(mode)
  }
  await page.getByRole('button', { name: 'Einstellungen und Darstellung' }).click()
  await page
    .locator('.ctx')
    .getByRole('menuitem', { name: /Dunkel$/ })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})
