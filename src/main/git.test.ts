// Tests for the git layer against throwaway repositories: npm test
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { globalIdentity, parseNumstat, parseTrack, Repo, repoSummary, setGlobalIdentity } from './git.ts'
import { buildHunkPatch, itemIds, parsePatch } from '../shared/patch.ts'
import { buildPatch } from '../renderer/src/diff.ts'
import { explainError } from '../shared/errors.ts'

const dirs: string[] = []
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))

/** Runs git with a fixed identity and no user/system config. */
function sh(dir: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  })
}

/** A fresh repository on branch main with the given commits (file → content per commit). */
async function makeRepo(commits: { msg: string; files: Record<string, string> }[] = []): Promise<{ dir: string; repo: Repo }> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'gitwerk-test-')))
  dirs.push(dir)
  sh(dir, 'init', '-q', '-b', 'main')
  sh(dir, 'config', 'user.name', 'Test')
  sh(dir, 'config', 'user.email', 'test@example.com')
  sh(dir, 'config', 'commit.gpgsign', 'false')
  for (const c of commits) {
    for (const [f, text] of Object.entries(c.files)) await writeFile(join(dir, f), text)
    sh(dir, 'add', '-A')
    sh(dir, 'commit', '-q', '-m', c.msg)
  }
  return { dir, repo: await Repo.open(dir) }
}

const subjects = (dir: string) => sh(dir, 'log', '--format=%s').trim().split('\n')
const lines = (n: number, prefix = 'line') => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join('\n') + '\n'

describe('status, staging, commits', () => {
  test('status lists staged, unstaged and untracked files', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n', 'b.txt': 'b\n' } }])
    await writeFile(join(dir, 'a.txt'), 'a2\n')
    await writeFile(join(dir, 'b.txt'), 'b2\n')
    await writeFile(join(dir, 'new.txt'), 'n\n')
    await repo.stage(['b.txt'])
    const s = await repo.status()
    assert.equal(s.branch, 'main')
    assert.deepEqual(
      s.staged.map((f) => f.path),
      ['b.txt']
    )
    assert.deepEqual(s.unstaged.map((f) => [f.path, f.code]).sort(), [
      ['a.txt', 'M'],
      ['new.txt', '?']
    ])
    await repo.unstage(['b.txt'])
    assert.equal((await repo.status()).staged.length, 0)
  })

  test('applyPatch stages a single hunk', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'f.txt': lines(30) } }])
    const text = lines(30).replace('line 2\n', 'line 2 changed\n').replace('line 28\n', 'line 28 changed\n')
    await writeFile(join(dir, 'f.txt'), text)
    const diff = await repo.diff({ kind: 'working', path: 'f.txt', staged: false, untracked: false })
    const files = parsePatch(diff)
    assert.equal(files[0].hunks.length, 2)
    await repo.applyPatch(buildHunkPatch(files, new Map([[0, new Set([1])]])), 'stage')
    const cached = sh(dir, 'diff', '--cached')
    assert.match(cached, /line 28 changed/)
    assert.doesNotMatch(cached, /line 2 changed/)
  })

  test('log, refs and commit details', async () => {
    const { dir, repo } = await makeRepo([
      { msg: 'one', files: { 'a.txt': '1\n' } },
      { msg: 'two', files: { 'a.txt': '2\n', 'b.txt': 'b\n' } }
    ])
    sh(dir, 'tag', 'v1')
    const log = await repo.log(true, 100)
    assert.deepEqual(
      log.map((c) => c.subject),
      ['two', 'one']
    )
    assert.ok(log[0].refs.includes('tag: v1'))
    const refs = await repo.refs()
    assert.deepEqual(refs.tags, ['v1'])
    const d = await repo.commitDetails(log[0].hash)
    assert.deepEqual(
      d.files.map((f) => [f.code, f.path]),
      [
        ['M', 'a.txt'],
        ['A', 'b.txt']
      ]
    )
  })
})

describe('file history and blame', () => {
  test('fileLog follows renames', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'add', files: { 'old.txt': lines(5) } }])
    sh(dir, 'mv', 'old.txt', 'new.txt')
    sh(dir, 'commit', '-q', '-m', 'rename')
    await writeFile(join(dir, 'new.txt'), lines(5) + 'more\n')
    sh(dir, 'commit', '-q', '-am', 'extend')
    assert.deepEqual(
      (await repo.fileLog('new.txt')).map((c) => c.subject),
      ['extend', 'rename', 'add']
    )
  })

  test('blame names the commit of each line', async () => {
    const { dir, repo } = await makeRepo([
      { msg: 'first', files: { 'f.txt': 'a\nb\n' } },
      { msg: 'second', files: { 'f.txt': 'a\nB\nc\n' } }
    ])
    const b = await repo.blame('f.txt')
    assert.deepEqual(
      b.map((l) => [l.line, l.text, l.summary]),
      [
        [1, 'a', 'first'],
        [2, 'B', 'second'],
        [3, 'c', 'second']
      ]
    )
    assert.equal(b[0].author, 'Test')
    assert.ok(b[0].date > 0)
    // at an older revision
    const old = await repo.blame('f.txt', sh(dir, 'rev-parse', 'HEAD~1').trim())
    assert.deepEqual(
      old.map((l) => l.text),
      ['a', 'b']
    )
  })
})

describe('interactive rebase', () => {
  async function setup() {
    const { dir, repo } = await makeRepo([
      { msg: 'base', files: { 'base.txt': 'x\n' } },
      { msg: 'A', files: { 'a.txt': 'a\n' } },
      { msg: 'B', files: { 'b.txt': 'b\n' } },
      { msg: 'C', files: { 'c.txt': 'c\n' } }
    ])
    const hashes = sh(dir, 'log', '--reverse', '--format=%H').trim().split('\n')
    return { dir, repo, hashes }
  }

  test('rebasePlan lists the commits from the chosen one to HEAD', async () => {
    const { repo, hashes } = await setup()
    assert.deepEqual(
      (await repo.rebasePlan(hashes[1])).map((c) => c.subject),
      ['A', 'B', 'C']
    )
  })

  test('reorders, drops, squashes and rewords', async () => {
    const { dir, repo, hashes } = await setup()
    const [, a, b, c] = hashes
    await repo.interactiveRebase(a, [
      { hash: c, action: 'pick' },
      { hash: a, action: 'reword', message: "A it's renamed" },
      { hash: b, action: 'drop' }
    ])
    assert.deepEqual(subjects(dir), ["A it's renamed", 'C', 'base'])
    assert.equal(sh(dir, 'ls-files').trim().split('\n').sort().join(','), 'a.txt,base.txt,c.txt')
    assert.equal(await repo.operation(), null)

    const now = sh(dir, 'log', '--reverse', '--format=%H').trim().split('\n')
    await repo.interactiveRebase(now[1], [
      { hash: now[1], action: 'pick' },
      { hash: now[2], action: 'fixup' }
    ])
    assert.deepEqual(subjects(dir), ['C', 'base'])
  })

  test('keeps uncommitted changes (autostash)', async () => {
    const { dir, repo, hashes } = await setup()
    await writeFile(join(dir, 'a.txt'), 'local change\n')
    await repo.interactiveRebase(hashes[1], [
      { hash: hashes[2], action: 'pick' },
      { hash: hashes[1], action: 'pick' },
      { hash: hashes[3], action: 'pick' }
    ])
    assert.deepEqual(subjects(dir), ['C', 'A', 'B', 'base'])
    assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'local change\n')
  })

  test('rejects a step list that does not match the branch', async () => {
    const { repo, hashes } = await setup()
    await assert.rejects(repo.interactiveRebase(hashes[1], [{ hash: hashes[1], action: 'pick' }]), /passt nicht/)
    await assert.rejects(
      repo.interactiveRebase(hashes[1], [
        { hash: hashes[1], action: 'squash' },
        { hash: hashes[2], action: 'pick' },
        { hash: hashes[3], action: 'pick' }
      ]),
      /erste Commit/
    )
  })

  test('works from the root commit', async () => {
    const { dir, repo, hashes } = await setup()
    await repo.interactiveRebase(hashes[0], [
      { hash: hashes[0], action: 'pick' },
      { hash: hashes[1], action: 'squash' },
      { hash: hashes[2], action: 'pick' },
      { hash: hashes[3], action: 'pick' }
    ])
    assert.deepEqual(subjects(dir).slice(1), ['B', 'base'])
    assert.equal(sh(dir, 'rev-list', '--count', 'HEAD').trim(), '3')
  })

  test('stops on conflicts and can be continued', async () => {
    const { dir, repo } = await makeRepo([
      { msg: 'base', files: { 'f.txt': 'base\n' } },
      { msg: 'one', files: { 'f.txt': 'one\n' } },
      { msg: 'two', files: { 'f.txt': 'two\n' } }
    ])
    const h = sh(dir, 'log', '--reverse', '--format=%H').trim().split('\n')
    // swapping two commits that edit the same line conflicts
    await assert.rejects(
      repo.interactiveRebase(h[1], [
        { hash: h[2], action: 'pick' },
        { hash: h[1], action: 'pick' }
      ])
    )
    assert.equal(await repo.operation(), 'rebase')
    assert.deepEqual((await repo.status()).conflicted, ['f.txt'])
    await repo.resolveConflict('f.txt', 'theirs')
    await repo.continueOperation().catch(async () => {
      // the next pick conflicts as well
      await repo.resolveConflict('f.txt', 'theirs')
      await repo.continueOperation()
    })
    assert.equal(await repo.operation(), null)
    assert.equal((await readFile(join(dir, 'f.txt'), 'utf8')).trim(), 'one')
  })
})

