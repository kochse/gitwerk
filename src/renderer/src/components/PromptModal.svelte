<script lang="ts" module>
  export interface PromptSpec {
    title: string
    placeholder: string
    okLabel: string
    initial?: string
    checkbox?: string
    onSubmit: (value: string, checked: boolean) => void
  }
</script>

<script lang="ts">
  import { untrack } from 'svelte'

  let { spec, onClose }: { spec: PromptSpec; onClose: () => void } = $props()

  // the dialog starts from the initial value; later prop changes are ignored
  let value = $state(untrack(() => spec.initial) ?? '')
  let checked = $state(true)
  let input: HTMLInputElement

  $effect(() => input.focus())

  function submit() {
    if (!value.trim() && !spec.checkbox) return
    spec.onSubmit(value.trim(), checked)
    onClose()
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') submit()
    if (e.key === 'Escape') onClose()
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal" onmousedown={(e) => e.stopPropagation()}>
    <h2>{spec.title}</h2>
    <input bind:this={input} class="input" placeholder={spec.placeholder} bind:value onkeydown={onKey} />
    {#if spec.checkbox}
      <label class="check"><input type="checkbox" bind:checked /> {spec.checkbox}</label>
    {/if}
    <div class="row">
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>Abbrechen</button>
      <button class="btn primary" onclick={submit}>{spec.okLabel}</button>
    </div>
  </div>
</div>
