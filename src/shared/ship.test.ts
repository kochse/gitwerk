import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyShipLine, describeTool, finishShip, MAX_ENTRIES, addEntry, newShip } from './ship.ts'

const line = (o: unknown) => JSON.stringify(o)

test('tool calls are described briefly', () => {
  assert.equal(describeTool('Bash', { command: 'git   push\n -u origin x' }), '$ git push -u origin x')
  assert.equal(describeTool('Edit', { file_path: '/r/a.ts', old_string: 'x' }), 'Edit /r/a.ts')
  assert.equal(describeTool('Grep', { pattern: 'TODO' }), 'Grep TODO')
  assert.equal(describeTool('Skill', {}), 'Skill')
})

test('stream-json lines become log entries, status and PR link', () => {
  const s = newShip('/r', 'feat/x', 1)
  assert.equal(applyShipLine(s, 'not json'), false)
  assert.equal(applyShipLine(s, line({ type: 'system', subtype: 'hook_started', session_id: 'abc' })), false)
  assert.equal(s.sessionId, 'abc')
  assert.ok(applyShipLine(s, line({ type: 'system', subtype: 'init' })))
  assert.ok(applyShipLine(s, line({ type: 'system', subtype: 'task_summary', detail: 'Pushing branch' })))
  assert.equal(s.status, 'Pushing branch')

  assert.ok(applyShipLine(s, line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'gh pr create' } }] } })))
  assert.ok(
    !applyShipLine(s, line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'https://github.com/o/r/pull/42\n', is_error: false }] } })),
  )
  assert.equal(s.prUrl, 'https://github.com/o/r/pull/42')
  assert.ok(applyShipLine(s, line({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: 'boom' }], is_error: true }] } })))
  assert.ok(applyShipLine(s, line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Opened the PR.' }] } })))
  assert.ok(applyShipLine(s, line({ type: 'result', subtype: 'success', is_error: false, result: 'Merged by you. Done.', total_cost_usd: 1.5 })))

  assert.deepEqual(
    s.entries.map((e) => e.kind),
    ['start', 'tool', 'error', 'text', 'result'],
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
