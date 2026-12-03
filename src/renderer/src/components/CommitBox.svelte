<script lang="ts">
  interface Props {
    branch: string | null
    stagedCount: number
    busy: boolean
    getLastMessage: () => Promise<string>
    onCommit: (message: string, amend: boolean) => Promise<boolean>
    /** Asks Claude for a message; null if nothing should be filled in */
    onGenerate: (amend: boolean) => Promise<{ summary: string; body: string } | null>
    onAiKey: () => void
  }
  let { branch, stagedCount, busy, getLastMessage, onCommit, onGenerate, onAiKey }: Props = $props()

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
    if (await onCommit(msg, amend)) {
      summary = ''
      body = ''
      amend = false
    }
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  }
</script>

<div class="commitbox">
  <input class="input" placeholder="Zusammenfassung (erforderlich)" bind:value={summary} onkeydown={onKey} />
  <textarea class="input" placeholder="Beschreibung (optional)…" bind:value={body} onkeydown={onKey}></textarea>
  <div class="row">
    <label class="check"><input type="checkbox" bind:checked={amend} /> Amend</label>
    <button
      class="btn ai"
      disabled={busy || generating || (stagedCount === 0 && !amend)}
      onclick={generate}
      title="Commit-Nachricht aus den gestagten Änderungen von Claude schreiben lassen"
    >
      {#if generating}<span class="spin"></span> Schreibe…{:else}✨ KI-Nachricht{/if}
    </button>
    <button class="iconbtn" title="Anthropic-API-Schlüssel festlegen" onclick={onAiKey}>⚙</button>
    <div class="spacer"></div>
    <button class="btn primary" disabled={!can} onclick={submit} title="⌘/Strg + Enter">
      {amend ? 'Commit ändern' : `Commit auf ${branch ?? 'HEAD'}`}
    </button>
  </div>
</div>
