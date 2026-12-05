<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { untrack } from 'svelte'
  import type { BlameLine, Commit } from '../../../shared/types'
  import { relTime, fullDate } from '../util'

  interface Props {
    path: string
    initialMode: 'history' | 'blame'
    loadLog: () => Promise<Commit[]>
    loadBlame: (rev?: string) => Promise<BlameLine[]>
    /** show what a commit changed in this file */
    onDiff: (hash: string) => void
    /** select a commit in the history */
    onCommit: (hash: string) => void
    /** restore file from this commit */
    onRestore?: (hash: string) => void
    onClose: () => void
    /** right-click on a blame line; rev = the blamed commit (null = working tree) */
    onLineMenu?: (l: BlameLine, rev: string | null, e: MouseEvent) => void
    /** asks Claude why the line is the way it is */
    onExplain?: (l: BlameLine, rev: string | null) => void
  }
  let { path, initialMode, loadLog, loadBlame, onDiff, onCommit, onRestore, onClose, onLineMenu, onExplain }: Props = $props()

  let mode = $state<'history' | 'blame'>(untrack(() => initialMode))
  let rev = $state<string | null>(null) // blame at this commit, null = working tree
  let log = $state.raw<Commit[] | null>(null)
  let blame = $state.raw<BlameLine[] | null>(null)
  let error = $state<string | null>(null)

  $effect(() => {
    path
    log = null
    error = null
    loadLog()
      .then((l) => (log = l))
      .catch((e) => (error = (e as Error).message))
  })

  $effect(() => {
    if (mode !== 'blame') return
    const at = rev
    let live = true
    blame = null
    error = null
    loadBlame(at ?? undefined)
      .then((b) => live && (blame = b))
      .catch((e) => live && (error = (e as Error).message))
    return () => (live = false)
  })

  // one colour shade per commit so blocks are easy to tell apart
  const shade = $derived.by(() => {
    const m = new Map<string, number>()
    for (const l of blame ?? []) if (!m.has(l.hash)) m.set(l.hash, m.size % 2)
    return m
  })
  const zero = '0'.repeat(40)
</script>

<div class="diff fileview">
  <div class="dh">
    <span class="dh-title mono">{path}</span>
    <span class="seg">
      <button class:on={mode === 'history'} onclick={() => (mode = 'history')}
        >{tr('Historie')}{#if log}
          ({log.length}){/if}</button
      >
      <button class:on={mode === 'blame'} onclick={() => (mode = 'blame')}>{tr('Blame')}</button>
    </span>
    {#if mode === 'blame' && rev}
      <span class="dim">{tr('Stand {p0}', { p0: rev.slice(0, 7) })}</span>
      <button class="btn small" onclick={() => (rev = null)}>{tr('Aktueller Stand')}</button>
    {/if}
    {#if (mode === 'history' && !log) || (mode === 'blame' && !blame)}{#if !error}<span class="spin"></span>{/if}{/if}
    <span class="spacer"></span>
    <button class="btn small" onclick={onClose} title={tr('Zurück zum Verlauf (Esc)')}>{tr('✕ Schließen')}</button>
  </div>

  {#if error}
    <div class="empty">{error}</div>
  {:else if mode === 'history' && log}
    {#if log.length === 0}<div class="empty">{tr('Keine Commits für diese Datei')}</div>{/if}
    {#each log as c (c.hash)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="fh-row" onclick={() => onDiff(c.hash)} title={tr('Klicken: Änderung an der Datei in diesem Commit anzeigen')}>
        <span class="mono dim">{c.hash.slice(0, 7)}</span>
        <span class="fh-subject">{c.subject}</span>
        <span class="dim">{c.author}</span>
        <span class="dim fh-date" title={fullDate(c.date)}>{relTime(c.date)}</span>
        <span class="acts">
          {#if onRestore}
            <button
              class="iconbtn"
              title={tr('Diese Version im Arbeitsverzeichnis wiederherstellen')}
              onclick={(e) => {
                e.stopPropagation()
                onRestore(c.hash)
              }}>↺</button
            >
          {/if}
          <button
            class="iconbtn"
            title={tr('Blame bei diesem Stand')}
            onclick={(e) => {
              e.stopPropagation()
              rev = c.hash
              mode = 'blame'
            }}>{tr('Blame')}</button
          >
          <button
            class="iconbtn"
            title={tr('Im Verlauf zeigen')}
            onclick={(e) => {
              e.stopPropagation()
              onCommit(c.hash)
            }}>⌖</button
          >
        </span>
      </div>
    {/each}
  {:else if mode === 'blame' && blame}
    <div class="mono blame">
      {#each blame as l, i (l.line)}
        {@const first = i === 0 || blame[i - 1].hash !== l.hash}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="bl-row" class:alt={shade.get(l.hash) === 1} class:first oncontextmenu={(e) => onLineMenu?.(l, rev, e)}>
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <span
            class="bl-info"
            title={l.hash === zero ? tr('Noch nicht committet') : `${l.summary}\n${l.author}, ${fullDate(l.date)}`}
            onclick={() => l.hash !== zero && onCommit(l.hash)}
          >
            {#if first}
              {#if l.hash === zero}<span class="dim">{tr('nicht committet')}</span>{:else}<span class="bl-sha">{l.hash.slice(0, 7)}</span>
                <span class="bl-author">{l.author}</span> <span class="dim">{relTime(l.date)}</span>{/if}
            {/if}
          </span>
          <span class="ln">{l.line}</span>
          {#if onExplain && l.hash !== zero}
            <button
              class="bl-explain"
              title={tr('✨ Was ist hier passiert? – Claude erklärt die Zeile anhand von Commit und Pull Request')}
              onclick={() => onExplain(l, rev)}>✨</button
            >
          {/if}
          <span class="tx">{l.text}</span>
        </div>
      {/each}
    </div>
  {/if}
</div>
