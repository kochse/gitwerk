import { test, expect } from './fixtures'
import { commitRow, fileRow, git, gitMaybe, hoverClick, makeRepo, toast, waitForRepo, write, undoButton } from './helpers'

/** app.txt modified in two places, neu.txt untracked. */
function repoWithChanges(name: string) {
  return makeRepo(name, (d) => {
    write(d, 'app.txt', 'eins\nZWEI\ndrei\nvier\n')
    write(d, 'neu.txt', 'alpha\nbeta\ngamma\n')
  })
}

const staged = (repo: string) => git(repo, 'diff', '--cached', '--name-only').split('\n').filter(Boolean)

test('stage and unstage a file', async ({ start }) => {
  const repo = repoWithChanges('stage')
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  await expect(page.locator('.files .sec', { hasText: 'Nicht gestaged' })).toContainText('Nicht gestaged · 2')

  await hoverClick(fileRow(page, 'app.txt', false), 'Stage')
  await expect(fileRow(page, 'app.txt', true)).toBeVisible()
  await expect(page.locator('.files .sec', { hasText: 'Gestaged' }).first()).toContainText('Gestaged · 1')
  expect(staged(repo)).toEqual(['app.txt'])

  await hoverClick(fileRow(page, 'app.txt', true), 'Unstage')
  await expect(fileRow(page, 'app.txt', false)).toBeVisible()
  expect(staged(repo)).toEqual([])

  // "Alle stagen" stages everything, including the untracked file
  await page.locator('.files .sec', { hasText: 'Nicht gestaged' }).getByRole('button', { name: 'Alle stagen' }).click()
  await expect(fileRow(page, 'neu.txt', true)).toBeVisible()
  await expect.poll(() => staged(repo)).toEqual(['app.txt', 'neu.txt'])
})

test('stage single lines of a modified and of an untracked file', async ({ start }) => {
  const repo = repoWithChanges('zeilen')
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  // modified file: only the added line "vier"
  await fileRow(page, 'app.txt', false).click()
  const diff = page.locator('.diff')
  await expect(diff.locator('.dh-title')).toHaveText('app.txt')
  await diff.locator('.dl.add', { hasText: 'vier' }).click()
  await expect(diff.locator('.selbar')).toContainText('1 Zeile ausgewählt')
  await diff.getByRole('button', { name: 'Zeilen stagen' }).click()
  await expect.poll(() => git(repo, 'diff', '--cached', '--', 'app.txt')).toContain('+vier')
  let cached = git(repo, 'diff', '--cached', '--', 'app.txt')
  expect(cached).not.toContain('ZWEI')
  expect(cached).not.toContain('-zwei')
  // the rest stays unstaged
  expect(git(repo, 'diff', '--', 'app.txt')).toContain('+ZWEI')

  // untracked file: pick two of its three lines
  await fileRow(page, 'neu.txt', false).click()
  await expect(diff.locator('.dh-title')).toHaveText('neu.txt')
  await diff.locator('.dl.add', { hasText: 'alpha' }).click()
  await diff.locator('.dl.add', { hasText: 'gamma' }).click()
  await expect(diff.locator('.selbar')).toContainText('2 Zeilen ausgewählt')
  await diff.getByRole('button', { name: 'Zeilen stagen' }).click()
  await expect.poll(() => gitMaybe(repo, 'show', ':neu.txt')).toBe('alpha\ngamma')
  expect(git(repo, 'diff', '--', 'neu.txt')).toContain('+beta')

  // unstage a line again from the staged side
  await fileRow(page, 'app.txt', true).click()
  await expect(diff.locator('.dh-sub')).toHaveText('Staged')
  await diff.locator('.dl.add', { hasText: 'vier' }).click()
  await diff.getByRole('button', { name: 'Zeilen unstagen' }).click()
  await expect.poll(() => staged(repo)).toEqual(['neu.txt'])
  expect(git(repo, 'diff', '--', 'app.txt')).toContain('+vier')
})

test('commit and undo it with "Rückgängig"', async ({ start }) => {
  const repo = repoWithChanges('commit')
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  const undo = undoButton(page)
  await expect(undo).toBeDisabled()

  await hoverClick(fileRow(page, 'app.txt', false), 'Stage')
  await expect(fileRow(page, 'app.txt', true)).toBeVisible()
  const commit = page.locator('.cb-commit')
  await expect(commit).toContainText('Commit auf main')
  expect((await commit.boundingBox())!.width).toBeGreaterThanOrEqual(200) // spans the commit card
  await expect(page.locator('.cb-target')).toContainText('main · 1 Datei gestaged')
  await expect(commit).toBeDisabled() // no message yet
  await page.getByPlaceholder('Zusammenfassung (erforderlich)').fill('Zahlen geändert')
  await page.getByPlaceholder('Beschreibung (optional)…').fill('Mit Text im Rumpf.')
  await commit.click()

  await expect(toast(page, 'Commit erstellt')).toBeVisible()
  await expect(commitRow(page, 'Zahlen geändert')).toBeVisible()
  expect(git(repo, 'log', '-1', '--format=%B')).toBe('Zahlen geändert\n\nMit Text im Rumpf.')
  expect(staged(repo)).toEqual([])
  await expect(page.getByPlaceholder('Zusammenfassung (erforderlich)')).toHaveValue('')

  // undo: the commit is gone, its changes are staged again
  await expect(undo).toBeEnabled()
  await expect(undo).toHaveAttribute('title', /Rückgängig: Commit/)
  await undo.click()
  await expect(toast(page, 'Rückgängig gemacht: Commit')).toBeVisible()
  await expect(commitRow(page, 'Zahlen geändert')).toHaveCount(0)
  expect(git(repo, 'log', '-1', '--format=%s')).toBe('App-Datei hinzugefügt')
  await expect(fileRow(page, 'app.txt', true)).toBeVisible()
  expect(staged(repo)).toEqual(['app.txt'])
  await expect(undo).toBeDisabled()
})

