import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { EN } from './i18n-en.ts'
import { getLocale, setLocale, tr } from './i18n.ts'

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) return sources(p)
    return /\.(ts|svelte)$/.test(n) && !/\.test\.ts$|i18n-en\.ts$/.test(n) ? [p] : []
  })
}

const unescape = (s: string) => s.replace(/\\(.)/g, (_, c: string) => ({ n: '\n', t: '\t' })[c] ?? c)

test('every text passed to tr() has an English translation', () => {
  const missing: string[] = []
  for (const file of sources('src')) {
    for (const m of readFileSync(file, 'utf8').matchAll(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g)) {
      const key = unescape(m[1])
      if (!(key in EN)) missing.push(`${file}: ${key}`)
    }
  }
  assert.deepEqual(missing, [])
})

test('translations keep their placeholders', () => {
  const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  for (const [de, en] of Object.entries(EN)) assert.deepEqual(names(en), names(de), de)
})

test('tr switches language and fills placeholders', () => {
  const before = getLocale()
  try {
    assert.equal(tr('Branch {name} gelöscht', { name: 'x' }), 'Branch x gelöscht')
    setLocale('en')
    assert.equal(tr('Branch {name} gelöscht', { name: 'x' }), 'Branch x deleted')
    assert.equal(tr('Gibt es nicht'), 'Gibt es nicht')
  } finally {
    setLocale(before)
  }
})
