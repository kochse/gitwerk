<script lang="ts">
  import { onMount } from 'svelte'
  import { tr } from '../i18n.svelte'
  import { api } from '../api'
  import { checkSummary, NO_CONVENTION } from '../../../shared/convention'
  import type { CommitRules } from '../../../shared/types'
  interface Props {
    branch: string | null
    /** reloads convention and template when the repository changes */
    repoPath?: string
    stagedCount: number
    busy: boolean
    getLastMessage: () => Promise<string>
    onCommit: (message: string, amend: boolean, sign: boolean) => Promise<boolean>
    /** Asks Claude for a message; null if nothing should be filled in */
    onGenerate: (amend: boolean) => Promise<{ summary: string; body: string } | null>
    onAiKey: () => void
    /** asks Claude to review the staged changes */
    onReview: () => void
    reviewing: boolean
  }
  let { branch, repoPath, stagedCount, busy, getLastMessage, onCommit, onGenerate, onAiKey, onReview, reviewing }: Props = $props()
  const isMac = navigator.platform.toLowerCase().includes('mac')

  // Height of the box, changed by dragging the grip at its top edge (null = default)
  const HEIGHT_KEY = 'gitwerk.commitBoxHeight'
  const MIN_HEIGHT = 150
  const stored = Number(localStorage.getItem(HEIGHT_KEY))
  let height = $state<number | null>(stored >= MIN_HEIGHT ? stored : null)
  let box: HTMLDivElement

  function startResize(e: MouseEvent) {
    e.preventDefault()
    const startY = e.clientY
    const startH = box.getBoundingClientRect().height
    // leave room for the file list above
    const max = Math.max(MIN_HEIGHT, (box.parentElement?.getBoundingClientRect().height ?? 600) - 140)
    const move = (ev: MouseEvent) => {
      height = Math.round(Math.min(max, Math.max(MIN_HEIGHT, startH + startY - ev.clientY)))
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('resizing-row')
      if (height) localStorage.setItem(HEIGHT_KEY, String(height))
    }
    document.body.classList.add('resizing-row')
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  function resetHeight() {
    height = null
    localStorage.removeItem(HEIGHT_KEY)
  }

  let generating = $state(false)
  async function generate() {
    generating = true
    try {
      const m = await onGenerate(amend)
      if (m) {
        summary = m.summary
        body = m.body
      }
    } finally {
      generating = false
    }
  }

  let summary = $state('')
  let body = $state('')
  let amend = $state(false)
  let sign = $state(false)

  // Amend: prefill with the last commit's message
  $effect(() => {
    if (!amend) return
    getLastMessage().then((m) => {
      const [first, ...rest] = m.split('\n')
      summary = first ?? ''
      body = rest.join('\n').trim()
    })
  })

  const can = $derived(!busy && summary.trim() !== '' && (stagedCount > 0 || amend))

  // ---- convention & commit.template of the repository (see RepoConfigModal) ----
  let rules = $state.raw<CommitRules>({ convention: NO_CONVENTION, template: '' })
  /** fills an empty box with commit.template, like `git commit` does in the editor */
  function applyTemplate() {
    if (!rules.template || amend || summary.trim() || body.trim()) return
    const [first, ...rest] = rules.template.split('\n')
    summary = first ?? ''
    body = rest.join('\n').replace(/^\n+/, '')
  }
  let lastTemplate = ''
  async function loadRules() {
    const r = await api.commitRules()
    if (!r.ok) return
    // drop an untouched old template before filling in a new one
    if (lastTemplate && `${summary}\n${body}`.trim() === lastTemplate.replace(/\n+/, '\n').trim()) summary = body = ''
    rules = r.data
    lastTemplate = r.data.template
    applyTemplate()
  }
  onMount(() => {
    const reload = () => void loadRules()
    window.addEventListener('gitwerk:commit-rules', reload)
    return () => window.removeEventListener('gitwerk:commit-rules', reload)
  })
  $effect(() => {
    void repoPath
    void branch
    loadRules()
  })
  const problems = $derived(checkSummary(rules.convention, summary, tr))
  /** the template itself is not a message yet */
  const untouched = $derived(!!rules.template && `${summary}\n${body}`.trim() === rules.template.replace(/\n+/, '\n').trim())

  async function submit() {
    if (!can) return
    if (untouched) {
      const ok = await api.confirm(
        tr('Commit-Vorlage unverändert committen?'),
        tr('Die Nachricht entspricht noch genau der Vorlage aus commit.template.'),
        tr('Trotzdem committen'),
        tr('Bearbeiten')
      )
      if (!ok) return
    } else if (problems.length) {
      const ok = await api.confirm(
        tr('Die Nachricht passt nicht zur Commit-Konvention'),
        problems.join('\n'),
        tr('Trotzdem committen'),
        tr('Korrigieren')
      )
      if (!ok) return
    }
    const msg = body.trim() ? `${summary.trim()}\n\n${body.trim()}` : summary.trim()
    if (await onCommit(msg, amend, sign)) {
      summary = ''
      body = ''
      amend = false
      applyTemplate()
    }
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  }
  const commitLabel = $derived(amend ? tr('Commit ändern') : tr('Commit auf {p0}', { p0: branch ?? 'HEAD' }))
  const staged = $derived(
    stagedCount === 0 ? tr('nichts gestaged') : stagedCount === 1 ? tr('1 Datei gestaged') : tr('{n} Dateien gestaged', { n: stagedCount })
  )
</script>

<div class="commitbox" class:sized={height !== null} style:height={height ? `${height}px` : undefined} bind:this={box}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="cb-grip"
    title={tr('Ziehen, um die Commit-Box zu vergrößern – Doppelklick setzt zurück')}
    onmousedown={startResize}
    ondblclick={resetHeight}
  ></div>
  <div class="cb-target">
    <span class="cb-branch" title={branch ? tr('Commit auf {p0}', { p0: branch }) : tr('detached HEAD')}>⎇ {branch ?? 'HEAD'}</span>
    <span class="dim">· {staged}</span>
    {#if summary.length > 0}<span
        class="cb-len"
        class:over={summary.length > 72}
        title={tr('Git-Konvention: Zusammenfassung höchstens 72 Zeichen')}>{summary.length}/72</span
      >{/if}
  </div>
  <input
    class="cb-summary"
    class:conv-bad={problems.length > 0}
    placeholder={rules.convention.kind === 'conventional' ? tr('typ(bereich): Zusammenfassung') : tr('Zusammenfassung (erforderlich)')}
    bind:value={summary}
    onkeydown={onKey}
  />
  {#if problems.length}<div class="cb-conv" role="status" title={problems.join('\n')}>⚠ {problems[0]}</div>{/if}
  <textarea class="cb-body" placeholder={tr('Beschreibung (optional)…')} bind:value={body} onkeydown={onKey}></textarea>
  <div class="row cb-actions">
    <label class="switch"><input type="checkbox" bind:checked={amend} /><span class="sw"></span>{tr('Amend')}</label>
    <label class="switch" title={tr('Commit mit GPG/SSH signieren (-S)')}
      ><input type="checkbox" bind:checked={sign} /><span class="sw"></span>{tr('Signieren')}</label
    >
    <div class="spacer"></div>
    <button
      class="btn ai icon-only"
      disabled={busy || generating || (stagedCount === 0 && !amend)}
      onclick={generate}
      aria-label={tr('KI-Nachricht')}
      title={tr('Commit-Nachricht aus den gestagten Änderungen von Claude schreiben lassen')}
    >
      {#if generating}<span class="spin"></span>{:else}✨{/if}
    </button>
    <button
      class="btn ai icon-only"
      disabled={busy || reviewing || stagedCount === 0}
      onclick={onReview}
      aria-label={tr('Review')}
      title={tr('Claude prüft die gestagten Änderungen auf Fehler, Debug-Ausgaben und Secrets')}
    >
      {#if reviewing}<span class="spin"></span>{:else}🔍{/if}
    </button>
  </div>
  <button class="btn primary cb-commit" disabled={!can} onclick={submit} title={tr('{commitLabel} (⌘/Strg + Enter)', { commitLabel })}>
    <span>{commitLabel}</span><kbd>{isMac ? '⌘↵' : tr('Strg+↵')}</kbd>
  </button>
</div>
