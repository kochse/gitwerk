<script lang="ts">
  import { fullDate } from '../util'
  import { tr } from '../i18n.svelte'
  import type { ChecksInfo, CommitDetails, FileChange } from '../../../shared/types'
  import type { FileKey } from './types'
  import FileRow from './FileRow.svelte'

  interface Props {
    d: CommitDetails
    selected: FileKey | null
    onSelect: (f: FileChange) => void
    onFileMenu: (f: FileChange, e: MouseEvent) => void
    checks: ChecksInfo | null
    onChecks: (url: string) => void
    /** signature of the commit (git log %G? / %GS / %GK) */
    signer?: { status: string; signer: string; key: string } | null
  }
  let { d, selected, onSelect, onFileMenu, checks, onChecks, signer = null }: Props = $props()
  const SIG: Record<string, { text: string; cls: string }> = $derived({
    G: { text: tr('✓ gültig'), cls: 'good' },
    U: { text: tr('✓ gültig (Schlüssel nicht vertrauenswürdig markiert)'), cls: 'unknown' },
    X: { text: tr('✓ gültig, aber abgelaufen'), cls: 'unknown' },
    Y: { text: tr('✓ gültig, Schlüssel abgelaufen'), cls: 'unknown' },
    R: { text: tr('✕ Schlüssel widerrufen'), cls: 'bad' },
    B: { text: tr('✕ ungültig'), cls: 'bad' },
    E: { text: tr('? nicht prüfbar – öffentlicher Schlüssel fehlt'), cls: 'unknown' }
  })
  const sig = $derived(signer ? SIG[signer.status] : undefined)
  const CHECK_LABEL = $derived({ success: tr('✓ erfolgreich'), failure: tr('✕ fehlgeschlagen'), pending: tr('● läuft'), none: '' } as const)
</script>

<div class="meta-box">
  <h3>{d.subject}</h3>
  {#if d.body}<pre>{d.body}</pre>{/if}
  <div class="kv">
    <span>{tr('Autor')}</span><span>{d.author} &lt;{d.email}&gt;</span>
    <span>{tr('Datum')}</span><span>{fullDate(d.date)}</span>
    <span>{tr('Commit')}</span><span class="mono">{d.hash}</span>
    {#if checks && checks.state !== 'none'}
      <span>{tr('CI')}</span>
      <span
        ><button
          class="link ci-{checks.state}"
          onclick={() => onChecks(checks.url)}
          title={tr('{total} Checks, {failed} fehlgeschlagen, {pending} laufend – auf GitHub öffnen', {
            total: checks.total,
            failed: checks.failed,
            pending: checks.pending
          })}>{CHECK_LABEL[checks.state]} ({checks.total})</button
        >{#if checks.local}<span class="ci-local ci-{checks.local.state}" title="gitwerk/local">
            · {tr('Lokal: {state}', { state: checks.local.description })}</span
          >{/if}</span
      >
    {/if}
    {#if sig && signer}
      <span>{tr('Signatur')}</span>
      <span class="sig-line {sig.cls}" title={signer.key ? tr('Schlüssel {key}', { key: signer.key }) : ''}
        >{sig.text}{#if signer.signer}
          · {signer.signer}{/if}</span
      >
    {/if}
    {#if d.parents.length > 0}
      <span>{tr('Eltern')}</span><span class="mono">{d.parents.map((p) => p.slice(0, 7)).join(', ')}</span>
    {/if}
  </div>
</div>
<div class="files">
  <div class="sec">{tr('Dateien ({n})', { n: d.files.length })}</div>
  {#each d.files as f (f.path)}
    <FileRow
      {f}
      on={selected?.kind === 'commit' && selected.path === f.path}
      onclick={() => onSelect(f)}
      oncontext={(e) => onFileMenu(f, e)}
    />
  {/each}
</div>
