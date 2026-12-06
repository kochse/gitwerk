import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  appendLog,
  checksSummary,
  commitStatus,
  defaultName,
  endCheck,
  finishRun,
  localStatusOf,
  MAX_LOG,
  newChecksRun,
  parseChecksConfig,
  serializeChecksConfig,
  startCheck,
  STATUS_CONTEXT,
  suggestFromWorkflows,
  workflowRunSteps
} from './localChecks.ts'

test('parseChecksConfig reads names and commands, names missing ones', () => {
  const list = parseChecksConfig(
    '{ "checks": [{ "name": "Typen", "run": "npm run typecheck" }, { "run": "npm test" }, { "run": "npm run typecheck" }] }'
  )
  assert.deepEqual(list, [
    { name: 'Typen', run: 'npm run typecheck' },
    { name: 'test', run: 'npm test' },
    { name: 'typecheck', run: 'npm run typecheck' }
  ])
  assert.deepEqual(parseChecksConfig(serializeChecksConfig(list)), list)
})

test('parseChecksConfig makes duplicate names unique', () => {
  const list = parseChecksConfig('{ "checks": [{ "name": "a", "run": "x" }, { "name": "a", "run": "y" }] }')
  assert.deepEqual(
    list.map((c) => c.name),
    ['a', 'a (2)']
  )
})

test('parseChecksConfig rejects broken files with an explanation', () => {
  assert.throws(() => parseChecksConfig('{'), /kein gültiges JSON/)
  assert.throws(() => parseChecksConfig('[]'), /Liste „checks“/)
  assert.throws(() => parseChecksConfig('{ "checks": {} }'), /Liste „checks“/)
  assert.throws(() => parseChecksConfig('{ "checks": [{ "name": "x" }] }'), /Check 1 .* kein Kommando/)
  assert.throws(() => parseChecksConfig('{ "checks": [{ "run": "  " }] }'), /kein Kommando/)
})

test('defaultName shortens package scripts', () => {
  assert.equal(defaultName('npm run typecheck'), 'typecheck')
  assert.equal(defaultName('pnpm lint'), 'lint')
  assert.equal(defaultName('npm test'), 'test')
  assert.equal(defaultName('npm ci'), 'npm ci')
  assert.equal(defaultName('echo a\necho b'), 'echo a')
})

const CI = `name: CI

on:
  push:
    branches: [main]

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm ci
      - run: npm run typecheck   # types
      - name: Unit tests
        run: npm test
        env:
          FOO: bar
      - name: Build
        run: |
          npm run build
          ls out
      - run: echo "\${{ github.sha }}"
      - name: In a folder
        working-directory: docs
        run: 'make html'
      - name: Folded
        run: >
          echo one
          two
`

test('workflowRunSteps finds run steps with their names', () => {
  assert.deepEqual(workflowRunSteps(CI), [
    { name: 'npm ci', run: 'npm ci' },
    { name: 'typecheck', run: 'npm run typecheck' },
    { name: 'Unit tests', run: 'npm test' },
    { name: 'Build', run: 'npm run build\nls out' },
    { name: 'In a folder', run: 'cd "docs" && make html' },
    { name: 'Folded', run: 'echo one two' }
  ])
})

test('workflowRunSteps handles CRLF, name after run and quoted values', () => {
  const yaml = ['jobs:', '  a:', '    steps:', '      - run: "npm run lint"', '        name: Lint', '      - uses: x/y@v1', ''].join('\r\n')
  assert.deepEqual(workflowRunSteps(yaml), [{ name: 'Lint', run: 'npm run lint' }])
  assert.deepEqual(workflowRunSteps('on: push\n'), [])
})

test('suggestFromWorkflows takes every distinct step once', () => {
  const other = 'jobs:\n  e2e:\n    steps:\n      - run: npm ci\n      - run: npm run test:e2e\n'
  const list = suggestFromWorkflows([
    { name: 'release.yml', text: other },
    { name: 'ci.yml', text: CI }
  ])
  assert.deepEqual(
    list.map((c) => c.run),
    ['npm ci', 'npm run typecheck', 'npm test', 'npm run build\nls out', 'cd "docs" && make html', 'echo one two', 'npm run test:e2e']
  )
})

