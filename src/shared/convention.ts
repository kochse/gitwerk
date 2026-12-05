// Commit message conventions per repository: checking a summary line and describing the
// rule for the AI. Used by the commit box (renderer) and by the main process.
import { tr as translate } from './i18n.ts'
import type { CommitConvention } from './types'

export const DEFAULT_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert']

export const NO_CONVENTION: CommitConvention = { kind: 'none', types: DEFAULT_TYPES, pattern: '', help: '' }

/** Splits "feat, fix  docs" into ['feat', 'fix', 'docs']. */
export function parseTypes(text: string): string[] {
  const list = text
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => /^[\w-]+$/.test(t))
  return list.length ? [...new Set(list)] : DEFAULT_TYPES
}

/** type(scope)!: subject */
const CONVENTIONAL = /^([\w-]+)(\(([^()]*)\))?(!)?: (.*)$/

/**
 * Checks the summary line against the convention. Returns the problems as readable
 * sentences (empty: fine). `t` lets the renderer pass its reactive tr().
 */
export function checkSummary(conv: CommitConvention | null | undefined, summary: string, t = translate): string[] {
  const s = summary.trim()
  if (!conv || conv.kind === 'none' || !s) return []
  if (conv.kind === 'conventional') {
    const m = CONVENTIONAL.exec(s)
    if (!m) return [t('Erwartet: „typ(bereich): beschreibung“, z. B. „feat(login): Passwort zurücksetzen“')]
    const problems: string[] = []
    const types = conv.types.length ? conv.types : DEFAULT_TYPES
    if (!types.includes(m[1])) problems.push(t('Unbekannter Typ „{type}“ – erlaubt: {types}', { type: m[1], types: types.join(', ') }))
    if (m[2] !== undefined && !m[3].trim()) problems.push(t('Der Bereich in Klammern ist leer'))
    if (!m[5].trim()) problems.push(t('Nach dem Doppelpunkt fehlt die Beschreibung'))
    return problems
  }
  if (!conv.pattern) return []
  let re: RegExp
  try {
    re = new RegExp(conv.pattern)
  } catch {
    return [t('Der reguläre Ausdruck der Vorlage ist ungültig')]
  }
  if (re.test(s)) return []
  return [conv.help.trim() || t('Passt nicht zum Muster {pattern}', { pattern: conv.pattern })]
}

/** Instructions for the AI commit message, in English like the other prompts; '' if no rule. */
export function conventionPrompt(conv: CommitConvention | null | undefined, template: string): string {
  const parts: string[] = []
  if (conv?.kind === 'conventional') {
    const types = conv.types.length ? conv.types : DEFAULT_TYPES
    parts.push(
      `This repository requires Conventional Commits. The summary line MUST have the form "type(scope)!: subject" where type is one of: ${types.join(', ')}. ` +
        'The scope in parentheses is optional, "!" marks a breaking change and is optional. This rule overrides the style of the recent commits.'
    )
  } else if (conv?.kind === 'regex' && conv.pattern) {
    parts.push(
      `This repository requires the summary line to match the regular expression /${conv.pattern}/. This rule overrides the style of the recent commits.` +
        (conv.help.trim() ? `\nThe team describes the rule as: ${conv.help.trim()}` : '')
    )
  }
  if (template.trim())
    parts.push(`The repository has a commit message template; follow its structure:\n<template>\n${template.trim()}\n</template>`)
  return parts.join('\n\n')
}

/** The text of a commit.template file without git's comment lines. */
export function cleanTemplate(text: string): string {
  return text
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .join('\n')
    .replace(/\s+$/, '')
}
