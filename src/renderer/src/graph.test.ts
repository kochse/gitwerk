import { test } from 'node:test'
import assert from 'node:assert/strict'
import { headChain, layoutGraph } from './graph.ts'
import type { Commit } from '../../shared/types.ts'

const c = (hash: string, parents: string[], refs: string[] = []): Commit => ({
  hash,
  parents,
  refs,
  author: 'a',
  email: '',
  date: 0,
  subject: hash
})

test('only the line HEAD really follows is highlighted, not a side branch waiting for the same commit', () => {
  // H → A → B on the checked-out branch; F branched off B and sits between them in the list.
  const commits = [c('H', ['A'], ['HEAD -> main']), c('F', ['B'], ['feature']), c('A', ['B']), c('B', [])]
  const chain = headChain(commits)
  assert.deepEqual([...chain], ['H', 'A', 'B'])
  const { rows } = layoutGraph(commits, chain)
  const [h, f, a, b] = rows
  assert.equal(f.head, false)
  assert.equal(f.lane, 1)
  // F's line down to B is a side line, also where it passes A
  assert.ok(f.segments.filter((s) => s.x1 === 1 || s.x2 === 1).every((s) => !s.head))
  assert.ok(!a.segments.find((s) => s.y1 === 0 && s.x1 === 1)!.head)
  // HEAD's own line is highlighted, also after it joins F's lane at A
  assert.ok(h.segments.every((s) => s.head))
  assert.ok(a.segments.find((s) => s.y1 === 0 && s.x1 === 0)!.head)
  assert.ok(a.segments.find((s) => s.y1 === 1 && s.x1 === 0 && s.x2 === 1)!.head)
  // F's lane only turns thick where the curve from A arrives, not already at A's node
  assert.ok(!a.segments.find((s) => s.y1 === 1 && s.x1 === 1 && s.x2 === 1)!.head)
  assert.ok(b.segments.every((s) => s.head))
})

test('a merged-in branch is not highlighted above its merge', () => {
  // M merges S into main; S's lane leads to P, which is also on the chain
  const commits = [c('M', ['P', 'S'], ['HEAD -> main']), c('S', ['P']), c('P', [])]
  const { rows } = layoutGraph(commits, headChain(commits))
  const [m, s, p] = rows
  assert.ok(!m.segments.find((x) => x.y1 === 1 && x.x2 === 1)!.head)
  assert.ok(s.segments.filter((x) => x.x1 === 1 || x.x2 === 1).every((x) => !x.head))
  assert.ok(s.segments.filter((x) => x.x1 === 0 && x.x2 === 0).every((x) => x.head))
  assert.ok(p.segments.find((x) => x.x1 === 0 && x.x2 === 0)!.head)
})

test('the HEAD line keeps its color when it joins the lane of a side branch', () => {
  const commits = [c('H', ['A'], ['HEAD -> main']), c('F', ['B'], ['feature']), c('A', ['B']), c('B', [])]
  const { rows } = layoutGraph(commits, headChain(commits))
  const [h, f, a, b] = rows
  assert.notEqual(f.color, h.color)
  // the side line keeps its color up to the junction, the HEAD line goes on in its own
  assert.equal(a.segments.find((s) => s.y1 === 1 && s.x1 === 1 && s.x2 === 1)!.color, f.color)
  assert.equal(a.segments.find((s) => s.y1 === 1 && s.x2 === 1 && s.x1 === 0)!.color, h.color)
  assert.equal(b.color, h.color)
  assert.ok(b.segments.every((s) => s.color === h.color))
})