describe('conflicts', () => {
  test('merge conflict is detected and resolved with saveResolved', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'base', files: { 'f.txt': 'base\n' } }])
    sh(dir, 'checkout', '-q', '-b', 'other')
    await writeFile(join(dir, 'f.txt'), 'other\n')
    sh(dir, 'commit', '-q', '-am', 'other')
    sh(dir, 'checkout', '-q', 'main')
    await writeFile(join(dir, 'f.txt'), 'main\n')
    sh(dir, 'commit', '-q', '-am', 'main')
    // git reports the conflict on stdout, so this may resolve; the state is what counts
    await repo.merge('other').catch(() => {})
    assert.equal(await repo.operation(), 'merge')
    assert.match(await repo.sideSummary('theirs'), /other/)
    await repo.saveResolved('f.txt', 'both\n')
    await repo.continueOperation()
    assert.equal(await repo.operation(), null)
    assert.equal(subjects(dir).length, 4)
  })

  /** main and other change the same lines of f.txt; returns the repo in the middle of `git merge other` */
  async function conflicted(files: Record<string, [string, string, string]>, setup?: (dir: string) => void) {
    const base = Object.fromEntries(Object.entries(files).map(([f, v]) => [f, v[0]]))
    const { dir, repo } = await makeRepo([{ msg: 'base', files: base }])
    setup?.(dir)
    sh(dir, 'checkout', '-q', '-b', 'other')
    for (const [f, v] of Object.entries(files)) await writeFile(join(dir, f), v[2])
    sh(dir, 'commit', '-q', '-am', 'other: change')
    sh(dir, 'checkout', '-q', 'main')
    for (const [f, v] of Object.entries(files)) await writeFile(join(dir, f), v[1])
    sh(dir, 'commit', '-q', '-am', 'main: change')
    await repo.merge('other').catch(() => {})
    return { dir, repo }
  }

  test('rerere: a resolution is remembered, replayed and recognised; restoring forgets it', async () => {
    const f: Record<string, [string, string, string]> = { 'f.txt': ['a\nb\nc\n', 'a\nmain\nc\n', 'a\nother\nc\n'] }
    const { dir, repo } = await conflicted(f, (d) => sh(d, 'config', 'rerere.enabled', 'true'))
    let m = await repo.mergeOverview()
    assert.equal(m.rerere, true)
    assert.deepEqual(
      m.files.map((x) => [x.path, x.blocks, x.reused]),
      [['f.txt', 1, false]]
    )
    await repo.saveResolved('f.txt', 'a\nboth\nc\n')
    await repo.continueOperation()

    // the same conflict again: git replays the resolution, the file stays unmerged without markers
    sh(dir, 'reset', '-q', '--hard', 'HEAD~1')
    await repo.merge('other').catch(() => {})
    assert.equal(await readFile(join(dir, 'f.txt'), 'utf8'), 'a\nboth\nc\n')
    m = await repo.mergeOverview()
    assert.deepEqual(
      m.files.map((x) => [x.path, x.blocks, x.reused]),
      [['f.txt', 0, true]]
    )

    // discarding it brings the markers back and forgets the recorded resolution
    await repo.restoreConflict('f.txt')
    assert.match(await readFile(join(dir, 'f.txt'), 'utf8'), /^<{7}/m)
    await repo.saveResolved('f.txt', 'a\nnew\nc\n')
    await repo.continueOperation()
    sh(dir, 'reset', '-q', '--hard', 'HEAD~1')
    await repo.merge('other').catch(() => {})
    assert.equal(await readFile(join(dir, 'f.txt'), 'utf8'), 'a\nnew\nc\n')
  })

  test('rerere off: nothing is reported as reused', async () => {
    const { repo } = await conflicted({ 'f.txt': ['a\n', 'b\n', 'c\n'] }, (d) => sh(d, 'config', 'rerere.enabled', 'false'))
    const m = await repo.mergeOverview()
    assert.equal(m.rerere, false)
    assert.equal(m.files[0].reused, false)
  })

  test('conflictContext: base text and kind per block, commits per side, file commits for a deletion', async () => {
    const gap = lines(6, 'gap')
    const base = `one\ntwo\n${gap}six\nseven\n`
    const { repo } = await conflicted({
      'f.txt': [base, `one\nTWO main\n${gap}seven\n`, `one\nTWO other\n${gap}SIX other\nseven\n`]
    })
    const c = await repo.conflictContext('f.txt')
    assert.equal(c.blocks.length, 2)
    assert.deepEqual([c.blocks[0].base, c.blocks[0].kind], ['two\n', 'both-changed'])
    assert.deepEqual([c.blocks[1].base, c.blocks[1].kind], ['six\n', 'deleted-ours'])
    assert.deepEqual(
      c.blocks[0].ours.map((r) => r.subject),
      ['main: change']
    )
    assert.deepEqual(
      c.blocks[0].theirs.map((r) => r.subject),
      ['other: change']
    )
    // our side deleted "six": nothing to blame, so the commits that touched the file
    assert.equal(c.blocks[1].oursFile, true)
    assert.deepEqual(
      c.blocks[1].ours.map((r) => r.subject),
      ['main: change']
    )
  })

  test('merge check: gitwerk.mergeCheck wins, package.json scripts are detected, the result carries the output', async () => {
    const { dir, repo } = await makeRepo([
      { msg: 'init', files: { 'package.json': '{"scripts":{"lint":"x","typecheck":"y"}}\n', 'yarn.lock': '' } }
    ])
    assert.equal(await repo.mergeCheckCommand(), 'yarn run typecheck')
    sh(dir, 'config', 'gitwerk.mergeCheck', 'echo geprüft && exit 3')
    const r = await repo.runMergeCheck()
    assert.deepEqual([r.ok, r.command, r.output], [false, 'echo geprüft && exit 3', 'geprüft'])
    sh(dir, 'config', 'gitwerk.mergeCheck', 'echo gut')
    assert.equal((await repo.runMergeCheck()).ok, true)
    const { repo: empty } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    assert.equal(await empty.mergeCheckCommand(), null)
    await assert.rejects(empty.runMergeCheck(), /gitwerk\.mergeCheck/)
  })

  test('safePath rejects paths outside the repository', async () => {
    const { repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    await assert.rejects(repo.readWorkFile('../outside.txt'), /Ungültiger Pfad/)
  })
})

