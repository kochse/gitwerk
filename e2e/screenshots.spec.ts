/**
 * Screenshots for the README (docs/screenshots/*.png), taken from a demo repository.
 * Not part of the normal test run:
 *
 *   npm run build && GITWERK_SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts
 */
import { test, expect } from './fixtures'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { APP_DIR, commitRow, fileRow, git, gitMaybe, tempDir, waitForRepo, write } from './helpers'

test.skip(!process.env.GITWERK_SCREENSHOTS, 'only with GITWERK_SCREENSHOTS=1')

const OUT = join(APP_DIR, 'docs', 'screenshots')
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

const PEOPLE = {
  anna: ['Anna Berger', 'anna@example.com'],
  jonas: ['Jonas Weber', 'jonas@example.com'],
  lea: ['Lea Schmidt', 'lea@example.com']
} as const
type Who = keyof typeof PEOPLE

/** git as `who`, with author and committer date `daysAgo` days back. */
function gitAs(dir: string, who: Who, daysAgo: number, ...args: string[]) {
  const [name, email] = PEOPLE[who]
  const date = new Date(Date.now() - daysAgo * 86_400_000 - 3_600_000 * (daysAgo % 7)).toISOString()
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], {
    cwd: dir,
    stdio: 'ignore',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date
    }
  })
}

function commit(dir: string, who: Who, daysAgo: number, msg: string) {
  git(dir, 'add', '-A')
  gitAs(dir, who, daysAgo, 'commit', '-q', '-m', msg)
}

function mergeNoFf(dir: string, who: Who, daysAgo: number, branch: string, msg: string) {
  gitAs(dir, who, daysAgo, 'merge', '-q', '--no-ff', branch, '-m', msg)
}

const WEATHER = `export interface Forecast {
  city: string
  temperature: number
  wind: number
}

export async function forecast(city: string): Promise<Forecast> {
  const res = await fetch(\`https://api.example.com/weather?city=\${city}\`)
  const data = await res.json()
  return { city, temperature: data.temp, wind: data.wind }
}
`

