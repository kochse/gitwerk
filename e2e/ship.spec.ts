import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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
    { type: 'result', subtype: 'success', is_error: false, result: 'PR #7 was merged.', total_cost_usd: 0.42 }
  ]
  const script = [
    '#!/usr/bin/env node',
    `require('fs').appendFileSync(${JSON.stringify(log)}, process.cwd() + ' ' + process.argv.slice(2).join(' ') + '\\n')`,
    mode === 'hang'
      ? `console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-2' })); setInterval(() => {}, 1000)`
      : `const lines = ${JSON.stringify(lines)}; let i = 0; const t = setInterval(() => { if (i < lines.length) console.log(JSON.stringify(lines[i++])); else { clearInterval(t); process.exit(0) } }, 120)`
  ].join('\n')
  const file = join(bin, 'claude')
  writeFileSync(file, script)
  chmodSync(file, 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
  return { log }
}

/** A stand-in for the terminal (Settings → Tools → custom command) that logs what it should run. */
function fakeTerminal(userData: string): { log: string } {
  const bin = tempDir('term')
  const log = join(bin, 'terminal.txt')
  const file = join(bin, 'fake-terminal')
  writeFileSync(
    file,
    [
      '#!/usr/bin/env node',
      `require('fs').appendFileSync(${JSON.stringify(log)}, process.cwd() + ' ' + process.argv.slice(2).join(' ') + '\\n')`
    ].join('\n')
  )
  chmodSync(file, 0o755)
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ tools: { terminal: 'custom', terminalCommand: file } }))
  return { log }
}

const calls = (log: string) => readFileSync(log, 'utf8').trim().split('\n')
const stream = '--output-format stream-json --verbose --permission-mode auto'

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

test('ship: a finished run can be continued with a message, in the panel and in the terminal', async ({ start }) => {
  test.skip(process.platform === 'win32', 'fake claude is a shell script')
  const { log } = fakeClaude('ship')
  const repo = shipRepo()
  const userData = tempDir('userdata')
  const term = fakeTerminal(userData)
  const { page } = await start({ open: repo, userData })
  await waitForRepo(page, 'feat/ship')

  await page.locator('.titlebar').getByRole('button', { name: /Ship/ }).click()
  const panel = page.locator('.ship-modal')
  await panel.getByRole('button', { name: '/ship starten' }).click()
  await expect(panel.locator('.ship-badge')).toHaveText('fertig')

  await panel.getByPlaceholder('Nachricht an Claude zum Fortsetzen (optional)…').fill('Bitte noch die Doku')
  await panel.getByRole('button', { name: 'Fortsetzen', exact: true }).click()
  await expect(panel).toContainText('Fortgesetzt: Bitte noch die Doku')
  await expect(panel.locator('.ship-badge')).toHaveText('läuft')
  await expect(panel.locator('.ship-badge')).toHaveText('fertig')
  expect(calls(log)[1]).toBe(`${repo} -p Bitte noch die Doku --resume s-1 ${stream}`)

  await panel.getByRole('button', { name: 'Im Terminal fortsetzen' }).click()
  await expect.poll(() => (existsSync(term.log) ? readFileSync(term.log, 'utf8').trim() : '')).toBe(`${repo} claude --resume s-1`)
})

test('ship: /steward from the split menu and "fix CI" from the palette use the same panel', async ({ start }) => {
  test.skip(process.platform === 'win32', 'fake claude is a shell script')
  const { log } = fakeClaude('ship')
  const repo = shipRepo()
  const { page } = await start({ open: repo })
  await waitForRepo(page, 'feat/ship')
  const panel = page.locator('.ship-modal')

  await page.locator('.titlebar .ship-more').click()
  await page
    .locator('.ctx')
    .getByRole('menuitem', { name: /\/steward: bestehenden PR betreuen/ })
    .click()
  await expect(panel.locator('h2')).toHaveText('🚀 Claude Code /steward')
  await expect(panel).toContainText('betreut den bestehenden Pull Request von „feat/ship“')
  await panel.getByRole('button', { name: '/steward starten' }).click()
  await expect(panel.locator('.ship-badge')).toHaveText('fertig')
  await expect(panel).toContainText('/steward gestartet auf feat/ship')
  expect(calls(log)[0]).toBe(`${repo} -p /steward ${stream}`)
  await panel.getByRole('button', { name: 'Schließen' }).click()

  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+k`)
  await page.locator('.palette .pal-input').fill('CI mit Claude Code')
  await expect(page.locator('.palette .pal-item.on')).toContainText('CI mit Claude Code reparieren…')
  await page.keyboard.press('Enter')
  await expect(panel.locator('h2')).toHaveText('🚀 Claude Code CI reparieren')
  await expect(panel).toContainText('Letzten Lauf anzeigen (/steward, fertig)')
  await panel.getByRole('button', { name: 'CI-Reparatur starten' }).click()
  await expect(panel.locator('.ship-badge')).toHaveText('fertig')
  const fix = calls(log)[1]
  expect(fix.startsWith(`${repo} -p A CI check of the current branch "feat/ship" failed.`)).toBe(true)
  expect(fix.endsWith(stream)).toBe(true)
})

test('ship: the last run is shown after a restart; one cut off by quitting shows as stopped and can be continued', async ({ start }) => {
  test.skip(process.platform === 'win32', 'fake claude is a shell script')
  fakeClaude('hang')
  const repo = shipRepo()
  const userData = tempDir('userdata')
  const first = await start({ open: repo, userData })
  await waitForRepo(first.page, 'feat/ship')
  await first.page.locator('.titlebar').getByRole('button', { name: /Ship/ }).click()
  await first.page.locator('.ship-modal').getByRole('button', { name: '/ship starten' }).click()
  await expect(first.page.locator('.ship-modal .ship-badge')).toHaveText('läuft')
  // Claude Code reported its session (the init line)
  await expect(first.page.locator('.ship-modal .ship-status')).toHaveText('Claude arbeitet…')
  // answer "Claude Code is still running – quit?" with "Quit"
  await first.app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = (() => 0) as typeof dialog.showMessageBoxSync
  })
  await first.close()
  expect(readdirSync(join(userData, 'ship')).length).toBe(1)

  const { log } = fakeClaude('ship')
  const { page } = await start({ open: repo, userData })
  await waitForRepo(page, 'feat/ship')
  await page.locator('.titlebar').getByRole('button', { name: /Ship/ }).click()
  const panel = page.locator('.ship-modal')
  await expect(panel.locator('.ship-badge')).toHaveText('abgebrochen (Gitwerk beendet)')
  await expect(panel).toContainText('Abgebrochen, weil Gitwerk beendet wurde.')
  await panel.getByRole('button', { name: 'Fortsetzen', exact: true }).click()
  await expect(panel.locator('.ship-badge')).toHaveText('fertig')
  expect(calls(log)[0]).toBe(`${repo} -p Continue where you left off. --resume s-2 ${stream}`)
})
