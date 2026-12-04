import { app, safeStorage } from 'electron'
import { execFile } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChecksInfo, PullRequest } from '../shared/types'
import { tr } from '../shared/i18n'

/** owner/repo of a GitHub remote URL (https, ssh or scp-like), else null. */
export function parseGitHubRemote(url: string): { owner: string; repo: string } | null {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.trim())
  return m ? { owner: m[1], repo: m[2] } : null
}

// ---- token: stored one first, else the gh CLI, else none (public repos only) ----

const tokenFile = () => join(app.getPath('userData'), 'github-token.bin')
let ghToken: string | null | undefined // cached result of `gh auth token`

export async function setToken(token: string): Promise<void> {
  const t = token.trim()
  if (!t) return rm(tokenFile(), { force: true })
  if (!safeStorage.isEncryptionAvailable()) throw new Error(tr('Auf diesem System kann der Token nicht verschlüsselt gespeichert werden.'))
  await writeFile(tokenFile(), safeStorage.encryptString(t), { mode: 0o600 })
}

function fromGhCli(): Promise<string | null> {
  // GUI apps on macOS do not get the shell's PATH, so look in the usual places too.
  const PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', process.env.PATH ?? ''].join(':')
  return new Promise((done) =>
    execFile('gh', ['auth', 'token'], { env: { ...process.env, PATH }, timeout: 5000 }, (err, out) => done(err ? null : out.trim() || null))
  )
}

/** Where requests get their token from. */
export async function tokenSource(): Promise<'stored' | 'gh' | 'none'> {
  try {
    if (safeStorage.isEncryptionAvailable() && safeStorage.decryptString(await readFile(tokenFile()))) return 'stored'
  } catch {
    // no stored token
  }
  if (ghToken === undefined) ghToken = await fromGhCli()
  return ghToken ? 'gh' : 'none'
}

async function token(): Promise<string | null> {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const t = safeStorage.decryptString(await readFile(tokenFile()))
      if (t) return t
    }
  } catch {
    // no stored token
  }
  if (ghToken === undefined) ghToken = await fromGhCli()
  return ghToken
}

// ---- API -------------------------------------------------------------------

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ data: T; auth: boolean }> {
  const t = await token()
  if (init.method && !t) throw new Error(tr('Zum Erstellen eines Pull Requests wird ein GitHub-Token benötigt (Einstellungen → GitHub oder „gh auth login“).'))
  const res = await fetch(`https://api.github.com${path}`, {
    method: init.method ?? 'GET',
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Gitwerk',
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
    },
    signal: AbortSignal.timeout(15000),
  })
  if (res.status === 401) throw new Error(tr('GitHub hat den Token abgelehnt.'))
  if (res.status === 403 || res.status === 429)
    throw new Error(t ? tr('GitHub-Anfragelimit erreicht.') : tr('GitHub-Anfragelimit erreicht – mit Token (oder gh auth login) gibt es mehr.'))
  if (res.status === 404) throw new Error(t ? tr('Repository auf GitHub nicht gefunden.') : tr('Repository nicht gefunden – für private Repositories wird ein Token benötigt.'))
  if (res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: string; errors?: { message?: string }[] } | null
    const msg = body?.errors?.map((e) => e.message).filter(Boolean).join('; ') || body?.message || ''
    if (/pull request already exists/i.test(msg)) throw new Error(tr('Für diesen Branch gibt es schon einen Pull Request.'))
    if (/no commits between/i.test(msg)) throw new Error(tr('Zwischen den Branches gibt es keine Unterschiede.'))
    if (/head.*invalid|not found/i.test(msg)) throw new Error(tr('Der Branch ist auf GitHub nicht bekannt – erst pushen.'))
    throw new Error(`GitHub: ${msg || 'Ungültige Anfrage'}`)
  }
  if (!res.ok) throw new Error(tr('GitHub: HTTP {status}', { status: res.status }))
  return { data: (await res.json()) as T, auth: !!t }
}

interface ApiPull {
  number: number
  title: string
  html_url: string
  draft: boolean
  head: { ref: string; repo: { full_name: string } | null }
  base: { ref: string }
  user: { login: string } | null
}

const toPull = (p: ApiPull): PullRequest => ({
  number: p.number,
  title: p.title,
  url: p.html_url,
  branch: p.head.ref,
  base: p.base.ref,
  author: p.user?.login ?? '',
  draft: p.draft,
})

export async function pulls(owner: string, repo: string): Promise<{ pulls: PullRequest[]; auth: boolean }> {
  const r = await api<ApiPull[]>(`/repos/${owner}/${repo}/pulls?state=open&per_page=50&sort=updated&direction=desc`)
  return { pulls: r.data.map(toPull), auth: r.auth }
}

interface ApiCheckRuns {
  check_runs: { status: string; conclusion: string | null }[]
}
interface ApiStatus {
  state: string
  statuses: { state: string }[]
}

/** Check runs and commit statuses of one commit, combined. */
export async function checks(owner: string, repo: string, sha: string): Promise<ChecksInfo> {
  const [runs, status] = await Promise.all([
    api<ApiCheckRuns>(`/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`),
    api<ApiStatus>(`/repos/${owner}/${repo}/commits/${sha}/status`),
  ])
  let failed = 0
  let pending = 0
  let total = 0
  for (const r of runs.data.check_runs) {
    total++
    if (r.status !== 'completed') pending++
    else if (!['success', 'neutral', 'skipped'].includes(r.conclusion ?? '')) failed++
  }
  for (const s of status.data.statuses) {
    total++
    if (s.state === 'pending') pending++
    else if (s.state !== 'success') failed++
  }
  return {
    state: total === 0 ? 'none' : failed ? 'failure' : pending ? 'pending' : 'success',
    total,
    failed,
    pending,
    url: `https://github.com/${owner}/${repo}/commit/${sha}/checks`,
  }
}

/** Opens a pull request from `head` into `base`. */
export async function createPull(owner: string, repo: string, pr: { title: string; body: string; head: string; base: string; draft: boolean }): Promise<PullRequest> {
  const r = await api<ApiPull>(`/repos/${owner}/${repo}/pulls`, { method: 'POST', body: pr })
  return toPull(r.data)
}

/** Pull requests that contain a commit (title and description), for explanations. */
export async function commitPulls(owner: string, repo: string, sha: string): Promise<{ number: number; title: string; body: string }[]> {
  const r = await api<{ number: number; title: string; body: string | null }[]>(`/repos/${owner}/${repo}/commits/${sha}/pulls`)
  return r.data.slice(0, 3).map((p) => ({ number: p.number, title: p.title, body: (p.body ?? '').slice(0, 8000) }))
}