/** A small weather app with feature branches, merges, a tag and work in progress. */
function demoRepo(): string {
  const dir = join(tempDir('wetter'), 'wetter')
  mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  write(dir, 'README.md', '# Wetter\n\nKleine Wetter-App.\n')
  write(dir, 'package.json', JSON.stringify({ name: 'wetter', version: '0.1.0', scripts: { test: 'node --test' } }, null, 2) + '\n')
  commit(dir, 'anna', 30, 'Projekt angelegt')
  write(dir, 'src/weather.ts', WEATHER)
  commit(dir, 'anna', 28, 'Vorhersage über die Wetter-API laden')
  write(dir, 'src/format.ts', 'export const celsius = (t: number) => `${t.toFixed(1)} °C`\n')
  commit(dir, 'jonas', 26, 'Temperatur formatieren')

  git(dir, 'switch', '-q', '-c', 'feature/cache')
  write(
    dir,
    'src/cache.ts',
    'const store = new Map<string, { at: number; value: unknown }>()\n\nexport function cached<T>(key: string, maxAge: number, load: () => Promise<T>): Promise<T> {\n  const hit = store.get(key)\n  if (hit && Date.now() - hit.at < maxAge) return Promise.resolve(hit.value as T)\n  return load().then((value) => (store.set(key, { at: Date.now(), value }), value))\n}\n'
  )
  commit(dir, 'lea', 24, 'Antworten der API zwischenspeichern')
  write(
    dir,
    'src/weather.ts',
    WEATHER.replace(
      'export async function forecast(city: string): Promise<Forecast> {\n  const res',
      'export async function forecast(city: string): Promise<Forecast> {\n  // cached for ten minutes\n  const res'
    )
  )
  commit(dir, 'lea', 23, 'Cache für die Vorhersage nutzen')
  git(dir, 'switch', '-q', 'main')
  write(dir, 'README.md', '# Wetter\n\nKleine Wetter-App für die Kommandozeile.\n\n```\nnpx wetter Berlin\n```\n')
  commit(dir, 'anna', 22, 'README: Aufruf beschrieben')
  mergeNoFf(dir, 'anna', 21, 'feature/cache', 'Merge pull request #12 from feature/cache')
  git(dir, 'tag', 'v0.1.0')

  write(
    dir,
    'src/cli.ts',
    "import { forecast } from './weather'\nimport { celsius } from './format'\n\nconst city = process.argv[2] ?? 'Berlin'\nforecast(city).then((f) => console.log(`${f.city}: ${celsius(f.temperature)}`))\n"
  )
  commit(dir, 'jonas', 18, 'Kommandozeile: Stadt als Argument (#14)')
  git(dir, 'switch', '-q', '-c', 'feature/wind')
  write(
    dir,
    'src/format.ts',
    'export const celsius = (t: number) => `${t.toFixed(1)} °C`\nexport const kmh = (v: number) => `${Math.round(v * 3.6)} km/h`\n'
  )
  commit(dir, 'lea', 15, 'Windgeschwindigkeit in km/h')
  git(dir, 'switch', '-q', 'main')
  write(
    dir,
    'src/weather.ts',
    WEATHER.replace('  wind: number\n', '  wind: number\n  /** chance of rain, 0–1 */\n  rain: number\n').replace(
      'wind: data.wind }',
      'wind: data.wind, rain: data.rain ?? 0 }'
    )
  )
  commit(dir, 'anna', 12, 'Regenwahrscheinlichkeit in der Vorhersage')
  mergeNoFf(dir, 'jonas', 10, 'feature/wind', 'Merge pull request #15 from feature/wind')
  write(dir, 'package.json', JSON.stringify({ name: 'wetter', version: '0.2.0', scripts: { test: 'node --test' } }, null, 2) + '\n')
  commit(dir, 'anna', 8, 'Version 0.2.0')
  git(dir, 'tag', 'v0.2.0')

  git(dir, 'switch', '-q', '-c', 'feature/radar')
  write(
    dir,
    'src/radar.ts',
    'export async function radar(city: string): Promise<string> {\n  const res = await fetch(`https://api.example.com/radar?city=${city}`)\n  return (await res.text()).trim()\n}\n'
  )
  commit(dir, 'lea', 5, 'Regenradar als ASCII-Karte')
  write(
    dir,
    'src/cli.ts',
    "import { forecast } from './weather'\nimport { celsius } from './format'\nimport { radar } from './radar'\n\nconst city = process.argv[2] ?? 'Berlin'\nforecast(city).then((f) => console.log(`${f.city}: ${celsius(f.temperature)}`))\nif (process.argv.includes('--radar')) radar(city).then(console.log)\n"
  )
  commit(dir, 'lea', 4, 'CLI: Option --radar')
  git(dir, 'switch', '-q', 'main')
  write(
    dir,
    'src/format.ts',
    'export const celsius = (t: number) => `${t.toFixed(1)} °C`\nexport const kmh = (v: number) => `${Math.round(v * 3.6)} km/h`\nexport const percent = (p: number) => `${Math.round(p * 100)} %`\n'
  )
  commit(dir, 'jonas', 2, 'Prozentwerte formatieren')

  // work in progress: one change staged, one not
  write(
    dir,
    'src/cli.ts',
    "import { forecast } from './weather'\nimport { celsius, kmh, percent } from './format'\n\nconst city = process.argv[2] ?? 'Berlin'\nforecast(city).then((f) => {\n  console.log(`${f.city}: ${celsius(f.temperature)}`)\n  console.log(`Wind ${kmh(f.wind)} · Regen ${percent(f.rain)}`)\n})\n"
  )
  write(
    dir,
    'README.md',
    '# Wetter\n\nKleine Wetter-App für die Kommandozeile.\n\n```\nnpx wetter Berlin\n```\n\nZeigt Temperatur, Wind und Regenwahrscheinlichkeit.\n'
  )
  git(dir, 'add', 'README.md')
  return dir
}

