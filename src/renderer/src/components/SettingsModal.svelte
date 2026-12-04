<script lang="ts" module>
  export type SettingsSection = 'general' | 'diff' | 'git' | 'signing' | 'tools' | 'ai' | 'github'
</script>

<script lang="ts">
  import { untrack } from 'svelte'
  import { api } from '../api'
  import type { AppSettings, EditorChoice, Language, SigningConfig, TerminalChoice, ToolSettings } from '../../../shared/types'
  import { lang, setLanguage } from '../i18n.svelte'
  import { unwrap } from '../util'
  import { setTheme, theme, THEME_LABEL, type ThemeMode } from '../theme.svelte'
  import { changeDiffSize, DIFF_SIZE_MAX, DIFF_SIZE_MIN, every, FETCH_MINUTES, prefs, setPref, type PullPref } from '../prefs.svelte'

  interface Props {
    /** section to show first (e.g. "git" after a missing identity) */
    section?: SettingsSection
    toast: (text: string, ok?: boolean) => void
    /** after the GitHub token changed */
    onGithubChanged: () => void
    onClose: () => void
  }
  let { section = 'general', toast, onGithubChanged, onClose }: Props = $props()

  const SECTIONS: { id: SettingsSection; label: string }[] = [
    { id: 'general', label: 'Allgemein' },
    { id: 'diff', label: 'Diff' },
    { id: 'git', label: 'Git-Identität' },
    { id: 'signing', label: 'Signieren' },
    { id: 'tools', label: 'Werkzeuge' },
    { id: 'ai', label: 'KI' },
    { id: 'github', label: 'GitHub' },
  ]
  let active = $state<SettingsSection>(untrack(() => section))

  let s = $state.raw<AppSettings | null>(null)
  let name = $state('')
  let email = $state('')
  let aiKey = $state('')
  let ghToken = $state('')
  let busy = $state(false)

  let signing = $state<SigningConfig>({ commits: false, tags: false, format: 'openpgp', key: '' })
  let tools = $state<ToolSettings>({ editor: 'vscode', editorCommand: '', terminal: 'auto', terminalCommand: '' })

  async function load() {
    try {
      s = await unwrap(api.appSettings())
      name = s.identity.name
      email = s.identity.email
      signing = { ...s.signing }
      tools = { ...s.tools }
    } catch (e) {
      toast((e as Error).message)
    }
  }
  $effect(() => void load())

  async function act(fn: () => Promise<unknown>, done: string) {
    busy = true
    try {
      await fn()
      toast(done, true)
      await load()
    } catch (e) {
      toast((e as Error).message)
    } finally {
      busy = false
    }
  }

  const zoomPct = $derived(Math.round((s?.zoom ?? 1) * 100))
  const setZoom = (z: number) => act(() => unwrap(api.setZoom(Math.round(z * 10) / 10)), `Textgröße ${Math.round(z * 100)} %`)

  const identityChanged = $derived(!!s && (name.trim() !== s.identity.name || email.trim() !== s.identity.email))
  const saveIdentity = () => act(() => unwrap(api.setGitIdentity(name, email)), 'Git-Identität gespeichert')

  const saveKey = (k: string) =>
    act(async () => {
      await unwrap(api.setAiKey(k))
      aiKey = ''
    }, k ? 'API-Schlüssel gespeichert' : 'API-Schlüssel entfernt')

  const saveToken = (t: string) =>
    act(async () => {
      await unwrap(api.setGithubToken(t))
      ghToken = ''
      onGithubChanged()
    }, t ? 'GitHub-Token gespeichert' : 'GitHub-Token entfernt')

  const signingChanged = $derived(!!s && JSON.stringify(signing) !== JSON.stringify(s.signing))
  const saveSigning = () => act(() => unwrap(api.setSigning($state.snapshot(signing))), 'Signier-Einstellungen gespeichert')
  const toolsChanged = $derived(!!s && JSON.stringify(tools) !== JSON.stringify(s.tools))
  const saveTools = () => act(() => unwrap(api.setTools($state.snapshot(tools))), 'Werkzeuge gespeichert')

  const isMac = api.platform === 'darwin'
  const isWin = api.platform === 'win32'
  const EDITORS: { id: EditorChoice; label: string }[] = [
    { id: 'vscode', label: 'Visual Studio Code' },
    { id: 'cursor', label: 'Cursor' },
    { id: 'zed', label: 'Zed' },
    { id: 'sublime', label: 'Sublime Text' },
    { id: 'webstorm', label: 'WebStorm' },
    { id: 'idea', label: 'IntelliJ IDEA' },
    { id: 'system', label: 'Standard-App des Systems' },
    { id: 'custom', label: 'Eigener Befehl…' },
  ]
  const TERMINALS: { id: TerminalChoice; label: string }[] = isMac
    ? [
        { id: 'terminal', label: 'Terminal' },
        { id: 'iterm', label: 'iTerm' },
        { id: 'warp', label: 'Warp' },
        { id: 'ghostty', label: 'Ghostty' },
        { id: 'custom', label: 'Eigener Befehl…' },
      ]
    : isWin
      ? [
          { id: 'auto', label: 'Windows Terminal' },
          { id: 'powershell', label: 'PowerShell' },
          { id: 'cmd', label: 'Eingabeaufforderung' },
          { id: 'custom', label: 'Eigener Befehl…' },
        ]
      : [
          { id: 'auto', label: 'Automatisch' },
          { id: 'custom', label: 'Eigener Befehl…' },
        ]
  const LANGS: { id: Language; label: string }[] = [
    { id: 'de', label: 'Deutsch' },
    { id: 'en', label: 'English' },
  ]
  const PULL: { id: PullPref; label: string }[] = [
    { id: 'ff', label: 'Nur Fast-Forward' },
    { id: 'rebase', label: 'Rebase' },
    { id: 'merge', label: 'Merge' },
  ]

  const MODES: ThemeMode[] = ['system', 'light', 'dark']
  const GH_SOURCE = { stored: 'In Gitwerk gespeichert', gh: 'Von der GitHub CLI („gh auth token“)', none: 'Kein Token' } as const
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal settings" onmousedown={(e) => e.stopPropagation()}>
    <nav class="st-nav">
      <h2>Einstellungen</h2>
      {#each SECTIONS as sec (sec.id)}
        <button class="st-tab" class:on={active === sec.id} onclick={() => (active = sec.id)}>{sec.label}</button>
      {/each}
    </nav>

    <div class="st-body">
      {#if active === 'general'}
        <h3>Erscheinungsbild</h3>
        <div class="seg">
          {#each MODES as m (m)}
            <button class:on={theme.mode === m} onclick={() => setTheme(m)}>{THEME_LABEL[m]}</button>
          {/each}
        </div>

        <h3>Textgröße</h3>
        <div class="st-row">
          <button class="btn small" disabled={busy || zoomPct <= 70} onclick={() => setZoom((s?.zoom ?? 1) - 0.1)}>A−</button>
          <span class="st-val">{zoomPct} %</span>
          <button class="btn small" disabled={busy || zoomPct >= 200} onclick={() => setZoom((s?.zoom ?? 1) + 0.1)}>A+</button>
          <button class="btn small" disabled={busy || zoomPct === 100} onclick={() => setZoom(1)}>Zurücksetzen</button>
          <span class="dim st-hint">auch mit ⌘+ / ⌘− / ⌘0</span>
        </div>

        <h3>Sprache</h3>
        <div class="seg">
          {#each LANGS as l (l.id)}
            <button class:on={lang.value === l.id} onclick={() => setLanguage(l.id)}>{l.label}</button>
          {/each}
        </div>

        <h3>Pull</h3>
        <div class="st-row">
          <span>Wenn Branches auseinanderlaufen</span>
          <select class="btn small" value={prefs.pullMode} onchange={(e) => setPref('pullMode', e.currentTarget.value as PullPref)}>
            {#each PULL as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
          </select>
        </div>
        <p class="dim st-hint">Rebase und Merge legen lokale Änderungen währenddessen beiseite (autostash).</p>

        <h3>Benachrichtigungen</h3>
        <label class="st-check"><input type="checkbox" checked={prefs.notify} onchange={(e) => setPref('notify', e.currentTarget.checked)} /> Systemhinweis bei neuen Commits und fertiger CI, wenn Gitwerk im Hintergrund ist</label>

        <h3>Automatischer Fetch</h3>
        <label class="st-check"><input type="checkbox" checked={prefs.autoFetch} onchange={(e) => setPref('autoFetch', e.currentTarget.checked)} /> Remotes im Hintergrund abrufen</label>
        <div class="st-row">
          <span>Intervall</span>
          <select class="btn small" disabled={!prefs.autoFetch} value={prefs.fetchMinutes} onchange={(e) => setPref('fetchMinutes', Number(e.currentTarget.value))}>
            {#each FETCH_MINUTES as n (n)}<option value={n}>{every(n)}</option>{/each}
          </select>
        </div>
      {:else if active === 'diff'}
        <h3>Schriftgröße</h3>
        <div class="st-row">
          <button class="btn small" disabled={prefs.diffSize <= DIFF_SIZE_MIN} onclick={() => changeDiffSize(-1)}>A−</button>
          <span class="st-val">{prefs.diffSize} px</span>
          <button class="btn small" disabled={prefs.diffSize >= DIFF_SIZE_MAX} onclick={() => changeDiffSize(1)}>A+</button>
        </div>

        <h3>Ansicht</h3>
        <div class="seg">
          <button class:on={!prefs.diffSplit} onclick={() => setPref('diffSplit', false)}>☰ Untereinander</button>
          <button class:on={prefs.diffSplit} onclick={() => setPref('diffSplit', true)}>▥ Nebeneinander</button>
        </div>

        <h3>Hervorhebung</h3>
        <label class="st-check"><input type="checkbox" checked={prefs.wordDiff} onchange={(e) => setPref('wordDiff', e.currentTarget.checked)} /> Geänderte Wörter innerhalb einer Zeile markieren</label>
      {:else if active === 'git'}
        <h3>Name und E-Mail für Commits</h3>
        <p class="dim st-hint">Gilt für alle Repositories (globale Git-Einstellung). Ein Repository kann eigene Werte haben.</p>
        {#if s && (!s.identity.name || !s.identity.email)}
          <p class="st-warn">Noch nicht vollständig eingerichtet – ohne Name und E-Mail kann Git nicht committen.</p>
        {/if}
        <label class="st-field">Name <input class="input" bind:value={name} placeholder="Vorname Nachname" /></label>
        <label class="st-field">E-Mail <input class="input" type="email" bind:value={email} placeholder="name@beispiel.de" /></label>
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !identityChanged || !name.trim() || !email.trim()} onclick={saveIdentity}>Speichern</button>
        </div>
      {:else if active === 'signing'}
        <h3>Commits signieren</h3>
        <p class="dim st-hint">Signierte Commits beweisen, dass sie von dir stammen. Gilt für alle Repositories (globale Git-Einstellung).</p>
        <label class="st-check"><input type="checkbox" bind:checked={signing.commits} /> Commits signieren (commit.gpgsign)</label>
        <label class="st-check"><input type="checkbox" bind:checked={signing.tags} /> Annotierte Tags signieren (tag.gpgsign)</label>
        <h3>Format</h3>
        <div class="seg">
          <button class:on={signing.format === 'openpgp'} onclick={() => (signing.format = 'openpgp')}>GPG</button>
          <button class:on={signing.format === 'ssh'} onclick={() => (signing.format = 'ssh')}>SSH</button>
          <button class:on={signing.format === 'x509'} onclick={() => (signing.format = 'x509')}>X.509</button>
        </div>
        <label class="st-field">
          {signing.format === 'ssh' ? 'Öffentlicher SSH-Schlüssel (Pfad)' : 'Schlüssel-ID'}
          <input class="input mono" bind:value={signing.key} placeholder={signing.format === 'ssh' ? '~/.ssh/id_ed25519.pub' : 'leer = Standardschlüssel für deine E-Mail'} />
        </label>
        {#if signing.format === 'openpgp'}
          <p class="dim st-hint">Die Schlüssel-ID zeigt <code>gpg --list-secret-keys --keyid-format=long</code>. GnuPG muss installiert sein.</p>
        {:else if signing.format === 'ssh'}
          <p class="dim st-hint">Damit Gitwerk SSH-Signaturen prüfen kann, braucht Git eine Datei mit erlaubten Signierern (gpg.ssh.allowedSignersFile).</p>
        {/if}
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !signingChanged} onclick={saveSigning}>Speichern</button>
        </div>
      {:else if active === 'tools'}
        <h3>Editor</h3>
        <p class="dim st-hint">Für „Im Editor öffnen“ bei Dateien und Repositories.</p>
        <select class="btn" bind:value={tools.editor} aria-label="Editor">
          {#each EDITORS as e (e.id)}<option value={e.id}>{e.label}</option>{/each}
        </select>
        {#if tools.editor === 'custom'}
          <label class="st-field">Befehl <input class="input mono" bind:value={tools.editorCommand} placeholder="z. B. nvim-qt oder /usr/local/bin/mate" /></label>
          <p class="dim st-hint">Der Pfad der Datei wird angehängt.</p>
        {/if}
        <h3>Terminal</h3>
        <select class="btn" bind:value={tools.terminal} aria-label="Terminal">
          {#each TERMINALS as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
        </select>
        {#if tools.terminal === 'custom'}
          <label class="st-field">Befehl <input class="input mono" bind:value={tools.terminalCommand} placeholder="z. B. kitty" /></label>
          <p class="dim st-hint">Startet im Ordner des Repositorys.</p>
        {/if}
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !toolsChanged} onclick={saveTools}>Speichern</button>
        </div>
      {:else if active === 'ai'}
        <h3>Anthropic-API-Schlüssel</h3>
        <p class="dim st-hint">Für KI-Commit-Nachrichten, Aufteilen, Konfliktvorschläge und Zusammenfassungen. Wird verschlüsselt im Schlüsselbund gespeichert.</p>
        <div class="st-status" class:ok={s?.aiKey}>{s ? (s.aiKey ? '● Schlüssel gespeichert' : '○ Kein Schlüssel') : '…'}</div>
        <label class="st-field">Neuer Schlüssel <input class="input" type="password" bind:value={aiKey} placeholder="sk-ant-…" autocomplete="off" /></label>
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !aiKey.trim()} onclick={() => saveKey(aiKey.trim())}>Speichern</button>
          {#if s?.aiKey}<button class="btn small danger" disabled={busy} onclick={() => saveKey('')}>Entfernen</button>{/if}
        </div>
      {:else if active === 'github'}
        <h3>GitHub-Token</h3>
        <p class="dim st-hint">Für Pull Requests und CI-Status, auch bei privaten Repositories. Ohne eigenen Token nutzt Gitwerk die angemeldete GitHub CLI.</p>
        <div class="st-status" class:ok={s && s.githubToken !== 'none'}>{s ? `${s.githubToken === 'none' ? '○' : '●'} ${GH_SOURCE[s.githubToken]}` : '…'}</div>
        <label class="st-field">Neuer Token <input class="input" type="password" bind:value={ghToken} placeholder="github_pat_…" autocomplete="off" /></label>
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !ghToken.trim()} onclick={() => saveToken(ghToken.trim())}>Speichern</button>
          {#if s?.githubToken === 'stored'}<button class="btn small danger" disabled={busy} onclick={() => saveToken('')}>Entfernen</button>{/if}
        </div>
      {/if}

      <div class="spacer"></div>
      <div class="st-row st-foot">
        <span class="spacer"></span>
        <button class="btn" onclick={onClose}>Fertig</button>
      </div>
    </div>
  </div>
</div>