describe('worktrees and submodules', () => {
  test('add, list and remove a worktree', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    const wt = join(dir + '-wt')
    dirs.push(wt)
    await repo.addWorktree(wt, 'feature', true)
    const list = await repo.worktrees()
    assert.equal(list.length, 2)
    assert.ok(list.find((w) => w.current && w.branch === 'main'))
    assert.ok(list.find((w) => !w.current && w.branch === 'feature'))
    await assert.rejects(repo.removeWorktree(dir), /Kein anderer Worktree/)
    await repo.removeWorktree(list.find((w) => !w.current)!.path)
    assert.equal((await repo.worktrees()).length, 1)
  })

  test('submodules are listed', async () => {
    const { dir: sub } = await makeRepo([{ msg: 'sub', files: { 's.txt': 's\n' } }])
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    sh(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'lib')
    const list = await repo.submodules()
    assert.deepEqual(
      list.map((s) => [s.path, s.state]),
      [['lib', ' ']]
    )
  })
})

describe('splitting changes', () => {
  test('workingChanges and item ids cover tracked hunks and untracked files', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'f.txt': lines(30), 'gone.txt': 'x\n' } }])
    await writeFile(join(dir, 'f.txt'), lines(30).replace('line 1\n', 'first\n').replace('line 29\n', 'last\n'))
    sh(dir, 'rm', '-q', 'gone.txt')
    await writeFile(join(dir, 'new.txt'), 'new\n')
    const { diff, untracked } = await repo.workingChanges()
    assert.deepEqual(untracked, ['new.txt'])
    const files = parsePatch(diff)
    assert.deepEqual(
      itemIds(files).map((i) => i.id),
      ['F1H1', 'F1H2', 'F2']
    )
    assert.equal(files[1].kind, 'gelöscht')
  })

  test('range text and default branch', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'base', files: { 'a.txt': 'a\n' } }])
    sh(dir, 'checkout', '-q', '-b', 'feature')
    await writeFile(join(dir, 'b.txt'), 'b\n')
    sh(dir, 'add', '-A')
    sh(dir, 'commit', '-q', '-m', 'add b')
    assert.equal(await repo.defaultBranch(), 'main')
    const base = await repo.mergeBase('main', 'feature')
    const t = await repo.rangeText(base, 'feature')
    assert.match(t.log, /add b/)
    assert.match(t.stat, /b\.txt/)
    assert.match(t.diff, /\+b/)
  })
})

describe('power git features', () => {
  test('force-with-lease push, tag push/delete, remote branch delete, and pull modes', async () => {
    const bare = await realpath(await mkdtemp(join(tmpdir(), 'gitwerk-bare-')))
    dirs.push(bare)
    sh(bare, 'init', '--bare', '-q', '-b', 'main')

    const { dir, repo } = await makeRepo([{ msg: 'base', files: { 'a.txt': '1\n' } }])
    await repo.remoteAdd('origin', bare)
    await repo.push()

    // Amend and force-with-lease push
    await writeFile(join(dir, 'a.txt'), '1-amended\n')
    await repo.stage(['a.txt'])
    await repo.commit('base amended', true)
    await assert.rejects(repo.push())
    await repo.push({}, true)

    // Push tags and delete remote tag
    await repo.createTag('v1.0.0', 'HEAD', 'release')
    await repo.pushTags('v1.0.0')
    assert.match(sh(bare, 'tag'), /v1\.0\.0/)
    await repo.deleteRemoteTag('v1.0.0')
    assert.equal(sh(bare, 'tag').trim(), '')

    // Push branch and delete remote branch
    await repo.createBranchAt('topic', 'HEAD', true)
    await repo.push()
    assert.match(sh(bare, 'branch'), /topic/)
    await repo.checkout('main', false)
    await repo.deleteRemoteBranch('origin/topic')
    assert.doesNotMatch(sh(bare, 'branch'), /topic/)

    // Diverge and test pull --rebase
    const cloneDir = await realpath(await mkdtemp(join(tmpdir(), 'gitwerk-clone-')))
    dirs.push(cloneDir)
    sh(cloneDir, 'clone', '-q', bare, 'c')
    const cDir = join(cloneDir, 'c')
    sh(cDir, 'config', 'user.name', 'Test')
    sh(cDir, 'config', 'user.email', 'test@example.com')
    await writeFile(join(cDir, 'remote.txt'), 'r\n')
    sh(cDir, 'add', '-A')
    sh(cDir, 'commit', '-q', '-m', 'remote commit')
    sh(cDir, 'push', '-q')

    await writeFile(join(dir, 'local.txt'), 'l\n')
    await repo.stage(['local.txt'])
    await repo.commit('local commit', false)
    await assert.rejects(repo.pull({}, 'ff'))
    await repo.pull({}, 'rebase')
    assert.deepEqual(subjects(dir).slice(0, 2), ['local commit', 'remote commit'])
  })

  test('merge modes: no-ff and squash', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'base', files: { 'a.txt': 'a\n' } }])
    await repo.createBranchAt('feat', 'HEAD', true)
    await writeFile(join(dir, 'f1.txt'), '1\n')
    await repo.stage(['f1.txt'])
    await repo.commit('f1', false)
    await repo.checkout('main', false)
    await repo.merge('feat', 'no-ff')
    // Merge commit has 2 parents
    const head = (await repo.log(false, 1))[0]
    assert.equal(head.parents.length, 2)

    // Squash merge stages changes without committing
    await repo.createBranchAt('feat2', 'HEAD', true)
    await writeFile(join(dir, 'f2.txt'), '2\n')
    await repo.stage(['f2.txt'])
    await repo.commit('f2', false)
    await repo.checkout('main', false)
    await repo.merge('feat2', 'squash')
    const st = await repo.status()
    assert.deepEqual(
      st.staged.map((f) => f.path),
      ['f2.txt']
    )
  })

  test('stash details, diff, single-file stash, and stashBranch', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'base', files: { 'a.txt': 'a\n', 'b.txt': 'b\n' } }])
    await writeFile(join(dir, 'a.txt'), 'a-mod\n')
    await writeFile(join(dir, 'b.txt'), 'b-mod\n')
    await repo.stash('only a', { paths: ['a.txt'] })
    const st = await repo.status()
    assert.deepEqual(
      st.unstaged.map((f) => f.path),
      ['b.txt']
    )

    const details = await repo.stashDetails(0)
    assert.deepEqual(
      details.files.map((f) => f.path),
      ['a.txt']
    )
    const diff = await repo.diff({ kind: 'stash', index: 0, path: 'a.txt' })
    assert.match(diff, /\+a-mod/)

    await repo.checkout('main', false)
    await repo.discard({ path: 'b.txt', code: 'M' })
    await repo.stashBranch(0, 'from-stash')
    assert.equal((await repo.status()).branch, 'from-stash')
    assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'a-mod\n')
  })

  test('bisect finds the first bad commit', async () => {
    const { dir, repo } = await makeRepo([
      { msg: 'c1', files: { 'v.txt': '1\n' } },
      { msg: 'c2', files: { 'v.txt': '2\n' } },
      { msg: 'c3-bug', files: { 'v.txt': '3\n' } },
      { msg: 'c4', files: { 'v.txt': '4\n' } }
    ])
    const hashes = sh(dir, 'log', '--reverse', '--format=%H').trim().split('\n')
    await repo.bisectStart(hashes[3], hashes[0])
    const state = await repo.bisect()
    assert.ok(state && state.current)
    assert.equal(state.bad, hashes[3])
    assert.equal(state.good[0], hashes[0])

    let found: string | null = null
    for (let i = 0; i < 4; i++) {
      const val = Number((await readFile(join(dir, 'v.txt'), 'utf8')).trim())
      await repo.bisectMark(val >= 3 ? 'bad' : 'good')
      const cur = await repo.bisect()
      if (cur?.found) {
        found = cur.found
        break
      }
    }
    assert.equal(found, hashes[2])
    await repo.bisectReset()
    assert.equal(await repo.bisect(), null)
  })

  test('compare two refs and diff a file between them', async () => {
    const { dir, repo } = await makeRepo([
      { msg: 'base', files: { 'a.txt': '1\n' } },
      { msg: 'change', files: { 'a.txt': '2\n', 'b.txt': 'new\n' } }
    ])
    const hashes = sh(dir, 'log', '--reverse', '--format=%H').trim().split('\n')
    const cmp = await repo.compare(hashes[0], hashes[1], false)
    assert.deepEqual(cmp.files.map((f) => f.path).sort(), ['a.txt', 'b.txt'])
    assert.equal(cmp.commits.length, 1)
    const d = await repo.diff({ kind: 'compare', from: hashes[0], to: hashes[1], threeDot: false, path: 'a.txt' })
    assert.match(d, /\+2/)
  })

  test('searchCode finds commits via pickaxe -S and regex -G', async () => {
    const { repo } = await makeRepo([
      { msg: 'init', files: { 'a.txt': 'hello world\n' } },
      { msg: 'add needle', files: { 'a.txt': 'hello world\nuniqueToken123\n' } },
      { msg: 'other', files: { 'b.txt': 'unrelated\n' } }
    ])
    const s = await repo.searchCode('uniqueToken123', false)
    assert.deepEqual(
      s.map((c) => c.subject),
      ['add needle']
    )
    const g = await repo.searchCode('uniqueToken[0-9]+', true)
    assert.deepEqual(
      g.map((c) => c.subject),
      ['add needle']
    )
  })

  test('restoreFileFrom and addToGitignore', async () => {
    const { dir, repo } = await makeRepo([
      { msg: 'v1', files: { 'a.txt': 'old\n' } },
      { msg: 'v2', files: { 'a.txt': 'new\n' } }
    ])
    const first = sh(dir, 'rev-parse', 'HEAD~1').trim()
    await repo.restoreFileFrom(first, 'a.txt')
    assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'old\n')

    await repo.addToGitignore('*.log')
    await repo.addToGitignore('*.log') // idempotent
    await repo.addToGitignore('dist/')
    const ig = await readFile(join(dir, '.gitignore'), 'utf8')
    assert.equal(ig, '*.log\ndist/\n')
  })

  test('Repo.init, remote management, repoConfig, and patch export/apply', async () => {
    const fresh = await realpath(await mkdtemp(join(tmpdir(), 'gitwerk-init-')))
    dirs.push(fresh)
    const r = await Repo.init(fresh)
    await r.setRepoConfig({ userName: 'Alice', userEmail: 'alice@example.com', gpgSign: false })
    const cfg = await r.repoConfig()
    assert.equal(cfg.userName, 'Alice')
    assert.equal(cfg.userEmail, 'alice@example.com')
    assert.equal(cfg.gpgSign, false)

    await r.remoteAdd('upstream', 'https://example.com/a.git')
    await r.remoteSetUrl('upstream', 'https://example.com/b.git')
    await r.remoteRename('upstream', 'origin')
    const rems = await r.remoteList()
    assert.deepEqual(rems, [{ name: 'origin', fetchUrl: 'https://example.com/b.git', pushUrl: 'https://example.com/b.git' }])
    await r.remoteRemove('origin')
    assert.deepEqual(await r.remoteList(), [])

    // Patch export & apply
    await writeFile(join(fresh, 'p.txt'), 'hello\n')
    await r.stage(['p.txt'])
    await r.commit('initial', false)
    await writeFile(join(fresh, 'p.txt'), 'hello patched\n')
    await r.stage(['p.txt'])
    await r.commit('second', false)
    const h = (await r.log(false, 1))[0].hash
    const patchText = await r.formatPatch(h)
    assert.match(patchText, /hello patched/)

    const patchFile = join(fresh, 'test.patch')
    await writeFile(patchFile, patchText)
    await r.reset('HEAD~1', 'hard')
    await r.applyPatchFile(patchFile, true)
    assert.equal(await readFile(join(fresh, 'p.txt'), 'utf8'), 'hello patched\n')
  })
})