/** The same app in the middle of merging feature/units, which conflicts with main in format.ts and weather.ts. */
function mergeRepo(): string {
  const dir = join(tempDir('wetter-merge'), 'wetter')
  mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  write(dir, 'src/weather.ts', WEATHER)
  write(
    dir,
    'src/format.ts',
    'export const celsius = (t: number) => `${t.toFixed(1)} °C`\n\nexport function windText(v: number): string {\n  return `${v} m/s`\n}\n'
  )
  commit(dir, 'anna', 20, 'Vorhersage und Formatierung')
  git(dir, 'switch', '-q', '-c', 'feature/units')
  write(
    dir,
    'src/format.ts',
    "export const celsius = (t: number) => `${t.toFixed(1)} °C`\n\nexport function windText(v: number, unit: 'kmh' | 'ms' = 'kmh'): string {\n  return unit === 'kmh' ? `${Math.round(v * 3.6)} km/h` : `${v} m/s`\n}\n"
  )
  commit(dir, 'lea', 6, 'Wind wahlweise in km/h (#21)')
  git(dir, 'switch', '-q', 'main')
  write(
    dir,
    'src/format.ts',
    'export const celsius = (t: number) => `${t.toFixed(1)} °C`\n\nexport function windText(v: number): string {\n  const beaufort = Math.min(12, Math.round(Math.cbrt((v / 0.836) ** 2)))\n  return `${v} m/s (Bft ${beaufort})`\n}\n'
  )
  commit(dir, 'jonas', 3, 'Windstärke zusätzlich in Beaufort')
  gitMaybe(dir, 'merge', '-q', 'feature/units')
  return dir
}

async function shot(page: Page, name: string) {
  mkdirSync(OUT, { recursive: true })
  await page.locator('.toast').evaluateAll((els) => els.forEach((e) => e.remove()))
  await page.mouse.move(1, 1)
  await page.waitForTimeout(600)
  await page.screenshot({ path: join(OUT, name) })
}

async function palette(page: Page, query: string, item: string) {
  await page.keyboard.press(`${mod}+k`)
  await page.locator('.palette .pal-input').fill(query)
  await expect(page.locator('.palette .pal-item.on')).toContainText(item)
  await page.keyboard.press('Enter')
}

test('README screenshots', async ({ start }) => {
  test.setTimeout(120_000)
  const repo = demoRepo()
  const { app, page } = await start({ open: repo })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900))
  await waitForRepo(page)

  // history with the details of a merge commit
  await commitRow(page, 'Regenwahrscheinlichkeit in der Vorhersage').click()
  await expect(page.getByText('Regenwahrscheinlichkeit in der Vorhersage')).not.toHaveCount(1)
  await shot(page, 'verlauf.png')

  // a diff of the work in progress, dark
  await palette(page, 'dunkel', 'Erscheinungsbild: Dunkel')
  await page.locator('aside.side .item', { hasText: 'Änderungen' }).first().click()
  await fileRow(page, 'src/cli.ts', false).click()
  await expect(page.locator('.diff .dh-title')).toContainText('cli.ts')
  await shot(page, 'diff.png')
  await palette(page, 'hell', 'Erscheinungsbild: Hell')

  // the merge editor
  const merging = mergeRepo()
  const second = await start({ open: merging })
  await second.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900))
  await waitForRepo(second.page)
  const cockpit = second.page.getByTestId('merge-cockpit')
  await cockpit.getByRole('button', { name: 'Konflikte lösen ⇥' }).click()
  const editor = second.page.locator('.conflict')
  await expect(editor.locator('.cf-why')).toContainText('Beide Seiten')
  await editor.getByRole('button', { name: '◆ Basis zeigen' }).click()
  await shot(second.page, 'merge.png')
})
