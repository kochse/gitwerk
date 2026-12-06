import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addEntry,
  applyShipLine,
  describeTool,
  finishShip,
  loadedShip,
  MAX_ENTRIES,
  MAX_SAVED_ENTRIES,
  newShip,
  RESOLVE_PROMPT,
  RESUME_PROMPT,
  resumeShip,
  savedShip,
  SHIP_ARGS,
  shipArgs,
  shipForPull,
  shipSummary,
  validSessionId
} from './ship.ts'

const line = (o: unknown) => JSON.stringify(o)

test('tool calls are described briefly', () => {
  assert.equal(describeTool('Bash', { command: 'git   push\n -u origin x' }), '$ git push -u origin x')
  assert.equal(describeTool('Edit', { file_path: '/r/a.ts', old_string: 'x' }), 'Edit /r/a.ts')
  assert.equal(describeTool('Grep', { pattern: 'TODO' }), 'Grep TODO')
  assert.equal(describeTool('Skill', {}), 'Skill')
})

test('stream-json lines become log entries, status and PR link', () => {
  const s = newShip('/r', 'feat/x', 'ship', 1)
  assert.equal(applyShipLine(s, 'not json'), false)
  assert.equal(applyShipLine(s, line({ type: 'system', subtype: 'hook_started', session_id: 'abc' })), false)
  assert.equal(s.sessionId, 'abc')
  assert.ok(applyShipLine(s, line({ type: 'system', subtype: 'init' })))
  assert.ok(applyShipLine(s, line({ type: 'system', subtype: 'task_summary', detail: 'Pushing branch' })))
  assert.equal(s.status, 'Pushing branch')

  assert.ok(
    applyShipLine(
      s,
      line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'gh pr create' } }] } })
    )
  )
  assert.ok(
    !applyShipLine(
      s,
      line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'https://github.com/o/r/pull/42\n', is_error: false }] } })
    )
  )
  assert.equal(s.prUrl, 'https://github.com/o/r/pull/42')
  assert.ok(
    applyShipLine(
      s,
      line({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: 'boom' }], is_error: true }] } })
    )
  )
  assert.ok(applyShipLine(s, line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Opened the PR.' }] } })))
  assert.ok(
    applyShipLine(s, line({ type: 'result', subtype: 'success', is_error: false, result: 'Merged by you. Done.', total_cost_usd: 1.5 }))
  )

  assert.deepEqual(
    s.entries.map((e) => e.kind),
    ['start', 'tool', 'error', 'text', 'result']
  )
  assert.equal(s.entries[2].detail, 'boom')
  assert.equal(s.outcome, 'success')
  assert.equal(s.costUsd, 1.5)

  finishShip(s, 0, false, '', 9)
  assert.equal(s.running, false)
  assert.equal(s.endedAt, 9)
  assert.equal(s.entries.length, 5, 'a result line already closed the log')
})

test('a crash or a stop is reported', () => {
  const crashed = newShip('/r', null)
  finishShip(crashed, 1, false, 'line1\nError: not logged in\n')
  assert.equal(crashed.outcome, 'error')
  assert.match(crashed.entries.at(-1)!.detail!, /not logged in/)

  const stopped = newShip('/r', 'x')
  finishShip(stopped, null, true, '')
  assert.equal(stopped.outcome, 'stopped')
})

test('the log keeps only the newest entries', () => {
  const s = newShip('/r', 'x')
  for (let i = 0; i < MAX_ENTRIES + 10; i++) addEntry(s, { kind: 'tool', text: String(i) })
  assert.equal(s.entries.length, MAX_ENTRIES)
  assert.equal(s.entries.at(-1)!.text, String(MAX_ENTRIES + 9))
})

test('each command gets its claude arguments; a resume continues the session', () => {
  const stream = ['--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto']
  assert.deepEqual(shipArgs('ship', 'x'), SHIP_ARGS)
  assert.deepEqual(shipArgs('ship', 'x'), ['-p', '/ship', ...stream])
  assert.deepEqual(shipArgs('steward', 'x'), ['-p', '/steward', ...stream])
  const fix = shipArgs('fixci', 'feat/ci')
  assert.equal(fix[0], '-p')
  assert.match(fix[1], /"feat\/ci"/)
  assert.match(fix[1], /commit/)
  assert.match(fix[1], /push/)
  assert.deepEqual(fix.slice(2), stream)
  assert.deepEqual(shipArgs('resolve', null), ['-p', RESOLVE_PROMPT, ...stream])
  assert.match(RESOLVE_PROMPT, /Do NOT run `git add`/)
  assert.match(RESOLVE_PROMPT, /do not push/)
  assert.deepEqual(shipArgs('steward', 'x', { sessionId: 's-1' }), ['-p', RESUME_PROMPT, '--resume', 's-1', ...stream])
  assert.deepEqual(shipArgs('ship', 'x', { sessionId: 's-1', message: '  Bitte auch die Doku  ' }), [
    '-p',
    'Bitte auch die Doku',
    '--resume',
    's-1',
    ...stream
  ])
})