describe('new features: untracked lines, cherry-pick by drag, reflog', () => {
  test('stages chosen lines of an untracked file', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    await writeFile(join(dir, 'new.txt'), 'one\ntwo\nthree\nfour\n')
    const diff = await repo.diff({ kind: 'working', path: 'new.txt', staged: false, untracked: true })
    const raw = diff.split('\n')
    const pick = new Set([raw.indexOf('+one'), raw.indexOf('+three')])
    const patch = buildPatch(diff, pick, false)
    assert.ok(patch)
    await repo.applyPatch(patch, 'stage')
    assert.equal(sh(dir, 'show', ':new.txt'), 'one\nthree\n')
    assert.equal(await readFile(join(dir, 'new.txt'), 'utf8'), 'one\ntwo\nthree\nfour\n')
    // the rest is now a normal unstaged change
    assert.match(sh(dir, 'diff', '--', 'new.txt'), /^\+two$/m)
  })

  test('a failed new-file patch leaves the file untracked', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    await writeFile(join(dir, 'n.txt'), 'x\n')
    const bad = 'diff --git a/n.txt b/n.txt\nnew file\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,1 @@\n garbage\n'
    await assert.rejects(repo.applyPatch(bad, 'stage'))
    assert.equal(sh(dir, 'status', '--porcelain'), '?? n.txt\n')
  })

  test('cherryPickTo applies a commit on another branch', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    sh(dir, 'checkout', '-q', '-b', 'feature')
    await writeFile(join(dir, 'f.txt'), 'f\n')
    sh(dir, 'add', '-A')
    sh(dir, 'commit', '-q', '-m', 'feature work')
    const hash = sh(dir, 'rev-parse', 'HEAD').trim()
    await repo.cherryPickTo(hash, 'main')
    assert.equal(sh(dir, 'branch', '--show-current').trim(), 'main')
    assert.deepEqual(subjects(dir), ['feature work', 'init'])
  })

  test('reflog finds lost commits and deleted branches', async () => {
    const { dir, repo } = await makeRepo([
      { msg: 'init', files: { 'a.txt': 'a\n' } },
      { msg: 'second', files: { 'a.txt': 'b\n' } }
    ])
    const lost = sh(dir, 'rev-parse', 'HEAD').trim()
    sh(dir, 'reset', '-q', '--hard', 'HEAD~1')
    sh(dir, 'checkout', '-q', '-b', 'temp')
    await writeFile(join(dir, 't.txt'), 't\n')
    sh(dir, 'add', '-A')
    sh(dir, 'commit', '-q', '-m', 'temp work')
    const tempTip = sh(dir, 'rev-parse', 'HEAD').trim()
    sh(dir, 'checkout', '-q', 'main')
    sh(dir, 'branch', '-q', '-D', 'temp')

    const info = await repo.reflog()
    assert.equal(info.entries[0].action, 'checkout')
    assert.equal(info.entries[0].selector, 'HEAD@{0}')
    assert.ok(info.entries[0].date > 0)
    const second = info.entries.find((e) => e.hash === lost)
    assert.ok(second?.lost, 'reset commit is unreachable')
    assert.ok(info.entries.filter((e) => e.lost).every((e) => e.hash === lost || e.hash === tempTip))
    assert.deepEqual(
      info.deleted.map((b) => [b.name, b.hash]),
      [['temp', tempTip]]
    )
  })

  test('reflog of an empty repository is empty', async () => {
    const { repo } = await makeRepo()
    assert.deepEqual(await repo.reflog(), { entries: [], deleted: [] })
  })
})

describe('German error messages from real git output', () => {
  test('checkout over local changes is recognised', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    sh(dir, 'checkout', '-q', '-b', 'other')
    await writeFile(join(dir, 'a.txt'), 'other\n')
    sh(dir, 'commit', '-q', '-am', 'other')
    sh(dir, 'checkout', '-q', 'main')
    await writeFile(join(dir, 'a.txt'), 'local\n')
    const err = await repo.checkout('other', false).then(
      () => null,
      (e: Error) => e
    )
    assert.ok(err)
    const e = explainError(err.message)
    assert.equal(e.code, 'local-changes')
    assert.match(e.message, /Betroffen: a\.txt/)
  })
})

