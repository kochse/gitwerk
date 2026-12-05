<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import type { FailedCheck, PullComment, PullDetails, PullFile, ShipState } from '../../../shared/types'
  import { shipForPull, shipSummary } from '../../../shared/ship'
  import { shipLabel, shipOutcome } from '../ship'
  import { parseDiff, type DiffLine } from '../diff'
  import { highlightLine } from '../syntax'

  interface Props {
    prNumber: number
    loadDetails: (n: number) => Promise<PullDetails>
    loadFailedChecks: (sha: string) => Promise<FailedCheck[]>
    onAddComment: (n: number, body: string, opts?: { path?: string; line?: number; commitId?: string }) => Promise<PullComment | null>
    onSubmitReview: (n: number, event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT', body: string) => Promise<boolean>
    onDiagnoseCi?: (logs: string) => Promise<string | null>
    onCheckoutBranch?: (branch: string) => void
    /** running or last Claude Code run of the repository; shown when it is for this PR's branch */
    ship?: ShipState | null
    onOpenShip?: () => void
    onOpenUrl: (url: string) => void
    onClose: () => void
  }
  let {
    prNumber,
    loadDetails,
    loadFailedChecks,
    onAddComment,
    onSubmitReview,
    onDiagnoseCi,
    onCheckoutBranch,
    ship = null,
    onOpenShip,
    onOpenUrl,
    onClose
  }: Props = $props()

  let details = $state<PullDetails | null>(null)
  let loading = $state(true)
  let error = $state<string | null>(null)
  let viewTab = $state<'files' | 'conversation' | 'checks'>('files')
  let activeFile = $state<string | null>(null)
  const reviewed = new SvelteSet<string>()

  // Inline comment composer
  let replyLine = $state<{ path: string; line: number } | null>(null)
  let replyText = $state('')
  let sendingComment = $state(false)

  // General comment / review bar
  let reviewBody = $state('')
  let submittingReview = $state(false)

  // CI logs & AI diagnosis
  let failed = $state<FailedCheck[] | null>(null)
  let loadingChecks = $state(false)
  let ciDiag = $state<Record<number, { loading: boolean; text: string | null }>>({})

  $effect(() => {
    prNumber
    details = null
    failed = null
    ciDiag = {}
    loading = true
    error = null
    reviewed.clear()
    loadDetails(prNumber)
      .then((d) => {
        details = d
        activeFile = d.files[0]?.filename ?? null
      })
      .catch((e) => (error = (e as Error).message))
      .finally(() => (loading = false))
  })

  async function openChecksTab() {
    viewTab = 'checks'
    if (failed !== null || !details) return
    loadingChecks = true
    try {
      failed = await loadFailedChecks(details.headSha)
    } catch {
      failed = []
    } finally {
      loadingChecks = false
    }
  }

  async function diagnose(idx: number, log: string) {
    if (!onDiagnoseCi) return
    ciDiag = { ...ciDiag, [idx]: { loading: true, text: null } }
    try {
      const text = await onDiagnoseCi(log)
      ciDiag = { ...ciDiag, [idx]: { loading: false, text } }
    } catch {
      ciDiag = { ...ciDiag, [idx]: { loading: false, text: null } }
    }
  }

  const prShip = $derived(details && ship && shipForPull(ship, details.pull.branch, details.pull.number) ? ship : null)
  const currentFile = $derived<PullFile | null>(details?.files.find((f) => f.filename === activeFile) ?? null)
  const diffLines = $derived<DiffLine[]>(currentFile?.patch ? parseDiff(currentFile.patch) : [])

  function commentsForLine(path: string, line: number | undefined): PullComment[] {
    if (!details || !line) return []
    return details.comments.filter((c) => c.path === path && c.line === line)
  }

  function toggleReviewed(path: string) {
    if (reviewed.has(path)) reviewed.delete(path)
    else reviewed.add(path)
  }

  async function sendInlineComment() {
    if (!details || !replyLine || !replyText.trim()) return
    sendingComment = true
    try {
      const c = await onAddComment(prNumber, replyText.trim(), {
        path: replyLine.path,
        line: replyLine.line,
        commitId: details.headSha
      })
      if (c) {
        details = { ...details, comments: [...details.comments, c] }
        replyText = ''
        replyLine = null
      }
    } finally {
      sendingComment = false
    }
  }

  async function submitReview(event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT') {
    submittingReview = true
    try {
      const ok = await onSubmitReview(prNumber, event, reviewBody.trim())
      if (ok) {
        reviewBody = ''
        details = await loadDetails(prNumber)
      }
    } finally {
      submittingReview = false
    }
  }
</script>

<div class="pr-cockpit">
  <div class="dh">
    {#if details}
      <span class="dh-title">#{details.pull.number} {details.pull.title}</span>
      <span class="dh-sub mono">{details.pull.branch} → {details.pull.base}</span>
    {:else}
      <span class="dh-title">PR #{prNumber}</span>
    {/if}
    {#if loading}<span class="spin"></span>{/if}
    <span class="spacer"></span>
    {#if details}
      <button class="btn small" class:on={viewTab === 'files'} onclick={() => (viewTab = 'files')}>
        {tr('Dateien ({n})', { n: details.files.length })}
        {#if reviewed.size > 0}
          · ✓ {reviewed.size}/{details.files.length}{/if}
      </button>
      <button class="btn small" class:on={viewTab === 'conversation'} onclick={() => (viewTab = 'conversation')}>
        {tr('Kommentare ({n})', { n: details.comments.length })}
      </button>
      <button class="btn small" class:on={viewTab === 'checks'} onclick={openChecksTab}>
        {tr('CI-Logs')}
      </button>
      {#if onCheckoutBranch}
        <button class="btn small" onclick={() => onCheckoutBranch(details!.pull.branch)}>{tr('Auschecken')}</button>
      {/if}
      <button class="btn small" onclick={() => onOpenUrl(details!.pull.url)}>{tr('Auf GitHub öffnen')}</button>
    {/if}
    <button class="btn small" onclick={onClose} title={tr('Zurück zum Verlauf (Esc)')}>{tr('✕ Schließen')}</button>
  </div>

  {#if prShip}
    <div class="pr-ship" class:run={prShip.running}>
      <span class="pr-ship-badge {prShip.running ? 'run' : prShip.outcome}"
        >{#if prShip.running}<span class="spin"></span>{/if}{tr('Claude Code {cmd}: {outcome}', {
          cmd: shipLabel(prShip.command),
          outcome: shipOutcome(prShip)
        })}</span
      >
      <span class="pr-ship-line dim" title={shipSummary(prShip)}>{shipSummary(prShip)}</span>
      {#if onOpenShip}<button class="btn small" onclick={onOpenShip}>{tr('Verlauf öffnen')}</button>{/if}
    </div>
  {/if}

  {#if error}
    <div class="empty">{error}</div>
  {:else if details}
    {#if viewTab === 'files'}
      <div class="pr-split">
        <aside class="pr-files">
          {#each details.files as f (f.filename)}
            <div class="pr-file-row" class:sel={f.filename === activeFile}>
              <input
                type="checkbox"
                checked={reviewed.has(f.filename)}
                onchange={() => toggleReviewed(f.filename)}
                title={tr('Als geprüft markieren')}
              />
              <button class="pr-file-btn" onclick={() => (activeFile = f.filename)}>
                <span class="pr-fname">{f.filename}</span>
                <span class="pr-stat mono">
                  {#if f.additions}<span class="st-add">+{f.additions}</span>{/if}
                  {#if f.deletions}<span class="st-del">-{f.deletions}</span>{/if}
                </span>
              </button>
            </div>
          {/each}
        </aside>

        <div class="pr-diff mono">
          {#if currentFile}
            <div class="pr-diff-head">
              <b>{currentFile.filename}</b>
              <span class="spacer"></span>
              <label class="pr-rev-chk">
                <input type="checkbox" checked={reviewed.has(currentFile.filename)} onchange={() => toggleReviewed(currentFile.filename)} />
                {tr('Geprüft')}
              </label>
            </div>
            {#if diffLines.length === 0}
              <div class="empty">{tr('Kein Text-Diff verfügbar (Binärdatei oder sehr groß).')}</div>
            {:else}
              {#each diffLines as l (l.idx)}
                {@const lineComments = l.kind !== 'del' ? commentsForLine(currentFile.filename, l.b) : []}
                <div class="dl {l.kind === 'ctx' ? '' : l.kind}">
                  <span class="ln">{l.a ?? ''}</span>
                  <span class="ln">{l.b ?? ''}</span>
                  {#if l.kind !== 'h' && l.kind !== 'meta' && l.b}
                    <button
                      class="pr-add-c"
                      title={tr('Inline-Kommentar an Zeile {line} schreiben', { line: l.b })}
                      onclick={() => ((replyLine = { path: currentFile.filename, line: l.b! }), (replyText = ''))}>+</button
                    >
                  {:else}
                    <span class="pr-add-c-sp"></span>
                  {/if}
                  <span class="tx">
                    {#if l.kind === 'add' || l.kind === 'del' || l.kind === 'ctx'}
                      {l.text[0] ??
                        ''}{#each highlightLine(l.text.slice(1), currentFile.filename) as tk, j (j)}{#if tk.kind === 'plain'}{tk.text}{:else}<span
                            class="tok-{tk.kind}">{tk.text}</span
                          >{/if}{/each}
                    {:else}
                      {l.text}
                    {/if}
                  </span>
                </div>
                {#each lineComments as c (c.id)}
                  <div class="pr-inline-comment">
                    <b>@{c.author}</b>
                    <div class="pr-c-body">{c.body}</div>
                  </div>
                {/each}
                {#if replyLine && replyLine.path === currentFile.filename && replyLine.line === l.b}
                  <div class="pr-reply-box">
                    <textarea class="input" rows="2" bind:value={replyText} placeholder={tr('Inline-Kommentar schreiben…')}></textarea>
                    <div class="pr-reply-acts">
                      <button class="btn small" onclick={() => (replyLine = null)}>{tr('Abbrechen')}</button>
                      <button class="btn small primary" disabled={sendingComment || !replyText.trim()} onclick={sendInlineComment}>
                        {tr('Kommentieren')}
                      </button>
                    </div>
                  </div>
                {/if}
              {/each}
            {/if}
          {/if}
        </div>
      </div>

      <div class="pr-review-bar">
        <input class="input" bind:value={reviewBody} placeholder={tr('Zusammenfassung für dein Review (optional)…')} />
        <button class="btn small" disabled={submittingReview || !reviewBody.trim()} onclick={() => submitReview('COMMENT')}
          >{tr('Kommentieren')}</button
        >
        <button class="btn small danger" disabled={submittingReview} onclick={() => submitReview('REQUEST_CHANGES')}
          >{tr('Änderungen anfordern')}</button
        >
        <button class="btn small primary" disabled={submittingReview} onclick={() => submitReview('APPROVE')}>{tr('✓ Genehmigen')}</button>
      </div>
    {:else if viewTab === 'conversation'}
      <div class="pr-conv">
        {#if details.body}
          <div class="pr-card">
            <div class="dim">@{details.pull.author}</div>
            <pre class="pr-body-txt">{details.body}</pre>
          </div>
        {/if}
        {#each details.reviews as rev, i (i)}
          <div class="pr-card">
            <div class="pr-rev-head">
              <b>@{rev.author}</b>
              <span class="chip-mini">{rev.state}</span>
            </div>
            {#if rev.body}<div class="pr-c-body">{rev.body}</div>{/if}
          </div>
        {/each}
        {#each details.comments as c (c.id)}
          <div class="pr-card">
            <div class="pr-rev-head">
              <b>@{c.author}</b>
              {#if c.path}<span class="dim mono">{c.path}{c.line ? `:${c.line}` : ''}</span>{/if}
            </div>
            <div class="pr-c-body">{c.body}</div>
          </div>
        {/each}
      </div>
    {:else}
      <div class="pr-conv">
        {#if loadingChecks}
          <div class="empty"><span class="spin"></span></div>
        {:else if !failed || failed.length === 0}
          <div class="empty">{tr('Keine fehlgeschlagenen CI-Checks für diesen PR gefunden.')}</div>
        {:else}
          {#each failed as chk, idx (idx)}
            <div class="pr-card">
              <div class="pr-rev-head">
                <b>✕ {chk.name}</b>
                <span class="badge-warn">{chk.conclusion}</span>
                <span class="spacer"></span>
                {#if onDiagnoseCi}
                  <button class="btn small ai" disabled={ciDiag[idx]?.loading} onclick={() => diagnose(idx, chk.log)}>
                    {#if ciDiag[idx]?.loading}<span class="spin"></span>{:else}{tr('✨ KI-Diagnose')}{/if}
                  </button>
                {/if}
                <button class="btn small" onclick={() => onOpenUrl(chk.url)}>{tr('Auf GitHub öffnen')}</button>
              </div>
              {#if ciDiag[idx]?.text}
                <div class="cf-ai-block"><pre class="pr-body-txt">{ciDiag[idx].text}</pre></div>
              {/if}
              <pre class="ci-log mono">{chk.log}</pre>
            </div>
          {/each}
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .pr-ship {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 12px;
    border-bottom: 1px solid var(--line);
    font-size: 12px;
    min-width: 0;
  }
  .pr-ship-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: none;
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px solid var(--line);
  }
  .pr-ship-badge.run {
    color: var(--acc);
    border-color: var(--acc);
  }
  .pr-ship-badge.success {
    color: var(--ok-fg);
    border-color: var(--ok-line);
  }
  .pr-ship-badge.error,
  .pr-ship-badge.stopped {
    color: var(--err-fg);
    border-color: var(--err-line);
  }
  .pr-ship-line {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
