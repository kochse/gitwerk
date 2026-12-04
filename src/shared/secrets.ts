import type { ReviewFinding } from './types'

/** Secrets that are easy to spot without a model; checked on added lines only. */
const SECRET_PATTERNS: { re: RegExp; what: string }[] = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, what: 'Privater Schlüssel' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, what: 'AWS-Zugangsschlüssel' },
  { re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/, what: 'GitHub-Token' },
  { re: /\bsk-ant-[A-Za-z0-9_-]{20,}/, what: 'Anthropic-API-Schlüssel' },
  { re: /\bsk-(proj-)?[A-Za-z0-9]{32,}\b/, what: 'OpenAI-API-Schlüssel' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/, what: 'Slack-Token' },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/, what: 'Google-API-Schlüssel' },
  { re: /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["'][^"'\s]{8,}["']/i, what: 'Mögliches Passwort oder Schlüssel' },
]

/** Scans the added lines of a unified diff for secrets; line numbers refer to the new file. */
export function scanSecrets(diff: string): ReviewFinding[] {
  const out: ReviewFinding[] = []
  let path = ''
  let line = 0
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) {
      path = l.slice(4).replace(/^b\//, '')
      continue
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l)
    if (h) {
      line = Number(h[1])
      continue
    }
    if (l.startsWith('+')) {
      for (const p of SECRET_PATTERNS)
        if (p.re.test(l)) {
          out.push({ path, line, severity: 'error', message: `${p.what} im Code – nicht committen.`, local: true })
          break
        }
      line++
    } else if (l.startsWith(' ')) line++
  }
  return out
}