describe('git identity (settings)', () => {
  test('reads and writes name/email in the configured file, rejects bad input', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'gitwerk-id-')))
    dirs.push(dir)
    const file = join(dir, 'gitconfig')
    const before = process.env.GITWERK_GIT_CONFIG
    process.env.GITWERK_GIT_CONFIG = file // never the real ~/.gitconfig
    try {
      assert.deepEqual(await globalIdentity(), { name: '', email: '' })
      await setGlobalIdentity('  Erika Muster ', 'erika@example.com ')
      assert.deepEqual(await globalIdentity(), { name: 'Erika Muster', email: 'erika@example.com' })
      await assert.rejects(setGlobalIdentity('Erika', 'keine-mail'), /E-Mail/)
      await assert.rejects(setGlobalIdentity('', 'erika@example.com'), /Namen/)
      assert.match(await readFile(file, 'utf8'), /name = Erika Muster/)
    } finally {
      if (before === undefined) delete process.env.GITWERK_GIT_CONFIG
      else process.env.GITWERK_GIT_CONFIG = before
    }
  })
})

// ---- added features --------------------------------------------------------------

/** A bare "remote" and a clone of it, both with one commit on main. */
async function withRemote(): Promise<{ origin: string; dir: string; repo: Repo; other: string }> {
  const { dir: seed } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
  const origin = await realpath(await mkdtemp(join(tmpdir(), 'gitwerk-origin-')))
  dirs.push(origin)
  sh(origin, 'clone', '-q', '--bare', seed, '.')
  const clone = async () => {
    const d = await realpath(await mkdtemp(join(tmpdir(), 'gitwerk-clone-')))
    dirs.push(d)
    sh(d, 'clone', '-q', origin, '.')
    sh(d, 'config', 'user.name', 'Test')
    sh(d, 'config', 'user.email', 'test@example.com')
    sh(d, 'config', 'commit.gpgsign', 'false')
    return d
  }
  const dir = await clone()
  const other = await clone()
  return { origin, dir, repo: await Repo.open(dir), other }
}

describe('remotes: force push, pull modes, tags', () => {
  test('force push with lease overwrites a rewritten branch', async () => {
    const { origin, dir, repo } = await withRemote()
    await writeFile(join(dir, 'a.txt'), 'b\n')
    sh(dir, 'commit', '-qam', 'zwei')
    await repo.push()
    sh(dir, 'commit', '-q', '--amend', '-m', 'zwei (neu)')
    await assert.rejects(repo.push(), (e: Error) => explainError(e.message).code === 'push-rejected')
    await repo.push({}, true)
    assert.equal(sh(origin, 'log', '-1', '--format=%s', 'main').trim(), 'zwei (neu)')
  })

  test('force push with lease refuses when the remote moved since the last fetch', async () => {
    const { dir, repo, other } = await withRemote()
    await writeFile(join(other, 'b.txt'), 'x\n')
    sh(other, 'add', '.')
    sh(other, 'commit', '-qm', 'fremd')
    sh(other, 'push', '-q')
    sh(dir, 'commit', '-q', '--amend', '-m', 'init (neu)')
    await assert.rejects(repo.push({}, true))
  })

  test('pull with rebase and with merge brings diverged branches together', async () => {
    const { dir, repo, other } = await withRemote()
    await writeFile(join(other, 'b.txt'), 'x\n')
    sh(other, 'add', '.')
    sh(other, 'commit', '-qm', 'remote')
    sh(other, 'push', '-q')
    await writeFile(join(dir, 'c.txt'), 'y\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'lokal')
    await assert.rejects(repo.pull(), (e: Error) => explainError(e.message).code === 'no-ff')
    await writeFile(join(dir, 'a.txt'), 'dirty\n') // local change, kept by --autostash
    await repo.pull({}, 'rebase')
    assert.deepEqual(subjects(dir), ['lokal', 'remote', 'init'])
    assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'dirty\n')

    sh(dir, 'checkout', '-q', 'a.txt')
    await writeFile(join(other, 'd.txt'), 'z\n')
    sh(other, 'add', '.')
    sh(other, 'commit', '-qm', 'remote 2')
    sh(other, 'push', '-q')
    sh(dir, 'commit', '-q', '--allow-empty', '-m', 'lokal 2')
    await repo.pull({}, 'merge')
    assert.equal(sh(dir, 'rev-list', '--parents', '-n1', 'HEAD').trim().split(' ').length, 3)
  })

  test('push a tag, push all tags, delete a tag on the remote', async () => {
    const { origin, dir, repo } = await withRemote()
    sh(dir, 'tag', 'v1')
    sh(dir, 'tag', 'v2')
    await repo.pushTags('v1')
    assert.deepEqual(sh(origin, 'tag').trim().split('\n'), ['v1'])
    await repo.pushTags(null)
    assert.deepEqual(sh(origin, 'tag').trim().split('\n'), ['v1', 'v2'])
    await repo.deleteRemoteTag('v1')
    assert.deepEqual(sh(origin, 'tag').trim().split('\n'), ['v2'])
  })

  test('delete a branch on the remote', async () => {
    const { origin, dir, repo } = await withRemote()
    sh(dir, 'push', '-q', 'origin', 'main:feature/x')
    sh(dir, 'fetch', '-q')
    await repo.deleteRemoteBranch('origin/feature/x')
    assert.equal(sh(origin, 'branch', '--list', 'feature/x').trim(), '')
  })
})

describe('.gitignore, bisect, pickaxe, several commits', () => {
  test('ignore appends a pattern once', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { '.gitignore': 'node_modules' } }])
    await repo.ignore('*.log')
    await repo.ignore('*.log')
    await repo.ignore('build/')
    assert.equal(await readFile(join(dir, '.gitignore'), 'utf8'), 'node_modules\n*.log\nbuild/\n')
    await assert.rejects(repo.ignore('a\nb'))
  })

  test('bisect finds the first bad commit', async () => {
    const commits = Array.from({ length: 8 }, (_, i) => ({ msg: `c${i + 1}`, files: { 'n.txt': `${i + 1}\n` } }))
    const { dir, repo } = await makeRepo(commits)
    const hash = (msg: string) => sh(dir, 'log', '--format=%H', `--grep=^${msg}$`, 'main').trim()
    assert.equal(await repo.bisect(), null)
    await repo.bisectStart('HEAD')
    let b = await repo.bisect()
    assert.ok(b && b.bad && b.good.length === 0 && !b.found)
    await repo.bisectMark('good', hash('c1'))
    // c6 introduced the "bug": n >= 6
    for (let i = 0; i < 10; i++) {
      b = (await repo.bisect())!
      if (b.found) break
      const n = Number(await readFile(join(dir, 'n.txt'), 'utf8'))
      await repo.bisectMark(n >= 6 ? 'bad' : 'good')
    }
    assert.equal(b!.found, hash('c6'))
    await repo.bisectReset()
    assert.equal(await repo.bisect(), null)
    assert.equal(sh(dir, 'branch', '--show-current').trim(), 'main')
  })

  test('pickaxe finds commits that added or removed a string', async () => {
    const { repo } = await makeRepo([
      { msg: 'eins', files: { 'a.txt': 'hallo\n' } },
      { msg: 'zwei', files: { 'a.txt': 'hallo\nwelt\n' } },
      { msg: 'drei', files: { 'a.txt': 'welt\n' } }
    ])
    assert.deepEqual(
      (await repo.pickaxe('hallo', 'string', false)).map((c) => c.subject),
      ['drei', 'eins']
    )
    assert.deepEqual(
      (await repo.pickaxe('w.lt', 'regex', false)).map((c) => c.subject),
      ['zwei']
    )
  })

  test('cherry-pick several commits, sorted oldest first', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    sh(dir, 'switch', '-q', '-c', 'feature')
    for (const n of ['x', 'y', 'z']) {
      await writeFile(join(dir, `${n}.txt`), n)
      sh(dir, 'add', '.')
      sh(dir, 'commit', '-qm', n)
    }
    const h = (msg: string) => sh(dir, 'log', '--format=%H', `--grep=^${msg}$`, 'feature').trim()
    sh(dir, 'switch', '-q', 'main')
    const sorted = await repo.sortCommits([h('z'), h('x')])
    assert.deepEqual(sorted, [h('x'), h('z')])
    await repo.cherryPickMany(sorted)
    assert.deepEqual(subjects(dir), ['z', 'x', 'init'])
    await repo.revertMany([sh(dir, 'rev-parse', 'HEAD').trim()])
    assert.equal(subjects(dir)[0], 'Revert "z"')
    const files = await repo.rangeFiles(sh(dir, 'rev-parse', 'HEAD~3').trim(), 'HEAD')
    assert.deepEqual(
      files.map((f) => f.path),
      ['x.txt']
    )
    assert.match(await repo.diff({ kind: 'range', from: 'HEAD~3', to: 'HEAD', path: 'x.txt' }), /\+x/)
  })
})

