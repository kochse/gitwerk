<script lang="ts">
  import { onMount } from 'svelte'
  import type { RemoteInfo, RepoConfig } from '../../../shared/types'

  interface Props {
    loadConfig: () => Promise<RepoConfig>
    saveConfig: (cfg: Partial<RepoConfig>) => Promise<boolean>
    loadRemotes: () => Promise<RemoteInfo[]>
    onAddRemote: (name: string, url: string) => Promise<boolean>
    onSetRemoteUrl: (name: string, url: string) => Promise<boolean>
    onRenameRemote: (oldName: string, newName: string) => Promise<boolean>
    onRemoveRemote: (name: string) => Promise<boolean>
    onClose: () => void
  }
  let { loadConfig, saveConfig, loadRemotes, onAddRemote, onSetRemoteUrl, onRenameRemote, onRemoveRemote, onClose }: Props = $props()

  let tab = $state<'identity' | 'remotes'>('identity')
  let userName = $state('')
  let userEmail = $state('')
  let gpgSign = $state(false)
  let signingKey = $state('')
  let gpgFormat = $state('openpgp')
  let remotes = $state.raw<RemoteInfo[]>([])
  let newName = $state('')
  let newUrl = $state('')
  let loading = $state(true)
  let saving = $state(false)

  async function reload() {
    loading = true
    try {
      const [cfg, rems] = await Promise.all([loadConfig(), loadRemotes()])
      userName = cfg.userName
      userEmail = cfg.userEmail
      gpgSign = cfg.gpgSign
      signingKey = cfg.signingKey
      gpgFormat = cfg.gpgFormat || 'openpgp'
      remotes = rems
    } finally {
      loading = false
    }
  }

  onMount(reload)

  async function submitConfig(e: SubmitEvent) {
    e.preventDefault()
    saving = true
    try {
      if (await saveConfig({ userName, userEmail, gpgSign, signingKey, gpgFormat })) onClose()
    } finally {
      saving = false
    }
  }

  async function addRemote(e: SubmitEvent) {
    e.preventDefault()
    if (!newName.trim() || !newUrl.trim()) return
    if (await onAddRemote(newName.trim(), newUrl.trim())) {
      newName = ''
      newUrl = ''
      remotes = await loadRemotes()
    }
  }

  let editing = $state<{ name: string; field: 'url' | 'rename'; value: string } | null>(null)

  async function saveEdit(e: SubmitEvent) {
    e.preventDefault()
    if (!editing) return
    const val = editing.value.trim()
    if (!val) return
    const ok =
      editing.field === 'url'
        ? await onSetRemoteUrl(editing.name, val)
        : val !== editing.name && (await onRenameRemote(editing.name, val))
    editing = null
    if (ok) remotes = await loadRemotes()
  }

  async function remove(r: RemoteInfo) {
    if (await onRemoveRemote(r.name)) remotes = await loadRemotes()
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (editing) editing = null
      else onClose()
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose} onkeydown={onKey}>
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="modal wide config-modal" onclick={(e) => e.stopPropagation()}>
    <div class="row" style="align-items: center">
      <h3>Repository-Einstellungen</h3>
      <span class="seg" style="margin-left: 8px">
        <button class:on={tab === 'identity'} onclick={() => (tab = 'identity')}>Autor & Signierung</button>
        <button class:on={tab === 'remotes'} onclick={() => (tab = 'remotes')}>Remotes ({remotes.length})</button>
      </span>
      <div class="spacer"></div>
      <button class="btn small" onclick={onClose}>✕</button>
    </div>

    {#if loading}
      <div class="empty"><span class="spin"></span> Lade Einstellungen…</div>
    {:else if tab === 'identity'}
      <form class="cfg-form" onsubmit={submitConfig}>
        <label class="cfg-field">
          <span>Autor-Name (<code class="mono">user.name</code>)</span>
          <input class="input" bind:value={userName} placeholder="Max Mustermann" />
        </label>
        <label class="cfg-field">
          <span>Autor-E-Mail (<code class="mono">user.email</code>)</span>
          <input class="input" bind:value={userEmail} placeholder="max@example.com" />
        </label>
        <label class="check" style="margin-top: 4px">
          <input type="checkbox" bind:checked={gpgSign} />
          Commits standardmäßig signieren (<code class="mono">commit.gpgsign</code>)
        </label>
        <div class="row" style="gap: 8px">
          <label class="cfg-field" style="flex: 1">
            <span>Signier-Schlüssel (<code class="mono">user.signingkey</code>)</span>
            <input class="input mono" bind:value={signingKey} placeholder="Schlüssel-ID oder SSH-Public-Key-Pfad" />
          </label>
          <label class="cfg-field" style="width: 140px">
            <span>Format (<code class="mono">gpg.format</code>)</span>
            <select class="input" bind:value={gpgFormat}>
              <option value="openpgp">openpgp (GPG)</option>
              <option value="ssh">ssh</option>
              <option value="x509">x509</option>
            </select>
          </label>
        </div>
        <p class="dim" style="font-size: 11px">Wird lokal in diesem Repository gespeichert (<code>.git/config</code>).</p>
        <div class="row">
          <div class="spacer"></div>
          <button type="button" class="btn" onclick={onClose}>Abbrechen</button>
          <button type="submit" class="btn primary" disabled={saving}>Speichern</button>
        </div>
      </form>
    {:else}
      <div class="cfg-remotes">
        {#if remotes.length === 0}
          <div class="empty" style="padding: 16px">Noch keine Remotes konfiguriert</div>
        {:else}
          {#each remotes as r (r.name)}
            {#if editing?.name === r.name}
              <form class="remote-row" onsubmit={saveEdit}>
                <span class="dim" style="font-size: 12px">{editing.field === 'url' ? 'URL:' : 'Name:'}</span>
                <input class="input mono" style="flex: 1" bind:value={editing.value} />
                <button type="submit" class="btn small primary">OK</button>
                <button type="button" class="btn small" onclick={() => (editing = null)}>Abbrechen</button>
              </form>
            {:else}
              <div class="remote-row">
                <div class="remote-info">
                  <b>{r.name}</b>
                  <span class="mono dim" title={r.fetchUrl}>{r.fetchUrl}</span>
                </div>
                <div class="row" style="gap: 4px">
                  <button class="btn small" onclick={() => (editing = { name: r.name, field: 'url', value: r.fetchUrl })}>URL</button>
                  <button class="btn small" onclick={() => (editing = { name: r.name, field: 'rename', value: r.name })}>Umbenennen</button>
                  <button class="btn small danger" onclick={() => remove(r)}>Entfernen</button>
                </div>
              </div>
            {/if}
          {/each}
        {/if}
        <form class="row" style="gap: 6px; margin-top: 8px" onsubmit={addRemote}>
          <input class="input" style="width: 120px" bind:value={newName} placeholder="z. B. upstream" />
          <input class="input" style="flex: 1" bind:value={newUrl} placeholder="https://github.com/owner/repo.git" />
          <button type="submit" class="btn primary" disabled={!newName.trim() || !newUrl.trim()}>＋ Hinzufügen</button>
        </form>
      </div>
    {/if}
  </div>
</div>
