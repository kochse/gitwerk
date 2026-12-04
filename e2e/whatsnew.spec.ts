import { join } from 'node:path'
import { test, expect } from './fixtures'
import { git, makeRepo, tempDir, waitForRepo, write } from './helpers'

/** A commit by someone else (author set per command, the test identity stays untouched). */
function commitAs(dir: string, name: string, file: string, msg: string) {
  write(dir, file, msg + '\n')
  git(dir, 'add', '.')
  git(dir, '-c', `user.name=${name}`, '-c', `user.email=${name.toLowerCase()}@example.invalid`, 'commit', '-q', '-m', msg)
}

test('whatsnew: shows what others pushed since the last look, highlights it, and "Gesehen" clears it', async ({ start }) => {
  const src = makeRepo('news')
  const bare = join(tempDir('origin'), 'origin.git')
  git(src, 'clone', '-q', '--bare', src, bare)
  const work = join(tempDir('work'), 'work')
  git(src, 'clone', '-q', bare, work)
  const other = join(tempDir('other'), 'other')
  git(src, 'clone', '-q', bare, other)

  // first look: Gitwerk only remembers the branch tips
  const first = await start({ open: work })
  await waitForRepo(first.page)
  await expect(first.page.locator('.whatsnew')).toHaveCount(0)
  await first.close()

  // meanwhile two colleagues push
  commitAs(other, 'Anna', 'a.txt', 'Anna: Login repariert')
  commitAs(other, 'Anna', 'b.txt', 'Anna: Tests ergänzt')
  git(other, 'push', '-q', 'origin', 'main')
  git(other, 'switch', '-q', '-c', 'feature/ben')
  commitAs(other, 'Ben', 'c.txt', 'Ben: neue Suche')
  git(other, 'push', '-q', 'origin', 'feature/ben')
  git(work, 'fetch', '-q')

  const { page } = await start({ open: work, userData: first.userData })
  await waitForRepo(page)
  const bar = page.locator('.whatsnew')
  await expect(bar).toContainText('Neu seit deinem letzten Blick')
  await expect(bar).toContainText('2 neue Commits auf origin/main')
  await expect(bar).toContainText('1 neuer Commit auf origin/feature/ben')
  await expect(bar).toContainText('neuer Branch origin/feature/ben')

  // the new commits are highlighted in the history
  await expect(page.locator('.crow.fresh')).toHaveCount(3)
  await expect(page.locator('.crow.fresh', { hasText: 'Anna: Login repariert' })).toHaveCount(1)
  await expect(page.locator('.crow.fresh', { hasText: 'App-Datei hinzugefügt' })).toHaveCount(0)

  // details: grouped by author, commits can be jumped to
  await bar.locator('.wn-toggle').click()
  await expect(bar.locator('.wn-author').nth(0)).toContainText('Anna')
  await expect(bar.locator('.wn-author').nth(0)).toContainText('2 Commits')
  await expect(bar.locator('.wn-author').nth(1)).toContainText('Ben')
  await bar.locator('.wn-commit', { hasText: 'Ben: neue Suche' }).click()
  await expect(page.locator('.crow.sel')).toContainText('Ben: neue Suche')

  await bar.getByRole('button', { name: 'Gesehen' }).click()
  await expect(bar).toHaveCount(0)
  await expect(page.locator('.crow.fresh')).toHaveCount(0)
})

test('whatsnew: "Gesehen" is remembered across restarts', async ({ start }) => {
  const src = makeRepo('news2')
  const bare = join(tempDir('origin'), 'origin.git')
  git(src, 'clone', '-q', '--bare', src, bare)
  const work = join(tempDir('work'), 'work')
  git(src, 'clone', '-q', bare, work)

  const first = await start({ open: work })
  await waitForRepo(first.page)
  await first.close()

  commitAs(src, 'Anna', 'a.txt', 'Anna: Neues')
  git(src, 'push', '-q', bare, 'main')
  git(work, 'fetch', '-q')

  const second = await start({ open: work, userData: first.userData })
  await waitForRepo(second.page)
  await expect(second.page.locator('.whatsnew')).toContainText('1 neuer Commit auf origin/main')
  await second.page.locator('.whatsnew').getByRole('button', { name: 'Gesehen' }).click()
  await expect(second.page.locator('.whatsnew')).toHaveCount(0)
  await second.close()

  const third = await start({ open: work, userData: first.userData })
  await waitForRepo(third.page)
  await expect(third.page.locator('.crow', { hasText: 'Anna: Neues' })).toBeVisible()
  // the check runs right after opening; give it time to (not) show up
  await third.page.waitForTimeout(1500)
  await expect(third.page.locator('.whatsnew')).toHaveCount(0)
})
