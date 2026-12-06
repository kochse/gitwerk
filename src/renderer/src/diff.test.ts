import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectMovedLines, extractDiffSymbols, pairLines, parseDiff, sideBySide, wordDiff, blockWordSpans } from './diff.ts'
import { highlightLine } from './syntax.ts'

test('wordDiff marks only the changed words', () => {
  const [a, b] = wordDiff('const x = 1 + 2', 'const y = 1 + 2')
  assert.deepEqual(
    a.filter((s) => s.changed).map((s) => s.text),
    ['x']
  )
  assert.deepEqual(
    b.filter((s) => s.changed).map((s) => s.text),
    ['y']
  )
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

test('detectMovedLines identifies moved code blocks and ignores in-place edits', () => {
  const diff = [
    'diff --git a/a.ts b/a.ts',
    '@@ -1,5 +1,2 @@',
    '-function helper(x: number) {',
    '-  return x * 2',
    '-}',
    ' const middle = 1',
    ' const other = 2',
    '@@ -20,2 +17,5 @@',
    ' const end = 3',
    '+function helper(x: number) {',
    '+  return x * 2',
    '+}'
  ].join('\n')
  const lines = parseDiff(diff)
  const moved = detectMovedLines(lines)
  assert.equal(moved.size, 6)
})

test('extractDiffSymbols extracts functions and classes from diff', () => {
  const diff = [
    'diff --git a/a.ts b/a.ts',
    '@@ -1,2 +1,4 @@ export class Alpha',
    '+export async function computeTotal(n: number) {',
    '+  return n + 1',
    '+}'
  ].join('\n')
  const syms = extractDiffSymbols(parseDiff(diff))
  assert.deepEqual(
    syms.map((s) => s.name),
    ['Alpha', 'computeTotal']
  )
})

test('highlightLine preserves exact line text and classifies tokens', () => {
  const line = 'export const count = add(42, "hi") // note'
  const toks = highlightLine(line, 'demo.ts')
  assert.equal(toks.map((t) => t.text).join(''), line)
  assert.ok(toks.some((t) => t.kind === 'kw' && t.text === 'export'))
  assert.ok(toks.some((t) => t.kind === 'fn' && t.text === 'add'))
  assert.ok(toks.some((t) => t.kind === 'num' && t.text === '42'))
  assert.ok(toks.some((t) => t.kind === 'str' && t.text === '"hi"'))
  assert.ok(toks.some((t) => t.kind === 'com' && t.text === '// note'))
})

test('conflict blocks: changed words are marked on paired lines, equal lines stay plain', () => {
  const [l, r] = blockWordSpans(['const a = 1', 'same', 'foo(bar, baz)'], ['const a = 2', 'same', 'foo(bar, qux)', 'extra'])
  assert.deepEqual(l[0], [
    { text: 'const a = ', changed: false },
    { text: '1', changed: true }
  ])
  assert.deepEqual(r[2], [
    { text: 'foo(bar, ', changed: false },
    { text: 'qux', changed: true },
    { text: ')', changed: false }
  ])
  assert.deepEqual(l[1], [{ text: 'same', changed: false }])
  assert.deepEqual(r[3], [{ text: 'extra', changed: false }], 'a line without partner')
})
