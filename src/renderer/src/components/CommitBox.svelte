<script lang="ts">
  interface Props {
    branch: string | null
    stagedCount: number
    busy: boolean
    getLastMessage: () => Promise<string>
    onCommit: (message: string, amend: boolean) => Promise<boolean>
  }
  let { branch, stagedCount, busy, getLastMessage, onCommit }: Props = $props()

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
    <div class="spacer"></div>
    <button class="btn primary" disabled={!can} onclick={submit} title="⌘/Strg + Enter">
      {amend ? 'Commit ändern' : `Commit auf ${branch ?? 'HEAD'}`}
    </button>
  </div>
</div>