test('a run passes, fails, skips the rest and maps to a commit status', () => {
  const r = newChecksRun(
    '/repo',
    'abc',
    'main',
    [
      { name: 'a', run: 'true' },
      { name: 'b', run: 'false' },
      { name: 'c', run: 'true' }
    ],
    1000
  )
  assert.deepEqual(commitStatus(r), { state: 'pending', description: 'Lokale Checks laufen…', context: STATUS_CONTEXT })
  startCheck(r, 0, 1000)
  assert.equal(checksSummary(r), 'Lokale Checks laufen: a (1/3)')
  appendLog(r, 'hello\n')
  endCheck(r, 0, 0, false, 2500)
  startCheck(r, 1, 2500)
  endCheck(r, 1, 2, false, 3000)
  finishRun(r, 3000)
  assert.deepEqual(
    r.checks.map((c) => c.status),
    ['success', 'failure', 'skipped']
  )
  assert.equal(r.outcome, 'failure')
  assert.equal(r.running, false)
  assert.match(r.log, /▸ a\n\$ true\nhello\n✓ a bestanden \(1\.5 s\)/)
  assert.match(r.log, /✕ b fehlgeschlagen \(Code 2/)
  assert.deepEqual(commitStatus(r), { state: 'failure', description: 'b fehlgeschlagen (1/3 bestanden)', context: STATUS_CONTEXT })
})

test('success, stop and error map to the right states', () => {
  const ok = newChecksRun('/r', 's', null, [{ name: 'a', run: 'x' }])
  startCheck(ok, 0)
  endCheck(ok, 0, 0, false)
  finishRun(ok)
  assert.deepEqual(commitStatus(ok).state, 'success')
  assert.equal(commitStatus(ok).description, '1 lokaler Check bestanden')

  const stop = newChecksRun('/r', 's', null, [
    { name: 'a', run: 'x' },
    { name: 'b', run: 'y' }
  ])
  startCheck(stop, 0)
  endCheck(stop, 0, null, true)
  finishRun(stop)
  assert.deepEqual(
    stop.checks.map((c) => c.status),
    ['stopped', 'stopped']
  )
  assert.equal(stop.outcome, 'stopped')
  assert.equal(commitStatus(stop).state, 'error')

  const early = newChecksRun('/r', 's', null, [{ name: 'a', run: 'x' }])
  finishRun(early, Date.now(), true)
  assert.equal(early.outcome, 'stopped')
  assert.deepEqual(
    early.checks.map((c) => c.status),
    ['stopped']
  )

  const err = newChecksRun('/r', 's', null, [{ name: 'a', run: 'x' }])
  err.error = 'x'.repeat(300)
  finishRun(err)
  assert.equal(err.outcome, 'error')
  assert.equal(commitStatus(err).state, 'error')
  assert.ok(commitStatus(err).description.length <= 140)
})

test('appendLog keeps the newest output', () => {
  const r = newChecksRun('/r', 's', null, [])
  for (let i = 0; i < 5000; i++) appendLog(r, `line ${i} ${'x'.repeat(60)}\n`)
  assert.ok(r.log.length <= MAX_LOG + 2)
  assert.ok(r.log.startsWith('…\nline '))
  assert.ok(r.log.endsWith(`line 4999 ${'x'.repeat(60)}\n`))
})

test('localStatusOf picks the gitwerk/local status', () => {
  assert.equal(localStatusOf([{ context: 'ci/other', state: 'success' }]), null)
  assert.deepEqual(
    localStatusOf([
      { context: 'ci/other', state: 'failure' },
      { context: 'gitwerk/local', state: 'success', description: '3 lokale Checks bestanden' }
    ]),
    {
      state: 'success',
      description: '3 lokale Checks bestanden'
    }
  )
  assert.deepEqual(localStatusOf([{ context: 'gitwerk/local', state: 'weird', description: null }]), { state: 'error', description: '' })
})
