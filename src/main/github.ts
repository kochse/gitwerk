import { app } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { readSecret, writeSecret } from './secret'
import type { ChecksInfo, FailedCheck, PullComment, PullDetails, PullFile, PullRequest, PullReviewEntry } from '../shared/types'
import { tr } from '../shared/i18n'
import { localStatusOf } from '../shared/localChecks.ts'

/** owner/repo of a GitHub remote URL (https, ssh or scp-like), else null. */
export function parseGitHubRemote(url: string): { owner: string; repo: string } | null {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
    url.trim()
  )
  return m ? { owner: m[1], repo: m[2] } : null
}

// ---- token: stored one first, else the gh CLI, else none (public repos only) ----

const tokenFile = () => join(app.getPath('userData'), 'github-token.bin')
let ghToken: string | null | undefined // cached result of `gh auth token`

export const setToken = (token: string) =>
  writeSecret(tokenFile(), token, tr('Auf diesem System kann der Token nicht verschlüsselt gespeichert werden.'))

function fromGhCli(): Promise<string | null> {
  // GUI apps on macOS do not get the shell's PATH, so look in the usual places too.
  const PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', process.env.PATH ?? ''].join(':')
  return new Promise((done) =>
    execFile('gh', ['auth', 'token'], { env: { ...process.env, PATH }, timeout: 5000 }, (err, out) => done(err ? null : out.trim() || null))
  )
}

/** Where requests get their token from. */
export async function tokenSource(): Promise<'stored' | 'gh' | 'none'> {
  if (await readSecret(tokenFile())) return 'stored'
  if (ghToken === undefined) ghToken = await fromGhCli()
  return ghToken ? 'gh' : 'none'
}

async function token(): Promise<string | null> {
  const t = await readSecret(tokenFile())
  if (t) return t
  if (ghToken === undefined) ghToken = await fromGhCli()
  return ghToken
}

// ---- API -------------------------------------------------------------------

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ data: T; auth: boolean }> {
  const t = await token()
  if (init.method && !t)
    throw new Error(tr('Zum Erstellen eines Pull Requests wird ein GitHub-Token benötigt (Einstellungen → GitHub oder „gh auth login“).'))
  const res = await fetch(`https://api.github.com${path}`, {
    method: init.method ?? 'GET',
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Gitwerk',
      ...(t ? { Authorization: `Bearer ${t}` } : {})
    },
    signal: AbortSignal.timeout(15000)
  })
  if (res.status === 401) throw new Error(tr('GitHub hat den Token abgelehnt.'))
  if (res.status === 403 || res.status === 429)
    throw new Error(
      t ? tr('GitHub-Anfragelimit erreicht.') : tr('GitHub-Anfragelimit erreicht – mit Token (oder gh auth login) gibt es mehr.')
    )
  if (res.status === 404)
    throw new Error(
      t ? tr('Repository auf GitHub nicht gefunden.') : tr('Repository nicht gefunden – für private Repositories wird ein Token benötigt.')
    )
  if (res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: string; errors?: { message?: string }[] } | null
    const msg =
      body?.errors
        ?.map((e) => e.message)
        .filter(Boolean)
        .join('; ') ||
      body?.message ||
      ''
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
  draft: p.draft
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
  statuses: { state: string; context: string; description: string | null }[]
}

