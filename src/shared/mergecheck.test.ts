import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bracketBalance, checkResolved, duplicateJsonKeys } from './mergecheck.ts'
import { blockBases, conflictKind, parseConflicts } from './conflict.ts'

const kinds = (issues: { kind: string }[]) => issues.map((i) => i.kind)

test('leftover markers are reported with their lines; a lone ======= is a Markdown underline', () => {
  const r = checkResolved('a.ts', 'a\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> feat\n', { ours: 'a\n', theirs: 'a\n' })
  assert.deepEqual(
    r.map((i) => i.line),
    [2, 4, 6]
  )
  assert.deepEqual(checkResolved('README.md', 'Titel\n=======\n', { ours: 'Titel\n=======\n', theirs: '' }), [])
})

test('JSON: parse errors and new duplicate keys; loose JSON files are left alone', () => {
  const ok = '{\n  "a": 1\n}\n'
  const broken = checkResolved('package.json', '{\n  "a": 1\n  "b": 2\n}\n', { ours: ok, theirs: ok })
  assert.deepEqual(kinds(broken), ['json'])
  assert.equal(broken[0].line, 3)
  const dup = checkResolved('package.json', '{\n  "scripts": { "a": "x", "b": "y", "a": "z" }\n}\n', { ours: ok, theirs: ok })
  assert.deepEqual(
    dup.map((i) => [i.kind, i.detail, i.line]),
    [['duplicate-key', 'a', 2]]
  )
  assert.deepEqual(checkResolved('tsconfig.json', '{ // comment\n "a": 1, }\n', { ours: ok, theirs: ok }), [])
  // a side that already was not strict JSON: no complaint
  assert.deepEqual(checkResolved('data.json', '{ a: 1 }', { ours: '{ a: 1 }', theirs: ok }), [])
})

test('duplicateJsonKeys only compares keys of the same object', () => {
  assert.deepEqual(duplicateJsonKeys('{"a":1,"b":{"a":2},"c":[{"a":1},{"a":2}]}'), [])
  assert.deepEqual(
    duplicateJsonKeys('{"a":1,"b":{"x":1,"x":2}}').map((d) => d.key),
    ['x']
  )
  assert.deepEqual(
    duplicateJsonKeys('{"k":"a\\"b","k":1}').map((d) => d.key),
    ['k']
  )
})

test('an import or declaration that is now there twice (typical after "both")', () => {
  const ours = "import { a } from 'a'\n\nexport function load() {\n  return 1\n}\n"
  const theirs = "import { a } from 'a'\n\nexport function load() {\n  return 2\n}\n"
  const both =
    "import { a } from 'a'\nimport { a } from 'a'\n\nexport function load() {\n  return 1\n}\nexport function load() {\n  return 2\n}\n"
  const r = checkResolved('src/x.ts', both, { ours, theirs })
  assert.deepEqual(
    r.map((i) => [i.kind, i.detail, i.line]),
    [
      ['duplicate-import', "import { a } from 'a'", 2],
      ['duplicate-decl', 'load', 7]
    ]
  )
  // already twice on one side (overloads, two classes with the same method name at the same depth): fine
  const twice = 'function f(a: string): void;\nfunction f(a: number): void;\nfunction f(a: unknown) {}\n'
  assert.deepEqual(checkResolved('o.ts', twice, { ours: twice, theirs: twice }), [])
  assert.deepEqual(
    checkResolved('p.py', 'def a():\n    pass\n\ndef a():\n    pass\n', {
      ours: 'def a():\n    pass\n',
      theirs: 'def a():\n    pass\n'
    }).map((i) => i.kind),
    ['duplicate-decl']
  )
})

test('brackets that no longer balance, ignoring strings and comments', () => {
  const side = 'function f() {\n  return g("(", \'}\') // )\n}\n'
  assert.deepEqual(bracketBalance(side, 'c'), [0, 0, 0])
  assert.deepEqual(kinds(checkResolved('f.js', 'function f() {\n  if (x) {\n  return 1\n}\n', { ours: side, theirs: side })), ['brackets'])
  assert.deepEqual(checkResolved('f.js', side, { ours: side, theirs: side }), [])
  // a side that does not balance (e.g. a regex the scanner misreads): the check stays quiet
  assert.deepEqual(checkResolved('f.js', 'x = /\\(/\n(', { ours: 'x = /\\(/\n', theirs: 'x = /\\(/\n' }), [])
  // no bracket check for languages without a known comment syntax
  assert.deepEqual(checkResolved('notes.txt', '(\n', { ours: '', theirs: '' }), [])
})

test('conflictKind and blockBases from a diff3 rendering', () => {
  assert.equal(conflictKind('a\n', 'b\n', 'x\n'), 'both-changed')
  assert.equal(conflictKind('a\n', 'b\n', ''), 'both-added')
  assert.equal(conflictKind('', 'b\n', 'x\n'), 'deleted-ours')
  assert.equal(conflictKind('a\n', '', null), 'deleted-theirs')
  assert.equal(conflictKind('a\n', 'b\n', null), null)

  const work = parseConflicts('<<<<<<< HEAD\no1\n=======\nt1\n>>>>>>> f\nmid\n<<<<<<< HEAD\no2\n=======\nt2\n>>>>>>> f\n')
  const diff3 = parseConflicts(
    '<<<<<<< a\no1\n||||||| b\nb1\n=======\nt1\n>>>>>>> c\nmid\n<<<<<<< a\no2\n||||||| b\n=======\nt2\n>>>>>>> c\n'
  )
  assert.deepEqual(blockBases(work, diff3), ['b1\n', ''])
  // a block that the diff3 rendering does not have (edited by hand) gets no base
  assert.deepEqual(blockBases(parseConflicts('<<<<<<< HEAD\nzz\n=======\nt1\n>>>>>>> f\n'), diff3), [null])
})