test('⌘Z undoes the last action', async ({ start }) => {
  const repo = repoWithChanges('cmdz')
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  await hoverClick(fileRow(page, 'neu.txt', false), 'Stage')
  await expect(fileRow(page, 'neu.txt', true)).toBeVisible()
  await page.getByPlaceholder('Zusammenfassung (erforderlich)').fill('Neue Datei')
  await page.keyboard.press('Meta+Enter')
  await expect(commitRow(page, 'Neue Datei')).toBeVisible()

  // focus outside the text fields, then ⌘Z
  await page.locator('.crow').first().click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await expect(toast(page, 'Rückgängig gemacht: Commit')).toBeVisible()
  await expect(commitRow(page, 'Neue Datei')).toHaveCount(0)
  expect(staged(repo)).toEqual(['neu.txt'])
})

test('discard the changes of a file and delete a new file', async ({ start }) => {
  const repo = repoWithChanges('verwerfen')
  const { page } = await start({ open: repo })
  await waitForRepo(page)

  // the confirmation is answered with "Verwerfen" (see helpers: first button)
  await hoverClick(fileRow(page, 'app.txt', false), 'Änderungen verwerfen')
  await expect(fileRow(page, 'app.txt', false)).toHaveCount(0)
  expect(git(repo, 'status', '--porcelain', '--', 'app.txt')).toBe('')

  await hoverClick(fileRow(page, 'neu.txt', false), 'Änderungen verwerfen')
  await expect(fileRow(page, 'neu.txt', false)).toHaveCount(0)
  expect(git(repo, 'status', '--porcelain')).toBe('')
  await expect(page.locator('.toast:not(.ok)')).toHaveCount(0)
})

test('hover preview: shows the first changed lines as plain rows, not as floating menus', async ({ start }) => {
  const repo = makeRepo('peek', (d) => {
    write(d, 'app.txt', 'eins\nzwei\nDREI\nvier\n')
    git(d, 'add', 'app.txt')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  const peek = page.locator('.peek')
  // the list may re-render right after opening; hover again until the preview shows
  await expect(async () => {
    await page.mouse.move(0, 0)
    await fileRow(page, 'app.txt', true).hover()
    await expect(peek).toContainText('ab Zeile 1', { timeout: 1500 })
  }).toPass({ timeout: 15000 })
  const lines = peek.locator('.peek-line')
  await expect(lines).toHaveCount(5)
  await expect(lines.nth(2)).toHaveText('−drei')
  await expect(lines.nth(3)).toHaveText('+DREI')
  // context rows used to get the context menu's .ctx styles (fixed position, shadow)
  for (const pos of await lines.evaluateAll((els) => els.map((e) => getComputedStyle(e).position))) expect(pos).toBe('static')
})

test('hover preview: floats over a scrolled list instead of moving the rows (no jumping between files)', async ({ start }) => {
  const names = Array.from({ length: 40 }, (_, i) => `datei-${String(i).padStart(2, '0')}.txt`)
  const repo = makeRepo('peek-scroll', (d) => {
    for (const n of names) write(d, n, 'eins\nzwei\ndrei\n')
    git(d, 'add', '.')
    git(d, 'commit', '-q', '-m', 'Viele Dateien')
    for (const n of names) write(d, n, 'eins\nZWEI\ndrei\n')
  })
  const { page } = await start({ open: repo })
  await waitForRepo(page)
  const list = page.locator('.files')
  await expect(fileRow(page, names[39], false)).toBeVisible()
  // scrolled to the very end: this is where a preview in the flow made the rows move
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight))
  const row = fileRow(page, names[37], false)
  const before = await row.boundingBox()
  const height = await list.evaluate((el) => el.scrollHeight)

  const peek = page.locator('.peek')
  const showPeek = () =>
    expect(async () => {
      await page.mouse.move(0, 0)
      await row.hover()
      await expect(peek.locator('.peek-head')).toContainText(names[37], { timeout: 1500 })
    }).toPass({ timeout: 15000 })
  await showPeek()

  // the preview takes no room in the list and the row stays under the mouse
  expect(await list.evaluate((el) => el.scrollHeight)).toBe(height)
  expect((await row.boundingBox())!.y).toBeCloseTo(before!.y, 0)
  expect(await peek.evaluate((el) => getComputedStyle(el).position)).toBe('fixed')
  // and it stays on this file: note every file the preview shows while the mouse rests on the row.
  // The preview may close if another test's window covers this one (the mouse then leaves the
  // window), but it must never show a different file.
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { __peekSeen: string[] }).__peekSeen = [])
    const note = () => {
      const head = document.querySelector('.peek .peek-head span')
      if (head?.textContent) seen.push(head.textContent)
    }
    note()
    new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  await page.waitForTimeout(1200)
  const seen = await page.evaluate(() => (window as unknown as { __peekSeen: string[] }).__peekSeen)
  expect(seen.length).toBeGreaterThan(0)
  expect(new Set(seen)).toEqual(new Set([names[37]]))
  if (!(await peek.isVisible())) await showPeek()
  // it floats next to the hovered row, inside the window
  const box = (await peek.boundingBox())!
  const r = (await row.boundingBox())!
  expect(box.y + box.height <= r.y + 1 || box.y >= r.y + r.height - 1).toBe(true)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? 10_000)
})
