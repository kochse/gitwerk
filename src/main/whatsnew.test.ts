// "What's new" against throwaway repositories: npm test
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Repo } from './git.ts'
import { markSeen, newsText, SeenStore, whatsNew } from './whatsnew.ts'

const dirs: string[] = []
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))

function sh(dir: string, author: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: author,
      GIT_AUTHOR_EMAIL: `${author.toLowerCase()}@example.com`,
      GIT_COMMITTER_NAME: author,
      GIT_COMMITTER_EMAIL: `${author.toLowerCase()}@example.com`
    }
  })
}

async function tmp(): Promise<string> {
  const d = await realpath(await mkdtemp(join(tmpdir(), 'gitwerk-news-')))
  dirs.push(d)
  return d
}

async function commit(dir: string, author: string, file: string, msg: string) {
  await writeFile(join(dir, file), msg + '\n')
  sh(dir, author, 'add', '-A')
  sh(dir, author, 'commit', '-q', '-m', msg)
}

test('first look remembers the tips; later commits, branches and deletions show up', async () => {
  const dir = await tmp()
  sh(dir, 'Test', 'init', '-q', '-b', 'main')
  sh(dir, 'Test', 'config', 'commit.gpgsign', 'false')
  await commit(dir, 'Test', 'a.txt', 'Start')
  sh(dir, 'Test', 'branch', 'old')
  sh(dir, 'Test', 'checkout', '-q', '-b', 'mine')
  const repo = await Repo.open(dir)
  const store = new SeenStore(join(await tmp(), 'seen.json'))

  assert.equal(await whatsNew(store, repo), null, 'first look: nothing new yet')
  assert.equal(await whatsNew(store, repo), null, 'still nothing new')

  // someone else works on main and on a new branch; my own branch is checked out
  sh(dir, 'Test', 'checkout', '-q', 'main')
  await commit(dir, 'Anna', 'b.txt', 'Anna auf main')
  await commit(dir, 'Ben', 'c.txt', 'Ben auf main')
  sh(dir, 'Test', 'checkout', '-q', '-b', 'feature')
  await commit(dir, 'Ben', 'd.txt', 'Ben im Feature')
  sh(dir, 'Test', 'branch', '-q', '-D', 'old')
  sh(dir, 'Test', 'checkout', '-q', 'mine')
  await commit(dir, 'Test', 'e.txt', 'Meins')

  const n = await whatsNew(store, repo)
  assert.ok(n)
  assert.equal(n.defaultBranch, 'main')
  assert.deepEqual(
    n.onDefault.map((c) => c.subject),
    ['Ben auf main', 'Anna auf main']
  )
  assert.deepEqual(
    n.others.map((o) => [o.branch, o.commits.map((c) => c.subject)]),
    [['feature', ['Ben im Feature']]]
  )
  assert.deepEqual(n.added, ['feature'])
  assert.deepEqual(n.removed, ['old'])
  assert.deepEqual(
    n.byAuthor.map((a) => [a.author, a.count]),
    [
      ['Ben', 2],
      ['Anna', 1]
    ]
  )
  assert.equal(n.hashes.length, 3)

  const t = await newsText(store, repo)
  assert.ok(t)
  assert.match(t.log, /Anna auf main \(Anna\)/)
  assert.match(t.log, /Ben im Feature/)
  assert.match(t.diff, /b\.txt/)

  await markSeen(store, repo)
  assert.equal(await whatsNew(store, repo), null, 'nothing new after "Gesehen"')
  // the state survives a restart (a new store reading the same file)
  const again = new SeenStore(store.file)
  assert.equal(await whatsNew(again, repo), null)
  assert.ok(JSON.parse(await readFile(store.file, 'utf8'))[repo.info.path].tips.local.main)
})
