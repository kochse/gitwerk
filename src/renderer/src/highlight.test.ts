import { test } from 'node:test'
import assert from 'node:assert/strict'
import { langFor, overlay, tokenize, type Token } from './highlight.ts'

const kinds = (t: Token[]) => t.filter((x) => x.kind).map((x) => `${x.kind}:${x.text}`)

test('langFor knows extensions and special file names', () => {
  assert.equal(langFor('src/App.svelte'), 'js')
  assert.equal(langFor('a/b/main.rs'), 'rust')
  assert.equal(langFor('Dockerfile'), 'sh')
  assert.equal(langFor('README'), null)
  assert.equal(langFor('bild.png'), null)
})

test('tokenize: keywords, strings, numbers, functions, comments', () => {
  const t = tokenize("const x = foo('a b', 42) // done", 'js')
  assert.deepEqual(kinds(t), ['kw:const', "fn:foo", "str:'a b'", 'num:42', 'com:// done'])
  assert.equal(t.map((x) => x.text).join(''), "const x = foo('a b', 42) // done")
})

test('tokenize: strings with escapes and comment markers inside strings', () => {
  const t = tokenize('s = "a \\" // b" # c', 'py')
  assert.deepEqual(kinds(t), ['str:"a \\" // b"', 'com:# c'])
})

test('tokenize: block comments, also lines inside them', () => {
  assert.deepEqual(kinds(tokenize('a /* b */ c', 'js')), ['com:/* b */'])
  assert.deepEqual(kinds(tokenize('   * still a comment', 'js')), ['com:   * still a comment'])
  assert.deepEqual(kinds(tokenize('x = a * b', 'js')), [])
})

test('tokenize: JSON keys and markup tags', () => {
  assert.deepEqual(kinds(tokenize('  "name": "gitwerk",', 'json')), ['key:"name"', 'punct::', 'str:"gitwerk"'])
  assert.deepEqual(kinds(tokenize('<div class="a">', 'markup')), ['punct:<', 'tag:div', 'attr:class', 'str:"a"'])
})

test('tokenize: unknown language and very long lines stay plain', () => {
  assert.deepEqual(tokenize('if x', null), [{ text: 'if x', kind: null }])
  assert.equal(tokenize('x'.repeat(3000), 'js').length, 1)
})

test('overlay keeps both token kinds and the changed flag', () => {
  const tokens = tokenize('return a + b', 'js')
  const pieces = overlay(tokens, [
    { text: 'return a + ', changed: false },
    { text: 'b', changed: true },
  ])
  assert.equal(pieces.map((p) => p.text).join(''), 'return a + b')
  assert.deepEqual(pieces[0], { text: 'return', kind: 'kw', changed: false })
  assert.deepEqual(pieces[pieces.length - 1], { text: 'b', kind: null, changed: true })
})
