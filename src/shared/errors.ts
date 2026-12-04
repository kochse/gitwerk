/**
 * Turns git's (English) error output into a German message. A code tells the
 * window which way out it can offer (stash, pull, settings …).
 */
export type ErrorCode =
  | 'local-changes'
  | 'untracked-overwritten'
  | 'push-rejected'
  | 'no-ff'
  | 'identity'
  | 'auth'
  | 'network'
  | 'locked'
  | 'not-merged'
  | 'unresolved'
  | 'nothing-to-commit'
  | 'detached'
  | 'no-remote-ref'
  | 'stash-conflict'
  | 'empty-pick'
  | 'not-a-repo'
  | 'signing'
  | 'stale-lease'
  | 'lfs-missing'

export interface ExplainedError {
  message: string
  code?: ErrorCode
  /** git's own output, when the message replaces it */
  detail?: string
}

interface Rule {
  test: RegExp
  code: ErrorCode
  message: (m: RegExpExecArray) => string
}

const RULES: Rule[] = [
  {
    test: /\(stale info\)/i,
    code: 'stale-lease',
    message: () =>
      'Force-Push abgelehnt: Auf dem Remote hat sich der Branch seit deinem letzten Fetch verändert. Hol die Änderungen mit „Fetch“, prüfe sie und versuche es dann erneut – so gehen keine fremden Commits verloren.',
  },
  {
    test: /gpg failed to sign the data|cannot run gpg|error: Load key .*(invalid format|No such file)|ssh-keygen.*(failed|error)|failed to write commit object|signing failed/i,
    code: 'signing',
    message: () =>
      'Der Commit konnte nicht signiert werden. Prüfe in den Einstellungen unter „Signieren“ den Schlüssel, und ob GnuPG bzw. der SSH-Schlüssel eingerichtet ist.',
  },
  {
    test: /'lfs' is not a git command|git-lfs.*(not found|command not found)|This repository is configured for Git LFS but 'git-lfs' was not found/i,
    code: 'lfs-missing',
    message: () => 'Dieses Repository nutzt Git LFS, aber „git-lfs“ ist nicht installiert. Installiere es (z. B. mit „brew install git-lfs“) und führe einmal „git lfs install“ aus.',
  },
  {
    test: /Your local changes to the following files would be overwritten by (checkout|merge|pull|cherry-pick|revert|rebase)/i,
    code: 'local-changes',
    message: (m) =>
      `${verb(m[1])} nicht möglich: Deine lokalen Änderungen würden überschrieben.\n${files(m.input)}Stashe oder committe sie zuerst.`,
  },
  {
    test: /untracked working tree files would be (overwritten|removed) by (checkout|merge|pull|cherry-pick|revert|rebase)/i,
    code: 'untracked-overwritten',
    message: (m) =>
      `${verb(m[2])} nicht möglich: Neue, noch nicht versionierte Dateien würden ${m[1] === 'removed' ? 'gelöscht' : 'überschrieben'}.\n${files(m.input)}Stashe sie zuerst oder verschiebe sie.`,
  },
  {
    test: /Updates were rejected because (the tip of your current branch is behind|the remote contains work that you do not)|\[rejected\].*\((fetch first|non-fast-forward)\)/i,
    code: 'push-rejected',
    message: () => 'Push abgelehnt: Auf dem Remote gibt es neue Commits, die du noch nicht hast. Hol sie zuerst mit „Pull“, dann erneut pushen.',
  },
  {
    test: /Not possible to fast-forward|Diverging branches can't be fast-forwarded|fatal: Need to specify how to reconcile divergent branches/i,
    code: 'no-ff',
    message: () =>
      'Pull nicht möglich: Dein Branch und der Remote haben sich auseinanderentwickelt. Rebase deinen Branch auf den Remote-Branch oder merge ihn.',
  },
  {
    test: /Please tell me who you are|empty ident name|unable to auto-detect email address|Author identity unknown/i,
    code: 'identity',
    message: () => 'Git kennt deinen Namen und deine E-Mail-Adresse noch nicht. Trage beides in den Einstellungen ein, dann klappt der Commit.',
  },
  {
    test: /Authentication failed|could not read Username|Permission denied \(publickey|Repository not found|403 Forbidden|The requested URL returned error: 40[13]/i,
    code: 'auth',
    message: () =>
      'Anmeldung beim Remote fehlgeschlagen oder kein Zugriff. Prüfe deinen SSH-Schlüssel bzw. deine Zugangsdaten (z. B. mit „gh auth login“) und ob du Zugriff auf das Repository hast.',
  },
  {
    test: /Could not resolve host|Connection timed out|Connection refused|Network is unreachable|Operation timed out|unable to access .*: (Failed to connect|Recv failure)/i,
    code: 'network',
    message: () => 'Keine Verbindung zum Remote. Prüfe deine Internetverbindung und versuche es erneut.',
  },
  {
    test: /Unable to create '.*index\.lock': File exists|Another git process seems to be running/i,
    code: 'locked',
    message: () =>
      'Ein anderer Git-Prozess arbeitet gerade in diesem Repository (Sperrdatei .git/index.lock). Warte kurz und versuche es erneut. Bleibt der Fehler, ist die Sperrdatei von einem abgestürzten Prozess übrig.',
  },
  {
    test: /The branch '(.+)' is not fully merged/i,
    code: 'not-merged',
    message: (m) => `Der Branch „${m[1]}“ enthält Commits, die noch in keinem anderen Branch sind. Beim Löschen gingen sie verloren.`,
  },
  {
    test: /you need to resolve your current index first|Committing is not possible because you have unmerged files|is in the middle of a (merge|rebase)|You have not concluded your merge/i,
    code: 'unresolved',
    message: () => 'Es gibt noch ungelöste Konflikte. Löse sie zuerst (oder brich den Merge/Rebase ab).',
  },
  {
    test: /nothing to commit|no changes added to commit|nothing added to commit/i,
    code: 'nothing-to-commit',
    message: () => 'Es gibt nichts zu committen. Stage zuerst Änderungen.',
  },
  {
    test: /You are not currently on a branch/i,
    code: 'detached',
    message: () => 'Du bist auf keinem Branch (detached HEAD). Erstelle zuerst einen Branch, um zu pushen oder zu pullen.',
  },
  {
    test: /couldn't find remote ref (\S+)|no such ref was fetched/i,
    code: 'no-remote-ref',
    message: (m) => `Den Branch${m[1] ? ` „${m[1]}“` : ''} gibt es auf dem Remote nicht (mehr). Vielleicht wurde er dort gelöscht.`,
  },
  {
    test: /could not restore untracked files from stash|Merge conflict in .*\n?.*stash|The stash entry is kept in case you need it again/i,
    code: 'stash-conflict',
    message: () => 'Der Stash ließ sich nicht sauber anwenden. Der Stash bleibt erhalten; löse die Konflikte oder setze die Änderungen zurück.',
  },
  {
    test: /The previous cherry-pick is now empty|nothing to commit.*cherry-pick/i,
    code: 'empty-pick',
    message: () => 'Der Commit ist auf diesem Branch schon enthalten; es gibt nichts zu übernehmen.',
  },
  {
    test: /not a git repository/i,
    code: 'not-a-repo',
    message: () => 'Dieser Ordner ist kein Git-Repository.',
  },
]

const VERBS: Record<string, string> = {
  checkout: 'Wechseln',
  merge: 'Mergen',
  pull: 'Pull',
  'cherry-pick': 'Cherry-Pick',
  revert: 'Revert',
  rebase: 'Rebase',
}
const verb = (v: string) => VERBS[v.toLowerCase()] ?? v

/** The indented file list git prints below "would be overwritten", as "Betroffen: a, b\n". */
function files(out: string): string {
  const list: string[] = []
  let inList = false
  for (const line of out.split('\n')) {
    if (/would be (overwritten|removed)/i.test(line)) inList = true
    else if (inList && /^\s+\S/.test(line)) list.push(line.trim())
    else if (inList && list.length) break
  }
  if (!list.length) return ''
  const shown = list.slice(0, 5).join(', ') + (list.length > 5 ? ` und ${list.length - 5} weitere` : '')
  return `Betroffen: ${shown}\n`
}

/** Removes git's "fatal:"/"error:" prefixes. */
export function cleanGitText(msg: string): string {
  return msg.replace(/^(fatal|error): /gm, '').trim()
}

export function explainError(raw: string): ExplainedError {
  const text = cleanGitText(raw)
  for (const r of RULES) {
    const m = r.test.exec(raw)
    if (m) return { message: r.message(m), code: r.code, detail: text }
  }
  return { message: text || 'Unbekannter Fehler' }
}
