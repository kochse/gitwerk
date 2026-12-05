<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { PickaxeMode } from '../../../shared/types'

  interface Props {
    count: number
    limit: number
    allBranches: boolean
    current: string | null
    identity: { name: string; email: string }
    pickaxeBusy: boolean
    /** number of code-search hits, null while there is no result */
    hits: number | null
    hideMerges: boolean
    onlyMine: boolean
    filter: string
    searchMode: 'text' | PickaxeMode
    onBranchFilter: (e: MouseEvent) => void
  }
  let {
    count,
    limit,
    allBranches,
    current,
    identity,
    pickaxeBusy,
    hits,
    hideMerges = $bindable(),
    onlyMine = $bindable(),
    filter = $bindable(),
    searchMode = $bindable(),
    onBranchFilter
  }: Props = $props()
</script>

<div class="hbar">
  <h1>{tr('Verlauf')}</h1>
  <span class="hcount"
    >{count >= limit
      ? tr('{LOG_LIMIT}+ Commits', { LOG_LIMIT: limit })
      : count === 1
        ? tr('1 Commit')
        : tr('{n} Commits', { n: count })}</span
  >
  <button class="fchip on" onclick={onBranchFilter}
    >⎇ {allBranches ? tr('Alle Branches') : tr('Nur {name}', { name: current ?? 'HEAD' })} ▾</button
  >
  <button class="fchip" class:on={hideMerges} aria-pressed={hideMerges} onclick={() => (hideMerges = !hideMerges)}
    >{tr('Merges ausblenden')}</button
  >
  <button
    class="fchip"
    class:on={onlyMine}
    aria-pressed={onlyMine}
    disabled={!identity.email && !identity.name}
    onclick={() => (onlyMine = !onlyMine)}
    title={identity.email ? tr('Nur Commits von {email}', { email: identity.email }) : tr('Keine Git-Identität eingerichtet')}
    >{tr('Nur meine')}</button
  >
  <div class="hsearch">
    <input
      class="search"
      placeholder={searchMode === 'text'
        ? tr('⌕ Nachricht, Autor, Refs oder SHA…')
        : searchMode === 'string'
          ? tr('⌕ Text im Code: wann kam er rein oder raus?')
          : tr('⌕ Regulärer Ausdruck: geänderte Zeilen')}
      bind:value={filter}
    />
    {#if pickaxeBusy}<span class="spin search-spin"></span>{:else if searchMode !== 'text' && hits !== null}<span class="dim search-count"
        >{hits} {tr('Treffer')}</span
      >{/if}
    <select class="search-mode" bind:value={searchMode} title={tr('Suchart')} aria-label={tr('Suchart')}>
      <option value="text">{tr('Nachricht')}</option>
      <option value="string">{tr('Code (-S)')}</option>
      <option value="regex">{tr('Code-Regex (-G)')}</option>
    </select>
  </div>
</div>