/** Check runs and commit statuses of one commit, combined. */
export async function checks(owner: string, repo: string, sha: string): Promise<ChecksInfo> {
  const [runs, status] = await Promise.all([
    api<ApiCheckRuns>(`/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`),
    api<ApiStatus>(`/repos/${owner}/${repo}/commits/${sha}/status`)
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
    local: localStatusOf(status.data.statuses)
  }
}

/** Whether requests can write (a stored token or one from the gh CLI). */
export const canWrite = async () => !!(await token())

/** Sets a commit status (Commit Status API), e.g. `gitwerk/local` for the local checks. */
export async function setCommitStatus(
  owner: string,
  repo: string,
  sha: string,
  status: { state: 'pending' | 'success' | 'failure' | 'error'; description: string; context: string }
): Promise<void> {
  if (!(await token()))
    throw new Error(tr('Zum Melden des Ergebnisses wird ein GitHub-Token benötigt (Einstellungen → GitHub oder „gh auth login“).'))
  await api(`/repos/${owner}/${repo}/statuses/${sha}`, { method: 'POST', body: status })
}

/** Opens a pull request from `head` into `base`. */
export async function createPull(
  owner: string,
  repo: string,
  pr: { title: string; body: string; head: string; base: string; draft: boolean }
): Promise<PullRequest> {
  const r = await api<ApiPull>(`/repos/${owner}/${repo}/pulls`, { method: 'POST', body: pr })
  return toPull(r.data)
}

/** Pull requests that contain a commit (title and description), for explanations. */
export async function commitPulls(owner: string, repo: string, sha: string): Promise<{ number: number; title: string; body: string }[]> {
  const r = await api<{ number: number; title: string; body: string | null }[]>(`/repos/${owner}/${repo}/commits/${sha}/pulls`)
  return r.data.slice(0, 3).map((p) => ({ number: p.number, title: p.title, body: (p.body ?? '').slice(0, 8000) }))
}

interface ApiPullFull extends ApiPull {
  body: string | null
  head: { ref: string; sha: string; repo: { full_name: string } | null }
  mergeable: boolean | null
}

/** Full pull request details for the in-app review cockpit. */
export async function pullDetails(owner: string, repo: string, number: number): Promise<PullDetails> {
  const [prRes, filesRes, reviewCommentsRes, issueCommentsRes, reviewsRes] = await Promise.all([
    api<ApiPullFull>(`/repos/${owner}/${repo}/pulls/${number}`),
    api<{ filename: string; status: string; additions: number; deletions: number; patch?: string }[]>(
      `/repos/${owner}/${repo}/pulls/${number}/files?per_page=100`
    ),
    api<
      {
        id: number
        user: { login: string } | null
        body: string
        path: string
        line: number | null
        original_line: number | null
        created_at: string
        html_url: string
      }[]
    >(`/repos/${owner}/${repo}/pulls/${number}/comments?per_page=100`),
    api<{ id: number; user: { login: string } | null; body: string; created_at: string; html_url: string }[]>(
      `/repos/${owner}/${repo}/issues/${number}/comments?per_page=100`
    ),
    api<{ user: { login: string } | null; state: string; body: string; submitted_at: string }[]>(
      `/repos/${owner}/${repo}/pulls/${number}/reviews?per_page=50`
    )
  ])

  const files: PullFile[] = filesRes.data.map((f) => ({
    filename: f.filename,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    patch: f.patch ?? ''
  }))

  const comments: PullComment[] = [
    ...reviewCommentsRes.data.map((c) => ({
      id: c.id,
      author: c.user?.login ?? '',
      body: c.body ?? '',
      path: c.path,
      line: c.line ?? c.original_line ?? null,
      createdAt: c.created_at,
      url: c.html_url
    })),
    ...issueCommentsRes.data.map((c) => ({
      id: c.id,
      author: c.user?.login ?? '',
      body: c.body ?? '',
      path: null,
      line: null,
      createdAt: c.created_at,
      url: c.html_url
    }))
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  const reviews: PullReviewEntry[] = reviewsRes.data
    .filter((r) => r.state !== 'PENDING')
    .map((r) => ({
      author: r.user?.login ?? '',
      state: r.state,
      body: r.body ?? '',
      submittedAt: r.submitted_at ?? ''
    }))

  return {
    pull: toPull(prRes.data),
    body: prRes.data.body ?? '',
    headSha: prRes.data.head.sha,
    mergeable: prRes.data.mergeable ?? null,
    files,
    comments,
    reviews
  }
}

/** Posts either an inline review comment (when path + line + commitId are given) or a general PR comment. */
export async function addPullComment(
  owner: string,
  repo: string,
  number: number,
  body: string,
  opts?: { path?: string; line?: number; commitId?: string }
): Promise<PullComment> {
  if (!body.trim()) throw new Error(tr('Kommentar darf nicht leer sein.'))
  if (opts?.path && opts?.line && opts?.commitId) {
    const r = await api<{
      id: number
      user: { login: string } | null
      body: string
      path: string
      line: number | null
      created_at: string
      html_url: string
    }>(`/repos/${owner}/${repo}/pulls/${number}/comments`, {
      method: 'POST',
      body: { body, commit_id: opts.commitId, path: opts.path, line: opts.line, side: 'RIGHT' }
    })
    return {
      id: r.data.id,
      author: r.data.user?.login ?? '',
      body: r.data.body,
      path: r.data.path,
      line: r.data.line ?? opts.line,
      createdAt: r.data.created_at,
      url: r.data.html_url
    }
  }
  const r = await api<{ id: number; user: { login: string } | null; body: string; created_at: string; html_url: string }>(
    `/repos/${owner}/${repo}/issues/${number}/comments`,
    { method: 'POST', body: { body } }
  )
  return {
    id: r.data.id,
    author: r.data.user?.login ?? '',
    body: r.data.body,
    path: null,
    line: null,
    createdAt: r.data.created_at,
    url: r.data.html_url
  }
}

/** Submits a formal PR review (APPROVE, REQUEST_CHANGES, or COMMENT). */
export async function submitPullReview(
  owner: string,
  repo: string,
  number: number,
  event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
  body: string
): Promise<void> {
  await api(`/repos/${owner}/${repo}/pulls/${number}/reviews`, {
    method: 'POST',
    body: { event, body }
  })
}

/** Updates a pull request's base branch (useful for stacked PRs). */
export async function updatePullBase(owner: string, repo: string, number: number, base: string): Promise<void> {
  await api(`/repos/${owner}/${repo}/pulls/${number}`, {
    method: 'PATCH',
    body: { base }
  })
}

interface ApiCheckRunDetailed {
  id: number
  name: string
  status: string
  conclusion: string | null
  html_url: string | null
  output?: { title?: string | null; summary?: string | null; text?: string | null }
  app?: { slug?: string }
}

/** Fetches failed check runs and their log excerpts (GitHub Actions job logs when available). */
export async function failedChecks(owner: string, repo: string, sha: string): Promise<FailedCheck[]> {
  const runs = await api<{ check_runs: ApiCheckRunDetailed[] }>(`/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`)
  const failed = runs.data.check_runs.filter(
    (r) => r.status === 'completed' && !['success', 'neutral', 'skipped'].includes(r.conclusion ?? '')
  )
  const t = await token()
  const out: FailedCheck[] = []
  for (const r of failed.slice(0, 6)) {
    let log = [r.output?.title, r.output?.summary, r.output?.text].filter(Boolean).join('\n\n')
    if (t && r.app?.slug === 'github-actions') {
      try {
        const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/actions/jobs/${r.id}/logs`, {
          headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'Gitwerk',
            Authorization: `Bearer ${t}`
          },
          signal: AbortSignal.timeout(15000)
        })
        if (res.ok) {
          const full = await res.text()
          // Keep the last 12 000 chars where the actual error usually is
          const tail = full.length > 12_000 ? '…\n' + full.slice(-12_000) : full
          if (tail.trim()) log = tail
        }
      } catch {
        // fall back to check run output
      }
    }
    out.push({
      name: r.name,
      conclusion: r.conclusion ?? 'failure',
      url: r.html_url ?? `https://github.com/${owner}/${repo}/commit/${sha}/checks`,
      summary: r.output?.title || r.output?.summary || r.conclusion || 'failure',
      log: log || tr('Kein Log verfügbar – auf GitHub öffnen für Details.')
    })
  }
  return out
}
