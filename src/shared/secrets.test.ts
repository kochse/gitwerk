import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanSecrets } from './secrets.ts'

test('finds secrets on added lines with the line number of the new file', () => {
  const diff = [
    'diff --git a/config.js b/config.js',
    '--- a/config.js',
    '+++ b/config.js',
    '@@ -10,3 +10,4 @@',
    ' const a = 1',
    '-const old = 2',
    '+const key = "AKIAABCDEFGHIJKLMNOP"',
    ' const b = 3',
    '+const fine = "hello"',
  ].join('\n')
  const f = scanSecrets(diff)
  assert.equal(f.length, 1)
  assert.equal(f[0].path, 'config.js')
  assert.equal(f[0].line, 11)
  assert.equal(f[0].severity, 'error')
  assert.ok(f[0].local)
})

test('ignores removed lines and ordinary code', () => {
  const diff = ['+++ b/x.ts', '@@ -1,2 +1,1 @@', '-password = "supersecret123"', '+const password = getPassword()'].join('\n')
  assert.deepEqual(scanSecrets(diff), [])
})