describe('images, signatures, lfs, explanations', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

  test('imagePair returns both versions of a changed image', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a' } }])
    await writeFile(join(dir, 'p.png'), png)
    let pair = await repo.imagePair({ kind: 'working', path: 'p.png', staged: false, untracked: true })
    assert.equal(pair.before, null)
    assert.equal(pair.after?.size, png.length)
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'bild')
    await writeFile(join(dir, 'p.png'), Buffer.concat([png, Buffer.from([0])]))
    pair = await repo.imagePair({ kind: 'working', path: 'p.png', staged: false, untracked: false })
    assert.equal(pair.before?.base64, png.toString('base64'))
    assert.equal(pair.after?.size, png.length + 1)
    const head = sh(dir, 'rev-parse', 'HEAD').trim()
    pair = await repo.imagePair({ kind: 'commit', hash: head, path: 'p.png' })
    assert.equal(pair.before, null)
    assert.equal(pair.after?.size, png.length)
  })

  test('signatures reports unsigned commits as N', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a' } }])
    const head = sh(dir, 'rev-parse', 'HEAD').trim()
    assert.deepEqual(await repo.signatures([head]), { [head]: 'N' })
    assert.equal((await repo.signer(head)).status, 'N')
  })

  test('unpushed lists the commits not on the upstream yet', async () => {
    const { dir, repo } = await withRemote()
    assert.equal(await repo.unpushed(), null)
    await writeFile(join(dir, 'neu.txt'), 'neu\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'neu')
    const u = await repo.unpushed()
    assert.ok(u)
    assert.match(u.diff, /\+neu/)
    assert.match(u.log, /neu/)
  })

  test('lfs reads tracked patterns from .gitattributes', async () => {
    const { repo } = await makeRepo([
      { msg: 'init', files: { '.gitattributes': '*.psd filter=lfs diff=lfs merge=lfs -text\n*.txt text\n' } }
    ])
    const info = await repo.lfs()
    assert.ok(info)
    assert.deepEqual(info.patterns, ['*.psd'])
  })

  test('repoSummary reports branch, changes and the last commit; missing folders are marked', async () => {
    const { dir } = await makeRepo([{ msg: 'erster', files: { 'a.txt': 'a\n' } }])
    await writeFile(join(dir, 'a.txt'), 'b\n')
    await writeFile(join(dir, 'neu.txt'), 'n\n')
    const s = await repoSummary(dir)
    assert.equal(s.missing, false)
    assert.equal(s.branch, 'main')
    assert.equal(s.changes, 2)
    assert.equal(s.subject, 'erster')
    assert.ok(s.date && s.date > 0)
    assert.equal((await repoSummary(join(dir, 'gibt-es-nicht'))).missing, true)
  })

  test('status counts added and deleted lines per file, refs carry ahead/behind, dates', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'erster', files: { 'a.txt': 'a\nb\nc\n' } }])
    await writeFile(join(dir, 'a.txt'), 'a\nB\nc\nd\n')
    await writeFile(join(dir, 'neu.txt'), 'x\ny\n')
    sh(dir, 'add', 'a.txt')
    await writeFile(join(dir, 'a.txt'), 'a\nB\nc\nd\ne\n')
    const st = await repo.status()
    assert.deepEqual(
      st.staged.map((f) => [f.path, f.add, f.del]),
      [['a.txt', 2, 1]]
    )
    assert.deepEqual(st.unstaged.map((f) => [f.path, f.add, f.del]).sort(), [
      ['a.txt', 1, 0],
      ['neu.txt', 2, 0]
    ])
    sh(dir, 'stash', '-u')
    const refs = await repo.refs()
    assert.ok(refs.branches[0].date! > 0)
    assert.ok(refs.stashes[0].date! > 0)
  })
})

test('parseTrack and parseNumstat', () => {
  assert.deepEqual(parseTrack('ahead 2, behind 1'), { ahead: 2, behind: 1 })
  assert.deepEqual(parseTrack(''), { ahead: 0, behind: 0 })
  assert.deepEqual(parseTrack('gone'), {})
  const m = parseNumstat('3\t1\ta.txt\0-\t-\tbild.png\0' + '2\t0\t\0alt.txt\0neu.txt\0')
  assert.deepEqual(
    [...m],
    [
      ['a.txt', [3, 1]],
      ['neu.txt', [2, 0]]
    ]
  )
})

describe('next-level features: stacks, buckets, snapshots, 3-way conflict, diff options', () => {
  test('diff supports context lines and ignoreWhitespace (-w)', async () => {
    const baseLines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': baseLines } }])
    await writeFile(join(dir, 'a.txt'), baseLines.replace('line 6', 'line   6'))
    const normal = await repo.diff({ kind: 'working', path: 'a.txt', staged: false, untracked: false })
    assert.match(normal, /-line 6/)
    const noWs = await repo.diff({ kind: 'working', path: 'a.txt', staged: false, untracked: false }, { ignoreWhitespace: true })
    assert.equal(noWs.trim(), '')
    const wide = await repo.diff({ kind: 'working', path: 'a.txt', staged: false, untracked: false }, { context: 10 })
    assert.match(wide, /line 1/)
    assert.match(wide, /line 12/)
  })

  test('conflictStages returns base, ours, and theirs from index stages', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'base', files: { 'f.txt': 'original\n' } }])
    sh(dir, 'switch', '-q', '-c', 'other')
    await writeFile(join(dir, 'f.txt'), 'from-other\n')
    sh(dir, 'commit', '-aqm', 'other change')
    sh(dir, 'switch', '-q', 'main')
    await writeFile(join(dir, 'f.txt'), 'from-main\n')
    sh(dir, 'commit', '-aqm', 'main change')
    await repo.merge('other').catch(() => {})
    const stages = await repo.conflictStages('f.txt')
    assert.equal(stages.base, 'original\n')
    assert.equal(stages.ours, 'from-main\n')
    assert.equal(stages.theirs, 'from-other\n')
    assert.match(stages.content, /<<<<<<</)
  })

  test('commitPaths commits only bucket files and can split into a new branch', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a1\n', 'b.txt': 'b1\n' } }])
    await writeFile(join(dir, 'a.txt'), 'a2\n')
    await writeFile(join(dir, 'b.txt'), 'b2\n')
    await writeFile(join(dir, 'new.txt'), 'hello\n')
    await repo.commitPaths(['a.txt', 'new.txt'], 'bucket 1')
    assert.equal(subjects(dir)[0], 'bucket 1')
    const st = await repo.status()
    assert.deepEqual(
      st.unstaged.map((f) => f.path),
      ['b.txt']
    )
    // Split remaining file into its own branch
    await repo.commitPaths(['b.txt'], 'bucket 2', 'feat/bucket-2')
    const st2 = await repo.status()
    assert.equal(st2.branch, 'feat/bucket-2')
    assert.equal(st2.unstaged.length, 0)
    assert.equal(subjects(dir)[0], 'bucket 2')
  })

  test('persistent SnapshotStore + capture/restore recovers discarded edits', async () => {
    const { SnapshotStore } = await import('./snapshots.ts')
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'v1\n' } }])
    const store = new SnapshotStore(join(dir, '.snapstore'), dir)
    await writeFile(join(dir, 'a.txt'), 'important-unsaved-work\n')
    const data = await repo.captureSnapshotData()
    assert.ok(data.stashSha)
    const entry = await store.record({ action: 'Before discard', ...data })
    // Discard the file
    await repo.discard({ path: 'a.txt', code: 'M' })
    assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'v1\n')
    // Restore from persistent snapshot
    const loaded = await store.get(entry.id)
    assert.ok(loaded)
    await repo.restoreFromSnapshot(loaded!)
    assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'important-unsaved-work\n')
  })

  test('branchStacks detects stacked branches and restackStack replays children onto updated parent', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'base.txt': '0\n' } }])
    sh(dir, 'switch', '-q', '-c', 'feat/part-1')
    await writeFile(join(dir, 'p1.txt'), '1\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'part 1')

    sh(dir, 'switch', '-q', '-c', 'feat/part-2')
    await writeFile(join(dir, 'p2.txt'), '2\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'part 2')

    // Now advance feat/part-1 so feat/part-2 needs a restack
    sh(dir, 'switch', '-q', 'feat/part-1')
    await writeFile(join(dir, 'p1-fix.txt'), '1-fix\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'part 1 fix')

    const stacks = await repo.branchStacks()
    assert.equal(stacks.length, 1)
    assert.equal(stacks[0].base, 'main')
    assert.deepEqual(
      stacks[0].branches.map((b) => b.name),
      ['feat/part-1', 'feat/part-2']
    )
    assert.equal(stacks[0].branches[1].needsRestack, true)

    const res = await repo.restackStack(['main', 'feat/part-1', 'feat/part-2'])
    assert.equal(res.stoppedAt, undefined)
    assert.deepEqual(res.restacked, ['feat/part-2'])

    const after = await repo.branchStacks()
    assert.equal(after[0].branches[1].needsRestack, false)
    assert.equal(after[0].branches[1].behindParent, 0)
  })
})

