<script lang="ts">
  import { untrack } from 'svelte'
  import type { NewPullRequest } from '../../../shared/types'

  interface Props {
    branch: string
    bases: string[]
    base: string
    /** the branch is not on GitHub yet or has unpushed commits */
    needsPush: boolean
    /** writes title and description with Claude; null if nothing to fill in */
    onGenerate: () => Promise<{ title: string; body: string } | null>
    onSubmit: (pr: NewPullRequest) => Promise<boolean>
    onBrowser: (() => void) | null
    onClose: () => void
  }
  let { branch, bases, base: initialBase, needsPush, onGenerate, onSubmit, onBrowser, onClose }: Props = $props()

  let title = $state(untrack(() => branch.replace(/^[^/]+\//, '').replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase())))
  let body = $state('')
  let base = $state(untrack(() => initialBase))
  let draft = $state(false)
  let generating = $state(false)
  let sending = $state(false)

  async function generate() {
    generating = true
    try {
      const r = await onGenerate()
      if (r) {
        title = r.title || title
        body = r.body
      }
    } finally {
      generating = false
    }
  }

  async function submit() {
    if (!title.trim() || sending) return
    sending = true
    try {
      if (await onSubmit({ title: title.trim(), body, base, draft })) onClose()
    } finally {
      sending = false
    }
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal wide pr-modal" onmousedown={(e) => e.stopPropagation()}>
    <h2>Pull Request erstellen</h2>
    <div class="row pr-branches">
      <span class="ref head">{branch}</span>
      <span class="dim">→</span>
      <select class="btn small" bind:value={base} aria-label="Ziel-Branch">
        {#each bases as b (b)}<option value={b}>{b}</option>{/each}
      </select>
      <span class="spacer"></span>
      <button class="btn small ai" disabled={generating} onclick={generate} title="Titel und Beschreibung aus den Commits des Branches schreiben lassen">
        {#if generating}<span class="spin"></span> Schreibe…{:else}✨ Mit KI schreiben{/if}
      </button>
    </div>
    {#if needsPush}<p class="dim hint">Der Branch wird vorher gepusht.</p>{/if}
    <input class="input" placeholder="Titel" bind:value={title} aria-label="Titel" />
    <textarea class="input pr-body" placeholder="Beschreibung (Markdown)" bind:value={body} aria-label="Beschreibung"></textarea>
    <div class="row">
      <label class="check"><input type="checkbox" bind:checked={draft} /> Als Entwurf</label>
      {#if onBrowser}<button class="btn small" onclick={onBrowser}>Im Browser erstellen…</button>{/if}
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>Abbrechen</button>
      <button class="btn primary" disabled={!title.trim() || sending} onclick={submit}>
        {#if sending}<span class="spin"></span>{/if} Pull Request erstellen
      </button>
    </div>
  </div>
</div>