test('session ids must look like ids (they end up in a terminal command)', () => {
  assert.ok(validSessionId('3f2a-b1_c'))
  assert.ok(!validSessionId('a; rm -rf /'))
  assert.ok(!validSessionId(''))
  assert.ok(!validSessionId(42))
  const s = newShip('/r', 'x')
  applyShipLine(s, line({ type: 'system', subtype: 'hook', session_id: '$(evil)' }))
  assert.equal(s.sessionId, null)
})

test('a continued run takes the new session id and logs the message', () => {
  const s = newShip('/r', 'x', 'steward', 1)
  applyShipLine(s, line({ type: 'system', subtype: 'init', session_id: 'old' }))
  finishShip(s, null, true, '', 2)
  assert.equal(s.outcome, 'stopped')
  assert.match(s.entries.at(-1)!.text, /^\/steward wurde abgebrochen/)

  resumeShip(s, 'Mach mit den Kommentaren weiter', 5)
  assert.equal(s.running, true)
  assert.equal(s.outcome, null)
  assert.equal(s.endedAt, null)
  assert.equal(s.startedAt, 5)
  assert.equal(s.entries.at(-1)!.kind, 'start')
  assert.match(s.entries.at(-1)!.text, /Mach mit den Kommentaren weiter/)
  applyShipLine(s, line({ type: 'assistant', session_id: 'other', message: { content: [] } }))
  assert.equal(s.sessionId, 'old', 'only the init line replaces a known id')
  applyShipLine(s, line({ type: 'system', subtype: 'init', session_id: 'new' }))
  assert.equal(s.sessionId, 'new')
})

test('a saved run is trimmed; one that was running when Gitwerk quit loads as stopped', () => {
  const s = newShip('/r', 'x', 'fixci', 1)
  s.sessionId = 's-9'
  for (let i = 0; i < MAX_SAVED_ENTRIES + 20; i++) addEntry(s, { kind: 'tool', text: String(i), detail: 'y'.repeat(2000) })
  const saved = JSON.parse(JSON.stringify(savedShip(s)))
  assert.equal(saved.entries.length, MAX_SAVED_ENTRIES)
  assert.ok(saved.entries[0].detail.length <= 600)
  assert.equal(s.entries.length, MAX_SAVED_ENTRIES + 21, 'the live run is untouched')

  const loaded = loadedShip(saved, '/r', 50)!
  assert.equal(loaded.running, false)
  assert.equal(loaded.interrupted, true)
  assert.equal(loaded.outcome, 'stopped')
  assert.equal(loaded.endedAt, 50)
  assert.equal(loaded.command, 'fixci')
  assert.equal(loaded.sessionId, 's-9')
  assert.match(loaded.entries.at(-1)!.text, /Gitwerk beendet/)

  finishShip(s, 0, false, '')
  const done = loadedShip(JSON.parse(JSON.stringify(savedShip(s))), '/r')!
  assert.equal(done.outcome, 'success')
  assert.ok(!done.interrupted)

  assert.equal(loadedShip(saved, '/other'), null, 'a file for another repository')
  assert.equal(loadedShip({ nope: 1 }, '/r'), null)
  assert.equal(loadedShip(null, '/r'), null)
  assert.equal(loadedShip({ ...saved, command: 'rm', sessionId: 'a b' }, '/r')!.command, 'ship')
  assert.equal(loadedShip({ ...saved, command: 'resolve' }, '/r')!.command, 'resolve')
  assert.equal(loadedShip({ ...saved, sessionId: 'a b' }, '/r')!.sessionId, null)
})

test('compact status for the PR cockpit', () => {
  const s = newShip('/r', 'feat/x')
  applyShipLine(s, line({ type: 'system', subtype: 'task_summary', detail: 'Fixing lint' }))
  assert.equal(shipSummary(s), 'Fixing lint')
  assert.ok(shipForPull(s, 'feat/x', 3))
  assert.ok(!shipForPull(s, 'main', 3))
  assert.ok(!shipForPull(null, 'feat/x', 3))
  s.prUrl = 'https://github.com/o/r/pull/12'
  assert.ok(shipForPull(s, 'other-name', 12), 'the PR link decides once known')
  assert.ok(!shipForPull(s, 'feat/x', 3))
  applyShipLine(s, line({ type: 'result', subtype: 'success', is_error: false, result: 'All checks green.\nDone.' }))
  finishShip(s, 0, false, '')
  assert.equal(shipSummary(s), 'All checks green. Done.')
})
