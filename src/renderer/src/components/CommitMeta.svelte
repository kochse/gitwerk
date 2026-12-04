<script lang="ts">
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
  const SIG: Record<string, { text: string; cls: string }> = {
    G: { text: '✓ gültig', cls: 'good' },
    U: { text: '✓ gültig (Schlüssel nicht vertrauenswürdig markiert)', cls: 'unknown' },
    X: { text: '✓ gültig, aber abgelaufen', cls: 'unknown' },
    Y: { text: '✓ gültig, Schlüssel abgelaufen', cls: 'unknown' },
    R: { text: '✕ Schlüssel widerrufen', cls: 'bad' },
    B: { text: '✕ ungültig', cls: 'bad' },
    E: { text: '? nicht prüfbar – öffentlicher Schlüssel fehlt', cls: 'unknown' },
  }
  const sig = $derived(signer ? SIG[signer.status] : undefined)
  const CHECK_LABEL = { success: '✓ erfolgreich', failure: '✕ fehlgeschlagen', pending: '● läuft', none: '' } as const
  const SIG_LABEL: Record<string, string> = {
    G: '✓ gültig',
    U: '✓ gültig (unbekannte Vertrauensstufe)',
    B: '✕ ungültig',
    X: '⚠ abgelaufen',
    Y: '⚠ Schlüssel abgelaufen',
    R: '✕ Schlüssel widerrufen',
    E: '? Schlüssel nicht gefunden',
  }
</script>

<div class="meta-box">
  <h3>{d.subject}</h3>
  {#if d.body}<pre>{d.body}</pre>{/if}
  <div class="kv">
    <span>Autor</span><span>{d.author} &lt;{d.email}&gt;</span>
    <span>Datum</span><span>{new Date(d.date).toLocaleString('de-DE')}</span>
    <span>Commit</span><span class="mono">{d.hash}</span>
    {#if d.signature}
      <span>Signatur</span>
      <span class="sig-badge" class:sig-ok={d.signature.status === 'G' || d.signature.status === 'U'} class:sig-bad={d.signature.status === 'B' || d.signature.status === 'R'} title={d.signature.key ? `Schlüssel: ${d.signature.key}` : undefined}>
        {SIG_LABEL[d.signature.status] ?? d.signature.status}{#if d.signature.signer} · {d.signature.signer}{/if}
      </span>
    {/if}
    {#if checks && checks.state !== 'none'}
      <span>CI</span>
      <span><button class="link ci-{checks.state}" onclick={() => onChecks(checks.url)} title="{checks.total} Checks, {checks.failed} fehlgeschlagen, {checks.pending} laufend – auf GitHub öffnen">{CHECK_LABEL[checks.state]} ({checks.total})</button></span>
    {/if}
    {#if sig && signer}
      <span>Signatur</span>
      <span class="sig-line {sig.cls}" title={signer.key ? `Schlüssel ${signer.key}` : ''}>{sig.text}{#if signer.signer} · {signer.signer}{/if}</span>
    {/if}
    {#if d.parents.length > 0}
      <span>Eltern</span><span class="mono">{d.parents.map((p) => p.slice(0, 7)).join(', ')}</span>
    {/if}
  </div>
</div>
<div class="files">
  <div class="sec">Dateien ({d.files.length})</div>
  {#each d.files as f (f.path)}
    <FileRow {f} on={selected?.kind === 'commit' && selected.path === f.path} onclick={() => onSelect(f)} oncontext={(e) => onFileMenu(f, e)} />
  {/each}
</div>
