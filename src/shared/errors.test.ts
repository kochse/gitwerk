// German messages for git errors: npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { explainError } from './errors.ts'

test('local changes block a checkout: lists the files, offers stash', () => {
  const raw = `error: Your local changes to the following files would be overwritten by checkout:
\tsrc/a.ts
\tREADME.md
Please commit your changes or stash them before you switch branches.
Aborting`
  const e = explainError(raw)
  assert.equal(e.code, 'local-changes')
  assert.match(e.message, /^Wechseln nicht möglich/)
  assert.match(e.message, /Betroffen: src\/a\.ts, README\.md/)
  assert.ok(e.detail?.startsWith('Your local changes'))
})

test('rejected push, divergent pull, identity, auth, network, lock', () => {
  const cases: [string, string][] = [
    [' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to \'origin\'', 'push-rejected'],
    ['hint: Updates were rejected because the tip of your current branch is behind', 'push-rejected'],
    ['fatal: Not possible to fast-forward, aborting.', 'no-ff'],
    ['Author identity unknown\n\n*** Please tell me who you are.', 'identity'],
    ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'auth'],
    ['git@github.com: Permission denied (publickey).', 'auth'],
    ["fatal: unable to access 'https://github.com/x/y.git/': Could not resolve host: github.com", 'network'],
    ["fatal: Unable to create '/r/.git/index.lock': File exists.", 'locked'],
    ["error: The branch 'spike' is not fully merged.", 'not-merged'],
    ['fatal: You are not currently on a branch.', 'detached'],
    ["fatal: couldn't find remote ref feature/x", 'no-remote-ref'],
    ['fatal: not a git repository (or any of the parent directories): .git', 'not-a-repo'],
  ]
  for (const [raw, code] of cases) assert.equal(explainError(raw).code, code, raw)
  assert.match(explainError("error: The branch 'spike' is not fully merged.").message, /„spike“/)
})

test('unknown errors keep git text without prefixes; German messages pass through', () => {
  assert.deepEqual(explainError('fatal: something odd happened'), { message: 'something odd happened' })
  assert.deepEqual(explainError('Kein Remote konfiguriert.'), { message: 'Kein Remote konfiguriert.' })
  assert.equal(explainError('').message, 'Unbekannter Fehler')
})
