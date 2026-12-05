import { test } from 'node:test'
import assert from 'node:assert/strict'
import { removeBlocker, sortWorktrees, syncLabel } from './worktrees.ts'

const w = (o: Partial<Parameters<typeof removeBlocker>[0]> = {}) => ({ current: false, locked: false, changes: 0, ship: null, ...o })
const ship = (running: boolean) => ({ running, outcome: null, status: null, prUrl: null })

test('removeBlocker: only clean, unlocked, idle other worktrees can go', () => {
  assert.equal(removeBlocker(w()), null)
  assert.match(removeBlocker(w({ current: true }))!, /dieses Tabs/)
  assert.match(removeBlocker(w({ locked: true }))!, /gesperrt/)
  assert.match(removeBlocker(w({ ship: ship(true) }))!, /\/ship/)
  assert.equal(removeBlocker(w({ ship: ship(false) })), null)
  assert.match(removeBlocker(w({ changes: 3 }))!, /3 uncommittete/)
})

test('syncLabel', () => {
  assert.equal(syncLabel({ ahead: 0, behind: 0 }), '')
  assert.equal(syncLabel({ ahead: 2, behind: 0 }), '↑2')
  assert.equal(syncLabel({ ahead: 2, behind: 1 }), '↑2 ↓1')
})

test('sortWorktrees: current, then running /ship, then newest commit', () => {
  const list = [
    { path: '/a', current: false, ship: null, date: 100 },
    { path: '/b', current: false, ship: null, date: 300 },
    { path: '/c', current: false, ship: ship(true), date: 1 },
    { path: '/d', current: true, ship: null, date: 0 }
  ]
  assert.deepEqual(
    sortWorktrees(list).map((x) => x.path),
    ['/d', '/c', '/b', '/a']
  )
})
