import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { git, makeRepo, tempDir, toast, waitForRepo } from './helpers'

/**
 * Claude Code itself is replaced by a small script named `claude` on PATH that prints
 * stream-json lines like `claude -p "/ship" --output-format stream-json` does.
 * Nothing is pushed and no GitHub or Claude account is needed.
 */
function fakeClaude(mode: 'ship' | 'hang'): { log: string } {
  const bin = tempDir('bin')
  const log = join(bin, 'calls.txt')
  const lines = [
    { type: 'system', subtype: 'init', session_id: 's-1' },
    { type: 'system', subtype: 'task_summary', detail: 'Pushing feat/ship' },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'git push -u origin feat/ship' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'pushed', is_error: false }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'gh pr create --fill' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'https://github.com/example/demo/pull/7', is_error: false }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Pull request opened and reviewed.' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'PR #7 was merged.', total_cost_usd: 0.42 },
  ]
  const script = [
    '#!/usr/bin/env node',
    `require('fs').appendFileSync(${JSON.stringify(log)}, process.cwd() + ' ' + process.argv.slice(2).join(' ') + '\\n')`,
    mode === 'hang'
      ? `console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-2' })); setInterval(() => {}, 1000)`
      : `const lines = ${JSON.stringify(lines)}; let i = 0; const t = setInterval(() => { if (i < lines.length) console.log(JSON.stringify(lines[i++])); else { clearInterval(t); process.exit(0) } }, 120)`,
  ].join('\n')
  const file = join(bin, 'claude')
  writeFileSync(file, script)
  chmodSync(file, 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
  return { log }
}

const shipRepo = () =>
  makeRepo('ship', (d) => {
    git(d, 'remote', 'add', 'origin', 'https://github.com/example/demo.git')
    git(d, 'switch', '-q', '-c', 'feat/ship')
  })

test('ship: runs claude -p /ship in the repository and shows the log, PR link and result', async ({ start }) => {
  test.skip(process.platform === 'win32', 'fake claude is a shell script')
  const { log } = fakeClaude('ship')
  const repo = shipRepo()
  const { page } = await start({ open: repo })
  await waitForRepo(page, 'feat/ship')

  await page.locator('.titlebar').getByRole('button', { name: /Ship/ }).click()
  const panel = page.locator('.ship-modal')
  await expect(panel).toContainText('committet und pusht die Arbeit auf „feat/ship“')
  await panel.getByRole('button', { name: '/ship starten' }).click()

  await expect(panel.locator('.ship-badge')).toHaveText('fertig')
  await expect(panel).toContainText('$ git push -u origin feat/ship')
  await expect(panel).toContainText('Pull request opened and reviewed.')
  await expect(panel).toContainText('PR #7 was merged.')
  await expect(panel).toContainText('0.42')
  await expect(panel.getByRole('button', { name: /Pull Request #7/ })).toBeVisible()

  const call = readFileSync(log, 'utf8').trim()
  expect(call).toBe(`${repo} -p /ship --output-format stream-json --verbose --permission-mode auto`)
})

test('ship: a running /ship keeps going when the panel is closed and can be stopped', async ({ start }) => {
  test.skip(process.platform === 'win32', 'fake claude is a shell script')
  fakeClaude('hang')
  const repo = shipRepo()
  const { page } = await start({ open: repo })
  await waitForRepo(page, 'feat/ship')

  const button = page.locator('.titlebar').getByRole('button', { name: /Ship/ })
  await button.click()
  const panel = page.locator('.ship-modal')
  await panel.getByRole('button', { name: '/ship starten' }).click()
  await expect(panel.locator('.ship-badge')).toHaveText('läuft')

  await panel.getByRole('button', { name: 'Im Hintergrund weiterlaufen lassen' }).click()
  await expect(panel).toBeHidden()
  await expect(button).toHaveClass(/running/)

  await button.click()
  await panel.getByRole('button', { name: '/ship abbrechen' }).click()
  await expect(panel.locator('.ship-badge')).toHaveText('abgebrochen')
  await expect(panel).toContainText('/ship wurde abgebrochen.')
  await panel.getByRole('button', { name: 'Schließen' }).click()
  await expect(button).not.toHaveClass(/running/)
  await expect(toast(page, '/ship')).toHaveCount(0)
})
