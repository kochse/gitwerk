<script lang="ts">
  import { tr } from '../i18n.svelte'
  interface Props {
    branch: string | null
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
  let { branch, stagedCount, busy, getLastMessage, onCommit, onGenerate, onAiKey, onReview, reviewing }: Props = $props()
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

  async function submit() {
    if (!can) return
    const msg = body.trim() ? `${summary.trim()}\n\n${body.trim()}` : summary.trim()
    if (await onCommit(msg, amend, sign)) {
      summary = ''
      body = ''
      amend = false
    }
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  }
  const commitLabel = $derived(amend ? tr('Commit ändern') : tr('Commit auf {p0}', { p0: branch ?? 'HEAD' }))
  const staged = $derived(stagedCount === 0 ? tr('nichts gestaged') : stagedCount === 1 ? tr('1 Datei gestaged') : tr('{n} Dateien gestaged', { n: stagedCount }))
</script>

<div class="commitbox" class:sized={height !== null} style:height={height ? `${height}px` : undefined} bind:this={box}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="cb-grip" title={tr('Ziehen, um die Commit-Box zu vergrößern – Doppelklick setzt zurück')} onmousedown={startResize} ondblclick={resetHeight}></div>
  <div class="cb-target">
    <span class="cb-branch" title={branch ? tr('Commit auf {p0}', { p0: branch }) : tr('detached HEAD')}>⎇ {branch ?? 'HEAD'}</span>
    <span class="dim">· {staged}</span>
    {#if summary.length > 0}<span class="cb-len" class:over={summary.length > 72} title={tr('Git-Konvention: Zusammenfassung höchstens 72 Zeichen')}>{summary.length}/72</span>{/if}
  </div>
  <input class="cb-summary" placeholder={tr('Zusammenfassung (erforderlich)')} bind:value={summary} onkeydown={onKey} />
  <textarea class="cb-body" placeholder={tr('Beschreibung (optional)…')} bind:value={body} onkeydown={onKey}></textarea>
  <div class="row cb-actions">
    <label class="switch"><input type="checkbox" bind:checked={amend} /><span class="sw"></span>{tr('Amend')}</label>
    <label class="switch" title={tr('Commit mit GPG/SSH signieren (-S)')}><input type="checkbox" bind:checked={sign} /><span class="sw"></span>{tr('Signieren')}</label>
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
