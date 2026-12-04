import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkSummary, cleanTemplate, conventionPrompt, DEFAULT_TYPES, parseTypes } from './convention.ts'
import type { CommitConvention } from './types'

const cc: CommitConvention = { kind: 'conventional', types: ['feat', 'fix'], pattern: '', help: '' }

test('conventional commits', () => {
  assert.deepEqual(checkSummary(cc, 'feat: Login'), [])
  assert.deepEqual(checkSummary(cc, 'fix(api)!: Absturz behoben'), [])
  assert.equal(checkSummary(cc, 'Login gebaut').length, 1)
  assert.match(checkSummary(cc, 'docs: Readme')[0], /docs/)
  assert.equal(checkSummary(cc, 'feat(): x').length, 1)
  assert.equal(checkSummary(cc, 'feat:x').length, 1) // space after the colon
  assert.deepEqual(checkSummary(cc, ''), []) // nothing typed yet
})

test('regex with help text, none, invalid regex', () => {
  const re: CommitConvention = { kind: 'regex', types: [], pattern: '^[A-Z]+-\\d+ ', help: 'Ticket-Nummer vorne' }
  assert.deepEqual(checkSummary(re, 'GW-12 Knopf'), [])
  assert.deepEqual(checkSummary(re, 'Knopf'), ['Ticket-Nummer vorne'])
  assert.match(checkSummary({ ...re, help: '' }, 'Knopf')[0], /\^\[A-Z\]/)
  assert.equal(checkSummary({ ...re, pattern: '([' }, 'x').length, 1)
  assert.deepEqual(checkSummary({ ...re, kind: 'none' }, 'egal'), [])
  assert.deepEqual(checkSummary(null, 'egal'), [])
})

test('types, template, prompt', () => {
  assert.deepEqual(parseTypes('feat, fix  docs,feat'), ['feat', 'fix', 'docs'])
  assert.deepEqual(parseTypes(' '), DEFAULT_TYPES)
  assert.equal(cleanTemplate('# a\nX\n#b\n\n'), 'X')
  assert.match(conventionPrompt(cc, ''), /type\(scope\)!: subject.*feat, fix/)
  assert.match(conventionPrompt({ ...cc, kind: 'regex', pattern: '^X', help: 'h' }, 'T'), /\/\^X\/[\s\S]*h[\s\S]*<template>\nT/)
  assert.equal(conventionPrompt({ ...cc, kind: 'none' }, ''), '')
})