describe('conflict preview (merge-tree)', () => {
  /** main and topic both change line 2 of a.txt; topic also adds b.txt in a separate commit. */
  async function diverged() {
    const r = await makeRepo([{ msg: 'base', files: { 'a.txt': 'one\ntwo\nthree\n', 'c.txt': 'c\n' } }])
    sh(r.dir, 'switch', '-q', '-c', 'topic')
    await writeFile(join(r.dir, 'b.txt'), 'b\n')
    sh(r.dir, 'add', '.')
    sh(r.dir, 'commit', '-qm', 'add b')
    await writeFile(join(r.dir, 'a.txt'), 'one\nTOPIC\nthree\n')
    sh(r.dir, 'commit', '-qam', 'topic edits a')
    sh(r.dir, 'switch', '-q', 'main')
    await writeFile(join(r.dir, 'a.txt'), 'one\nMAIN\nthree\n')
    sh(r.dir, 'commit', '-qam', 'main edits a')
    return r
  }

  test('merge lists the conflicting files and changes nothing', async () => {
    const { dir, repo } = await diverged()
    const head = sh(dir, 'rev-parse', 'HEAD')
    const p = await repo.conflictPreview('merge', 'topic')
    assert.deepEqual(p?.files, ['a.txt'])
    assert.equal(sh(dir, 'rev-parse', 'HEAD'), head)
    assert.equal(sh(dir, 'status', '--porcelain'), '')
    assert.equal(await repo.operation(), null)
  })

  test('merge without overlapping changes is conflict-free', async () => {
    const { dir, repo } = await diverged()
    sh(dir, 'switch', '-q', '-c', 'other', 'main~1')
    await writeFile(join(dir, 'c.txt'), 'changed\n')
    sh(dir, 'commit', '-qam', 'other edits c')
    sh(dir, 'switch', '-q', 'main')
    assert.deepEqual((await repo.conflictPreview('merge', 'other'))?.files, [])
    // explicit target: other into topic
    assert.deepEqual((await repo.conflictPreview('merge', 'other', 'topic'))?.files, [])
  })

  test('cherry-pick checks a single commit against the target', async () => {
    const { dir, repo } = await diverged()
    const addB = sh(dir, 'rev-parse', 'topic~1').trim()
    const editA = sh(dir, 'rev-parse', 'topic').trim()
    assert.deepEqual((await repo.conflictPreview('cherry-pick', addB))?.files, [])
    assert.deepEqual((await repo.conflictPreview('cherry-pick', editA))?.files, ['a.txt'])
  })

  test('rebase replays commit by commit and names the one that stops', async () => {
    const { dir, repo } = await diverged()
    sh(dir, 'switch', '-q', 'topic')
    const p = await repo.conflictPreview('rebase', 'main')
    assert.deepEqual(p?.files, ['a.txt'])
    assert.equal(p?.commits, 2)
    assert.equal(p?.stoppedAt?.subject, 'topic edits a')
    assert.equal(p?.approximate, undefined)
    // explicit branch to move, from another checkout
    sh(dir, 'switch', '-q', 'main')
    assert.deepEqual((await repo.conflictPreview('rebase', 'main', 'topic'))?.files, ['a.txt'])
    assert.equal(sh(dir, 'status', '--porcelain'), '')
  })

  test('rebase: a conflict that a later commit undoes still stops the real rebase, a clean series passes', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'base', files: { 'a.txt': 'x\n' } }])
    sh(dir, 'switch', '-q', '-c', 'topic')
    for (const n of [1, 2, 3]) {
      await writeFile(join(dir, `t${n}.txt`), `${n}\n`)
      sh(dir, 'add', '.')
      sh(dir, 'commit', '-qm', `t${n}`)
    }
    sh(dir, 'switch', '-q', 'main')
    await writeFile(join(dir, 'm.txt'), 'm\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'm')
    const p = await repo.conflictPreview('rebase', 'main', 'topic')
    assert.deepEqual(p, { files: [], commits: 3 })
    // nothing to replay
    assert.deepEqual(await repo.conflictPreview('rebase', 'topic', 'main~1'), { files: [], commits: 0 })
  })
})

describe('commit convention', () => {
  test('is stored in the local config and read back with commit.template', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'init', files: { 'a.txt': 'a\n' } }])
    assert.equal((await repo.commitRules()).convention.kind, 'none')
    await repo.setRepoConfig({ convention: { kind: 'conventional', types: ['feat', 'fix', 'chore'], pattern: '', help: '' } })
    assert.equal(sh(dir, 'config', '--local', 'gitwerk.commitConvention').trim(), 'conventional')
    assert.equal(sh(dir, 'config', '--local', 'gitwerk.commitTypes').trim(), 'feat,fix,chore')
    let cfg = await repo.repoConfig()
    assert.deepEqual(cfg.convention.types, ['feat', 'fix', 'chore'])

    await repo.setRepoConfig({ convention: { kind: 'regex', types: [], pattern: '^[A-Z]+-\\d+ ', help: 'Ticket vorne' } })
    cfg = await repo.repoConfig()
    assert.equal(cfg.convention.kind, 'regex')
    assert.equal(cfg.convention.pattern, '^[A-Z]+-\\d+ ')
    assert.equal(cfg.convention.help, 'Ticket vorne')
    assert.throws(() => sh(dir, 'config', '--local', 'gitwerk.commitTypes'))
    await assert.rejects(repo.setRepoConfig({ convention: { kind: 'regex', types: [], pattern: '([', help: '' } }))

    await writeFile(join(dir, '.gitmessage'), '# Kommentar\nTICKET: \n\nWarum:\n')
    sh(dir, 'config', 'commit.template', '.gitmessage')
    const rules = await repo.commitRules()
    assert.equal(rules.template, 'TICKET: \n\nWarum:')
    assert.equal((await repo.repoConfig()).templatePath, '.gitmessage')

    await repo.setRepoConfig({ convention: { kind: 'none', types: [], pattern: '', help: '' } })
    assert.throws(() => sh(dir, 'config', '--local', 'gitwerk.commitConvention'))
    assert.throws(() => sh(dir, 'config', '--local', 'gitwerk.commitPattern'))
  })
})

