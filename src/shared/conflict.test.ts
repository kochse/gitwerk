import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  blockRanges,
  lockfileTool,
  parseConflicts,
  prNumberIn,
  resolveTrivial,
  trivialResolution,
  type ConflictBlock,
  messageWithNotes
} from './conflict.ts'

const block = (ours: string, theirs: string): ConflictBlock => ({ kind: 'conflict', ours, theirs, oursLabel: 'HEAD', theirsLabel: 'feat' })

test('trivial: same change, whitespace only, imports only', () => {
  assert.deepEqual(trivialResolution(block('a\n', 'a\n')), { kind: 'same', text: 'a\n' })
  assert.deepEqual(trivialResolution(block('f(a, b)\n', 'f(a,b)\n')), { kind: 'whitespace', text: 'f(a, b)\n' })
  assert.deepEqual(
    trivialResolution(block("import { a } from 'a'\nimport { b } from 'b'\n", "import { c } from 'c'\nimport { a } from 'a'\n")),
    {
      kind: 'imports',
      text: "import { a } from 'a'\nimport { b } from 'b'\nimport { c } from 'c'\n"
    }
  )
  assert.equal(trivialResolution(block('x = 1\n', 'x = 2\n')), null)
  assert.equal(trivialResolution(block("import a from 'a'\nx = 1\n", "import a from 'a'\n")), null)
})

test('resolveTrivial keeps the blocks that need a decision', () => {
  const text = 'top\n<<<<<<< HEAD\nsame\n=======\nsame\n>>>>>>> feat\nmid\n<<<<<<< HEAD\nx = 1\n=======\nx = 2\n>>>>>>> feat\nend\n'
  const r = resolveTrivial(text)
  assert.equal(r.resolved, 1)
  assert.equal(r.left, 1)
  assert.equal(r.text, 'top\nsame\nmid\n<<<<<<< HEAD\nx = 1\n=======\nx = 2\n>>>>>>> feat\nend\n')
  assert.equal(parseConflicts(r.text).filter((p) => p.kind === 'conflict').length, 1)
})

test('blockRanges gives each side its own line numbers', () => {
  const parts = parseConflicts('a\nb\n<<<<<<< HEAD\no1\no2\n=======\nt1\n>>>>>>> x\nc\n<<<<<<< HEAD\n=======\nt2\n>>>>>>> x\n')
  assert.deepEqual(blockRanges(parts).filter(Boolean), [
    { ours: [3, 4], theirs: [3, 3] },
    { ours: null, theirs: [5, 5] }
  ])
})

test('lockfiles and PR numbers', () => {
  assert.equal(lockfileTool('web/package-lock.json')?.manifest, 'web/package.json')
  assert.equal(lockfileTool('Cargo.lock')?.cmd[0], 'cargo')
  assert.equal(lockfileTool('src/app.ts'), null)
  assert.equal(prNumberIn('Suche schneller (#42)'), 42)
  assert.equal(prNumberIn('Merge pull request #7 from a/b'), 7)
  assert.equal(prNumberIn('Fix #3 in parser'), null)
})

test('merge message: git comments dropped, one line per resolved file', () => {
  const prepared = "Merge branch 'feat'\n\n# Conflicts:\n#\ta.ts\n#\n# It looks like you may be committing a merge.\n"
  assert.equal(messageWithNotes(prepared, {}, 'Konflikte gelöst:'), "Merge branch 'feat'\n")
  assert.equal(
    messageWithNotes(prepared, { 'b.ts': 'trivial', 'a.ts': '2× unsere, 1× von Hand' }, 'Konflikte gelöst:'),
    "Merge branch 'feat'\n\nKonflikte gelöst:\n- a.ts: 2× unsere, 1× von Hand\n- b.ts: trivial\n"
  )
})
