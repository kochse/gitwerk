import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pairLines, parseDiff, sideBySide, wordDiff } from './diff.ts'

test('wordDiff marks only the changed words', () => {
  const [a, b] = wordDiff('const x = 1 + 2', 'const y = 1 + 2')
  assert.deepEqual(a.filter((s) => s.changed).map((s) => s.text), ['x'])
  assert.deepEqual(b.filter((s) => s.changed).map((s) => s.text), ['y'])
  assert.equal(a.map((s) => s.text).join(''), 'const x = 1 + 2')
})

test('wordDiff does not highlight unrelated lines', () => {
  const [a, b] = wordDiff('alpha beta', 'gamma delta')
  assert.ok(a.every((s) => !s.changed) && b.every((s) => !s.changed))
})

test('pairLines and sideBySide line up replaced lines', () => {
  const lines = parseDiff('diff --git a/f b/f\n@@ -1,3 +1,3 @@\n a\n-b\n-c\n+B\n d\n')
  const pairs = pairLines(lines)
  const del = lines.find((l) => l.text === '-b')!
  const add = lines.find((l) => l.text === '+B')!
  assert.equal(pairs.get(del.idx), add.idx)
  const rows = sideBySide(lines)
  assert.deepEqual(
    rows.map((r) => (r.kind === 'full' ? 'H' : `${r.left?.text ?? '-'}|${r.right?.text ?? '-'}`)),
    ['H', ' a| a', '-b|+B', '-c|-', ' d| d']
  )
})