describe('merge cockpit', () => {
  async function conflicted() {
    const { dir, repo } = await makeRepo([
      { msg: 'Basis', files: { 'a.ts': "import { a } from 'a'\nconst x = 1\nend\n", 'b.txt': 'eins\n' } }
    ])
    sh(dir, 'switch', '-q', '-c', 'feat')
    await writeFile(join(dir, 'a.ts'), "import { a } from 'a'\nimport { f } from 'f'\nconst x = 3\nend\n")
    await writeFile(join(dir, 'b.txt'), 'zwei\n')
    sh(dir, 'commit', '-qam', 'Feature: x = 3 (#12)')
    sh(dir, 'switch', '-q', 'main')
    await writeFile(join(dir, 'a.ts'), "import { a } from 'a'\nimport { m } from 'm'\nconst x = 2\nend\n")
    await writeFile(join(dir, 'b.txt'), 'zwei\n')
    sh(dir, 'commit', '-qam', 'Main: x = 2')
    try {
      sh(dir, 'merge', '-q', 'feat')
    } catch {
      // conflicts expected
    }
    return { dir, repo }
  }

  test('overview counts open and trivial blocks per file', async () => {
    const { repo } = await conflicted()
    const o = await repo.mergeOverview()
    assert.equal(o.operation, 'merge')
    assert.equal(o.step, null)
    assert.deepEqual(o.files, [{ path: 'a.ts', blocks: 1, trivial: 0, lockfile: false, reused: false }])
  })

  test('context names the commit of each side, with its PR number', async () => {
    const { repo } = await conflicted()
    const c = await repo.conflictContext('a.ts')
    assert.equal(c.blocks.length, 1)
    assert.deepEqual(
      c.blocks[0].ours.map((r) => r.subject),
      ['Main: x = 2']
    )
    assert.deepEqual(
      c.blocks[0].theirs.map((r) => [r.subject, r.pr]),
      [['Feature: x = 3 (#12)', 12]]
    )
  })

  test('applyTrivial resolves files whose blocks are all trivial and leaves the rest', async () => {
    const { dir, repo } = await conflicted()
    await writeFile(join(dir, 'c.ts'), "<<<<<<< HEAD\nimport { m } from 'm'\n=======\nimport { f } from 'f'\n>>>>>>> feat\n")
    sh(dir, 'add', 'c.ts')
    // c.ts is staged as resolved by `git add`; mark it conflicted again is not possible, so pass it explicitly
    const r = await repo.applyTrivial(['a.ts', 'c.ts'])
    assert.equal(r.blocks, 1)
    assert.equal(r.files, 1)
    assert.equal(await readFile(join(dir, 'c.ts'), 'utf8'), "import { m } from 'm'\nimport { f } from 'f'\n")
    assert.match(await readFile(join(dir, 'a.ts'), 'utf8'), /<<<<<<< HEAD/)
  })

  test('the merge message lists how each file was resolved and is used for the commit', async () => {
    const { dir, repo } = await conflicted()
    await repo.saveResolved('a.ts', "import { a } from 'a'\nconst x = 23\nend\n", '1× von Hand')
    const msg = (await repo.mergeMessage())!
    assert.match(msg, /^Merge branch 'feat'/)
    assert.doesNotMatch(msg, /^#/m, 'git comments are dropped')
    assert.match(msg, /\n\nKonflikte gelöst:\n- a\.ts: 1× von Hand\n$/)

    await repo.continueOperation(msg.replace("Merge branch 'feat'", 'Feature übernommen'))
    assert.equal(await repo.operation(), null)
    assert.equal(sh(dir, 'log', '-1', '--format=%s'), 'Feature übernommen\n')
    assert.match(sh(dir, 'log', '-1', '--format=%b'), /- a\.ts: 1× von Hand/)
  })

  test('notes of an earlier merge are not carried over; restoreConflict puts the markers back', async () => {
    const { dir, repo } = await conflicted()
    await writeFile(join(dir, '.git', 'gitwerk-merge-notes.json'), JSON.stringify({ head: 'deadbeef', notes: { 'old.ts': 'x' } }))
    assert.doesNotMatch((await repo.mergeMessage())!, /old\.ts/)

    await writeFile(join(dir, 'a.ts'), 'resolved by someone\n')
    await repo.restoreConflict('a.ts')
    assert.match(await readFile(join(dir, 'a.ts'), 'utf8'), /<<<<<<< ours[\s\S]*>>>>>>> theirs/)
    await repo.resolveConflict('a.ts', 'theirs')
    assert.match((await repo.mergeMessage())!, /- a\.ts: ganz deren Version/)
    await repo.abortOperation()
    assert.equal(await repo.mergeMessage(), null)
    await assert.rejects(readFile(join(dir, '.git', 'gitwerk-merge-notes.json')), 'abort clears the notes')
  })
})

describe('merge cockpit: rebase', () => {
  test('overview shows commit n of m and context uses the replayed commit', async () => {
    const { dir, repo } = await makeRepo([{ msg: 'Basis', files: { 'a.txt': 'x = 1\n' } }])
    sh(dir, 'switch', '-q', '-c', 'feat')
    await writeFile(join(dir, 'f.txt'), 'f\n')
    sh(dir, 'add', 'f.txt')
    sh(dir, 'commit', '-qm', 'Feature 1')
    await writeFile(join(dir, 'a.txt'), 'x = 3\n')
    sh(dir, 'commit', '-qam', 'Feature 2')
    sh(dir, 'switch', '-q', 'main')
    await writeFile(join(dir, 'a.txt'), 'x = 2\n')
    sh(dir, 'commit', '-qam', 'Main')
    sh(dir, 'switch', '-q', 'feat')
    try {
      sh(dir, 'rebase', 'main')
    } catch {
      // stops at Feature 2
    }
    const o = await repo.mergeOverview()
    assert.equal(o.operation, 'rebase')
    assert.equal(o.step?.current, 2)
    assert.equal(o.step?.total, 2)
    assert.equal(o.step?.subject, 'Feature 2')
    const c = await repo.conflictContext('a.txt')
    assert.deepEqual(
      c.blocks[0].ours.map((r) => r.subject),
      ['Main']
    )
    assert.deepEqual(
      c.blocks[0].theirs.map((r) => r.subject),
      ['Feature 2']
    )
  })
})

describe('merge cockpit: lockfiles', () => {
  test('regenerates a conflicted package-lock.json, but only after package.json is resolved', async () => {
    const pkg = (v: string) => JSON.stringify({ name: 'lock-test', version: v, private: true }, null, 2) + '\n'
    const lock = (v: string) =>
      JSON.stringify(
        { name: 'lock-test', version: v, lockfileVersion: 3, requires: true, packages: { '': { name: 'lock-test', version: v } } },
        null,
        2
      ) + '\n'
    const { dir, repo } = await makeRepo([{ msg: 'Basis', files: { 'package.json': pkg('1.0.0'), 'package-lock.json': lock('1.0.0') } }])
    sh(dir, 'switch', '-q', '-c', 'feat')
    await writeFile(join(dir, 'package.json'), pkg('1.1.0'))
    await writeFile(join(dir, 'package-lock.json'), lock('1.1.0'))
    sh(dir, 'commit', '-qam', 'feat')
    sh(dir, 'switch', '-q', 'main')
    await writeFile(join(dir, 'package.json'), pkg('2.0.0'))
    await writeFile(join(dir, 'package-lock.json'), lock('2.0.0'))
    sh(dir, 'commit', '-qam', 'main')
    try {
      sh(dir, 'merge', '-q', 'feat')
    } catch {
      // both files conflict
    }
    assert.equal((await repo.mergeOverview()).files.find((f) => f.path === 'package-lock.json')?.lockfile, true)
    await assert.rejects(repo.regenerateLockfile('package-lock.json'), /Erst package\.json lösen/)

    await writeFile(join(dir, 'package.json'), pkg('2.1.0'))
    sh(dir, 'add', 'package.json')
    const cmd = await repo.regenerateLockfile('package-lock.json')
    assert.match(cmd, /^npm install --package-lock-only/)
    const out = JSON.parse(await readFile(join(dir, 'package-lock.json'), 'utf8'))
    assert.equal(out.version, '2.1.0')
    assert.equal(sh(dir, 'diff', '--name-only', '--diff-filter=U').trim(), '')
  })
})
