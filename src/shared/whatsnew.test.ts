import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assembleNews, groupByAuthor, isEmptyNews, seenTips, tipChanges } from './whatsnew.ts'
import type { BranchTips, NewCommit } from './types.ts'

const tips = (local: Record<string, string>, remote: Record<string, string> = {}): BranchTips => ({ local, remote })
const c = (hash: string, author = 'Anna', branch = 'main'): NewCommit => ({
  hash,
  author,
  email: `${author.toLowerCase()}@x`,
  date: 0,
  subject: hash,
  branch
})

test('tipChanges: with a remote, new and deleted branches come from the remote side', () => {
  const seen = tips({ main: 'a', mine: 'm' }, { 'origin/main': 'a', 'origin/old': 'o' })
  const now = tips({ main: 'a', local2: 'l' }, { 'origin/main': 'b', 'origin/new': 'n' })
  const r = tipChanges(seen, now, { defaultBranch: 'origin/main', current: 'main' })
  assert.deepEqual(r.added, ['origin/new'])
  assert.deepEqual(r.removed, ['origin/old'])
  // default first, then remote, then local; unchanged branches are left out
  assert.deepEqual(
    r.check.map((b) => b.name),
    ['origin/main', 'origin/new', 'local2']
  )
})

test('tipChanges: without a remote, local branches count; the checked-out branch is skipped', () => {
  const seen = tips({ main: 'a', feature: 'f', gone: 'g' })
  const now = tips({ main: 'b', feature: 'f2', fresh: 'x' })
  const r = tipChanges(seen, now, { defaultBranch: 'main', current: 'feature' })
  assert.deepEqual(r.added, ['fresh'])
  assert.deepEqual(r.removed, ['gone'])
  assert.deepEqual(r.check, [
    { name: 'main', tip: 'b' },
    { name: 'fresh', tip: 'x' }
  ])
})

test('seenTips has every tip once', () => {
  assert.deepEqual(seenTips(tips({ main: 'a', x: 'b' }, { 'origin/main': 'a' })).sort(), ['a', 'b'])
})

test('assembleNews counts each commit once, default branch first', () => {
  const strip = ({ branch: _b, ...rest }: NewCommit) => rest
  const n = assembleNews({
    since: 5,
    defaultBranch: 'origin/main',
    added: ['origin/f'],
    removed: [],
    branches: [
      { name: 'origin/main', commits: [c('1'), c('2', 'Ben')].map(strip) },
      { name: 'origin/f', commits: [c('3', 'Ben'), c('1')].map(strip) },
      { name: 'main', commits: [c('1'), c('2')].map(strip) }
    ]
  })
  assert.deepEqual(
    n.onDefault.map((x) => x.hash),
    ['1', '2']
  )
  assert.deepEqual(n.others, [{ branch: 'origin/f', commits: [{ ...c('3', 'Ben', 'origin/f') }] }])
  assert.deepEqual(n.hashes, ['1', '2', '3'])
  assert.deepEqual(
    n.byAuthor.map((a) => [a.author, a.count, a.branches]),
    [
      ['Ben', 2, ['origin/main', 'origin/f']],
      ['Anna', 1, ['origin/main']]
    ]
  )
  assert.equal(n.since, 5)
  assert.equal(isEmptyNews(n), false)
})

test('groupByAuthor merges the same email and sorts by count', () => {
  const g = groupByAuthor([
    c('1', 'Anna'),
    { ...c('2', 'Anna'), author: 'Anna B.' },
    c('3', 'Zoe'),
    c('4', 'Bob'),
    c('5', 'Bob'),
    c('6', 'Bob')
  ])
  assert.deepEqual(
    g.map((a) => [a.author, a.count]),
    [
      ['Bob', 3],
      ['Anna', 2],
      ['Zoe', 1]
    ]
  )
})

test('isEmptyNews: nothing new, but a deleted branch is news', () => {
  const base = { since: 0, defaultBranch: 'main', added: [], removed: [], branches: [] }
  assert.equal(isEmptyNews(assembleNews(base)), true)
  assert.equal(isEmptyNews(assembleNews({ ...base, removed: ['x'] })), false)
})
