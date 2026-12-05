<script lang="ts" module>
  export type SettingsSection = 'general' | 'diff' | 'git' | 'signing' | 'tools' | 'ai' | 'github'
</script>

<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { untrack } from 'svelte'
  import { api } from '../api'
  import type {
    AppSettings,
    EditorChoice,
    Language,
    SigningConfig,
    TerminalChoice,
    ToolSettings,
    UpdateChannel
  } from '../../../shared/types'
  import { lang, setLanguage } from '../i18n.svelte'
  import { unwrap } from '../util'
  import { setTheme, theme, THEME_LABEL, type ThemeMode } from '../theme.svelte'
  import {
    ACCENTS,
    changeDiffSize,
    DIFF_SIZE_MAX,
    DIFF_SIZE_MIN,
    every,
    FETCH_MINUTES,
    prefs,
    setPref,
    type Accent,
    type PullPref
  } from '../prefs.svelte'

  interface Props {
    /** section to show first (e.g. "git" after a missing identity) */
    section?: SettingsSection
    toast: (text: string, ok?: boolean) => void
    /** after the GitHub token changed */
    onGithubChanged: () => void
    onClose: () => void
  }
  let { section = 'general', toast, onGithubChanged, onClose }: Props = $props()

  const SECTIONS: { id: SettingsSection; label: string }[] = $derived([
    { id: 'general', label: tr('Allgemein') },
    { id: 'diff', label: tr('Diff') },
    { id: 'git', label: tr('Git-Identität') },
    { id: 'signing', label: tr('Signieren') },
    { id: 'tools', label: tr('Werkzeuge') },
    { id: 'ai', label: tr('KI') },
    { id: 'github', label: tr('GitHub') }
  ])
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
  const setZoom = (z: number) =>
    act(() => unwrap(api.setZoom(Math.round(z * 10) / 10)), tr('Textgröße {p0} %', { p0: Math.round(z * 100) }))

  const identityChanged = $derived(!!s && (name.trim() !== s.identity.name || email.trim() !== s.identity.email))
  const setRerere = (on: boolean) =>
    act(() => unwrap(api.setRerere(on)), on ? tr('Konfliktlösungen werden gemerkt (git rerere)') : tr('git rerere ausgeschaltet'))
  const saveIdentity = () => act(() => unwrap(api.setGitIdentity(name, email)), tr('Git-Identität gespeichert'))

  const saveKey = (k: string) =>
    act(
      async () => {
        await unwrap(api.setAiKey(k))
        aiKey = ''
      },
      k ? tr('API-Schlüssel gespeichert') : tr('API-Schlüssel entfernt')
    )

  const saveToken = (t: string) =>
    act(
      async () => {
        await unwrap(api.setGithubToken(t))
        ghToken = ''
        onGithubChanged()
      },
      t ? tr('GitHub-Token gespeichert') : tr('GitHub-Token entfernt')
    )

  const signingChanged = $derived(!!s && JSON.stringify(signing) !== JSON.stringify(s.signing))
  const saveSigning = () => act(() => unwrap(api.setSigning($state.snapshot(signing))), tr('Signier-Einstellungen gespeichert'))
  const toolsChanged = $derived(!!s && JSON.stringify(tools) !== JSON.stringify(s.tools))
  const saveTools = () => act(() => unwrap(api.setTools($state.snapshot(tools))), tr('Werkzeuge gespeichert'))

  const isMac = api.platform === 'darwin'
  const isWin = api.platform === 'win32'
  const EDITORS: { id: EditorChoice; label: string }[] = $derived([
    { id: 'vscode', label: tr('Visual Studio Code') },
    { id: 'cursor', label: tr('Cursor') },
    { id: 'zed', label: tr('Zed') },
    { id: 'sublime', label: tr('Sublime Text') },
    { id: 'webstorm', label: tr('WebStorm') },
    { id: 'idea', label: tr('IntelliJ IDEA') },
    { id: 'system', label: tr('Standard-App des Systems') },
    { id: 'custom', label: tr('Eigener Befehl…') }
  ])
  const TERMINALS: { id: TerminalChoice; label: string }[] = $derived(
    isMac
      ? [
          { id: 'terminal', label: tr('Terminal') },
          { id: 'iterm', label: tr('iTerm') },
          { id: 'warp', label: tr('Warp') },
          { id: 'ghostty', label: tr('Ghostty') },
          { id: 'custom', label: tr('Eigener Befehl…') }
        ]
      : isWin
        ? [
            { id: 'auto', label: tr('Windows Terminal') },
            { id: 'powershell', label: tr('PowerShell') },
            { id: 'cmd', label: tr('Eingabeaufforderung') },
            { id: 'custom', label: tr('Eigener Befehl…') }
          ]
        : [
            { id: 'auto', label: tr('Automatisch') },
            { id: 'custom', label: tr('Eigener Befehl…') }
          ]
  )
  const ACCENT_LABEL: Record<Accent, string> = $derived({
    blue: tr('Blau'),
    purple: tr('Lila'),
    pink: tr('Pink'),
    red: tr('Rot'),
    orange: tr('Orange'),
    green: tr('Grün'),
    teal: tr('Türkis'),
    graphite: tr('Graphit')
  })
  /** swatch colors, independent of the current theme */
  const SWATCH: Record<Accent, string> = {
    blue: '#3b82f6',
    purple: '#8b5cf6',
    pink: '#e2559a',
    red: '#e04652',
    orange: '#e9773d',
    green: '#2ea36b',
    teal: '#1fa6bb',
    graphite: '#7b8494'
  }
  const LANGS: { id: Language; label: string }[] = $derived([
    { id: 'de', label: tr('Deutsch') },
    { id: 'en', label: tr('English') }
  ])
  const PULL: { id: PullPref; label: string }[] = $derived([
    { id: 'ff', label: tr('Nur Fast-Forward') },
    { id: 'rebase', label: tr('Rebase') },
    { id: 'merge', label: tr('Merge') }
  ])

  const CHANNELS: { id: UpdateChannel; label: string }[] = $derived([
    { id: 'stable', label: tr('Stabil') },
    { id: 'beta', label: tr('Beta') }
  ])
  const setChannel = (c: UpdateChannel) =>
    act(() => unwrap(api.setUpdateChannel(c)), c === 'beta' ? tr('Update-Kanal: Beta') : tr('Update-Kanal: Stabil'))

  /** result of the last manual update check, shown next to the button */
  let updateStatus = $state('')
  let checking = $state(false)
  async function checkUpdates() {
    checking = true
    updateStatus = tr('Suche nach Updates…')
    try {
      const r = await unwrap(api.checkForUpdates())
      updateStatus =
        r.status === 'available'
          ? tr('Version {version} gefunden – wird geladen und beim Beenden installiert.', { version: r.version ?? '?' })
          : r.status === 'none'
            ? tr('Gitwerk ist aktuell.')
            : tr('Diese Version kann sich nicht selbst aktualisieren (Entwicklungs- oder lokaler Build).')
    } catch (e) {
      updateStatus = tr('Update-Suche fehlgeschlagen: {error}', { error: (e as Error).message })
    } finally {
      checking = false
    }
  }

  const MODES: ThemeMode[] = ['system', 'light', 'dark']
  const GH_SOURCE = $derived({
    stored: tr('In Gitwerk gespeichert'),
    gh: tr('Von der GitHub CLI („gh auth token“)'),
    none: tr('Kein Token')
  } as const)
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal settings" onmousedown={(e) => e.stopPropagation()}>
    <nav class="st-nav">
      <h2>{tr('Einstellungen')}</h2>
      {#each SECTIONS as sec (sec.id)}
        <button class="st-tab" class:on={active === sec.id} onclick={() => (active = sec.id)}>{sec.label}</button>
      {/each}
    </nav>

    <div class="st-body">
      {#if active === 'general'}
        <h3>{tr('Erscheinungsbild')}</h3>
        <div class="seg">
          {#each MODES as m (m)}
            <button class:on={theme.mode === m} onclick={() => setTheme(m)}>{THEME_LABEL[m]}</button>
          {/each}
        </div>

        <h3>{tr('Akzentfarbe')}</h3>
        <div class="accent-dots">
          {#each ACCENTS as a (a)}
            <button
              class="accent-dot"
              class:on={prefs.accent === a}
              style:background={SWATCH[a]}
              title={ACCENT_LABEL[a]}
              aria-label={ACCENT_LABEL[a]}
              onclick={() => setPref('accent', a)}
            ></button>
          {/each}
        </div>

        <h3>{tr('Zeilenhöhe')}</h3>
        <div class="seg">
          <button class:on={prefs.density === 'comfortable'} onclick={() => setPref('density', 'comfortable')}>{tr('Normal')}</button>
          <button class:on={prefs.density === 'compact'} onclick={() => setPref('density', 'compact')}>{tr('Kompakt')}</button>
        </div>

        <h3>{tr('Textgröße')}</h3>
        <div class="st-row">
          <button class="btn small" disabled={busy || zoomPct <= 70} onclick={() => setZoom((s?.zoom ?? 1) - 0.1)}>A−</button>
          <span class="st-val">{zoomPct} %</span>
          <button class="btn small" disabled={busy || zoomPct >= 200} onclick={() => setZoom((s?.zoom ?? 1) + 0.1)}>A+</button>
          <button class="btn small" disabled={busy || zoomPct === 100} onclick={() => setZoom(1)}>{tr('Zurücksetzen')}</button>
          <span class="dim st-hint">{tr('auch mit ⌘+ / ⌘− / ⌘0')}</span>
        </div>

        <h3>{tr('Sprache')}</h3>
        <div class="seg">
          {#each LANGS as l (l.id)}
            <button class:on={lang.value === l.id} onclick={() => setLanguage(l.id)}>{l.label}</button>
          {/each}
        </div>

        <h3>{tr('Pull')}</h3>
        <div class="st-row">
          <span>{tr('Wenn Branches auseinanderlaufen')}</span>
          <select class="btn small" value={prefs.pullMode} onchange={(e) => setPref('pullMode', e.currentTarget.value as PullPref)}>
            {#each PULL as m (m.id)}<option value={m.id}>{m.label}</option>{/each}
          </select>
        </div>
        <p class="dim st-hint">{tr('Rebase und Merge legen lokale Änderungen währenddessen beiseite (autostash).')}</p>

        <h3>{tr('Lokale Checks')}</h3>
        <label class="st-check"
          ><input type="checkbox" checked={prefs.checksBeforePush} onchange={(e) => setPref('checksBeforePush', e.currentTarget.checked)} />
          {tr('Vor jedem Push die lokalen Checks ausführen (.gitwerk/checks.json)')}</label
        >
        <p class="dim st-hint">{tr('Schlägt ein Check fehl, fragt Gitwerk, ob trotzdem gepusht werden soll.')}</p>

        <h3>{tr('Benachrichtigungen')}</h3>
        <label class="st-check"
          ><input type="checkbox" checked={prefs.notify} onchange={(e) => setPref('notify', e.currentTarget.checked)} />
          {tr('Systemhinweis bei neuen Commits und fertiger CI, wenn Gitwerk im Hintergrund ist')}</label
        >

        <h3>{tr('Automatischer Fetch')}</h3>
        <label class="st-check"
          ><input type="checkbox" checked={prefs.autoFetch} onchange={(e) => setPref('autoFetch', e.currentTarget.checked)} />
          {tr('Remotes im Hintergrund abrufen')}</label
        >
        <div class="st-row">
          <span>{tr('Intervall')}</span>
          <select
            class="btn small"
            disabled={!prefs.autoFetch}
            value={prefs.fetchMinutes}
            onchange={(e) => setPref('fetchMinutes', Number(e.currentTarget.value))}
          >
            {#each FETCH_MINUTES as n (n)}<option value={n}>{every(n)}</option>{/each}
          </select>
        </div>

        <h3>{tr('Updates')}</h3>
        <div class="seg">
          {#each CHANNELS as c (c.id)}
            <button class:on={s?.updateChannel === c.id} disabled={busy || !s} onclick={() => setChannel(c.id)}>{c.label}</button>
          {/each}
        </div>
        <p class="dim st-hint">
          {tr('Beta bekommt auch Vorabversionen (Prereleases auf GitHub). Sie sind früher dran, aber weniger erprobt.')}
        </p>
        <div class="st-row">
          <button class="btn small" disabled={checking} onclick={checkUpdates}>{tr('Jetzt nach Updates suchen')}</button>
          {#if s}<span class="dim st-hint">{tr('Installiert: {version}', { version: s.version })}</span>{/if}
        </div>
        {#if updateStatus}<div class="st-status">{updateStatus}</div>{/if}
      {:else if active === 'diff'}
        <h3>{tr('Schriftgröße')}</h3>
        <div class="st-row">
          <button class="btn small" disabled={prefs.diffSize <= DIFF_SIZE_MIN} onclick={() => changeDiffSize(-1)}>A−</button>
          <span class="st-val">{prefs.diffSize} px</span>
          <button class="btn small" disabled={prefs.diffSize >= DIFF_SIZE_MAX} onclick={() => changeDiffSize(1)}>A+</button>
        </div>

        <h3>{tr('Ansicht')}</h3>
        <div class="seg">
          <button class:on={!prefs.diffSplit} onclick={() => setPref('diffSplit', false)}>{tr('☰ Untereinander')}</button>
          <button class:on={prefs.diffSplit} onclick={() => setPref('diffSplit', true)}>{tr('▥ Nebeneinander')}</button>
        </div>

        <h3>{tr('Hervorhebung')}</h3>
        <label class="st-check"
          ><input type="checkbox" checked={prefs.wordDiff} onchange={(e) => setPref('wordDiff', e.currentTarget.checked)} />
          {tr('Geänderte Wörter innerhalb einer Zeile markieren')}</label
        >
      {:else if active === 'git'}
        <h3>{tr('Name und E-Mail für Commits')}</h3>
        <p class="dim st-hint">{tr('Gilt für alle Repositories (globale Git-Einstellung). Ein Repository kann eigene Werte haben.')}</p>
        {#if s && (!s.identity.name || !s.identity.email)}
          <p class="st-warn">{tr('Noch nicht vollständig eingerichtet – ohne Name und E-Mail kann Git nicht committen.')}</p>
        {/if}
        <label class="st-field">{tr('Name')} <input class="input" bind:value={name} placeholder={tr('Vorname Nachname')} /></label>
        <label class="st-field">{tr('E-Mail')} <input class="input" type="email" bind:value={email} placeholder="name@beispiel.de" /></label
        >
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !identityChanged || !name.trim() || !email.trim()} onclick={saveIdentity}
            >{tr('Speichern')}</button
          >
        </div>

        <h3>{tr('Konflikte')}</h3>
        <label class="st-check">
          <input type="checkbox" checked={!!s?.rerere} disabled={busy || !s} onchange={(e) => setRerere(e.currentTarget.checked)} />
          {tr('Konfliktlösungen merken und wiederverwenden (git rerere)')}
        </label>
        <p class="dim st-hint">
          {tr(
            'Git merkt sich, wie du einen Konflikt gelöst hast, und wendet die Lösung beim nächsten gleichen Konflikt selbst an – etwa wenn du einen Branch erneut rebast. Gitwerk zeigt solche Dateien zum Prüfen an. Gilt für alle Repositories (globale Git-Einstellung).'
          )}
        </p>
      {:else if active === 'signing'}
        <h3>{tr('Commits signieren')}</h3>
        <p class="dim st-hint">
          {tr('Signierte Commits beweisen, dass sie von dir stammen. Gilt für alle Repositories (globale Git-Einstellung).')}
        </p>
        <label class="st-check"><input type="checkbox" bind:checked={signing.commits} /> {tr('Commits signieren (commit.gpgsign)')}</label>
        <label class="st-check"><input type="checkbox" bind:checked={signing.tags} /> {tr('Annotierte Tags signieren (tag.gpgsign)')}</label
        >
        <h3>{tr('Format')}</h3>
        <div class="seg">
          <button class:on={signing.format === 'openpgp'} onclick={() => (signing.format = 'openpgp')}>{tr('GPG')}</button>
          <button class:on={signing.format === 'ssh'} onclick={() => (signing.format = 'ssh')}>{tr('SSH')}</button>
          <button class:on={signing.format === 'x509'} onclick={() => (signing.format = 'x509')}>X.509</button>
        </div>
        <label class="st-field">
          {signing.format === 'ssh' ? tr('Öffentlicher SSH-Schlüssel (Pfad)') : tr('Schlüssel-ID')}
          <input
            class="input mono"
            bind:value={signing.key}
            placeholder={signing.format === 'ssh' ? '~/.ssh/id_ed25519.pub' : tr('leer = Standardschlüssel für deine E-Mail')}
          />
        </label>
        {#if signing.format === 'openpgp'}
          <p class="dim st-hint">
            {tr('Die Schlüssel-ID zeigt')} <code>{tr('gpg --list-secret-keys --keyid-format=long')}</code>{tr(
              '. GnuPG muss installiert sein.'
            )}
          </p>
        {:else if signing.format === 'ssh'}
          <p class="dim st-hint">
            {tr('Damit Gitwerk SSH-Signaturen prüfen kann, braucht Git eine Datei mit erlaubten Signierern (gpg.ssh.allowedSignersFile).')}
          </p>
        {/if}
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !signingChanged} onclick={saveSigning}>{tr('Speichern')}</button>
        </div>
      {:else if active === 'tools'}
        <h3>{tr('Editor')}</h3>
        <p class="dim st-hint">{tr('Für „Im Editor öffnen“ bei Dateien und Repositories.')}</p>
        <select class="btn" bind:value={tools.editor} aria-label={tr('Editor')}>
          {#each EDITORS as e (e.id)}<option value={e.id}>{e.label}</option>{/each}
        </select>
        {#if tools.editor === 'custom'}
          <label class="st-field"
            >{tr('Befehl')}
            <input class="input mono" bind:value={tools.editorCommand} placeholder={tr('z. B. nvim-qt oder /usr/local/bin/mate')} /></label
          >
          <p class="dim st-hint">{tr('Der Pfad der Datei wird angehängt.')}</p>
        {/if}
        <h3>{tr('Terminal')}</h3>
        <select class="btn" bind:value={tools.terminal} aria-label={tr('Terminal')}>
          {#each TERMINALS as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
        </select>
        {#if tools.terminal === 'custom'}
          <label class="st-field"
            >{tr('Befehl')} <input class="input mono" bind:value={tools.terminalCommand} placeholder={tr('z. B. kitty')} /></label
          >
          <p class="dim st-hint">{tr('Startet im Ordner des Repositorys.')}</p>
        {/if}
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !toolsChanged} onclick={saveTools}>{tr('Speichern')}</button>
        </div>
      {:else if active === 'ai'}
        <h3>{tr('Anthropic-API-Schlüssel')}</h3>
        <p class="dim st-hint">
          {tr(
            'Für KI-Commit-Nachrichten, Aufteilen, Konfliktvorschläge und Zusammenfassungen. Wird verschlüsselt im Schlüsselbund gespeichert.'
          )}
        </p>
        <div class="st-status" class:ok={s?.aiKey}>{s ? (s.aiKey ? tr('● Schlüssel gespeichert') : tr('○ Kein Schlüssel')) : '…'}</div>
        <label class="st-field"
          >{tr('Neuer Schlüssel')}
          <input class="input" type="password" bind:value={aiKey} placeholder={tr('sk-ant-…')} autocomplete="off" /></label
        >
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !aiKey.trim()} onclick={() => saveKey(aiKey.trim())}>{tr('Speichern')}</button
          >
          {#if s?.aiKey}<button class="btn small danger" disabled={busy} onclick={() => saveKey('')}>{tr('Entfernen')}</button>{/if}
        </div>
      {:else if active === 'github'}
        <h3>{tr('GitHub-Token')}</h3>
        <p class="dim st-hint">
          {tr(
            'Für Pull Requests und CI-Status, auch bei privaten Repositories. Ohne eigenen Token nutzt Gitwerk die angemeldete GitHub CLI.'
          )}
        </p>
        <div class="st-status" class:ok={s && s.githubToken !== 'none'}>
          {s ? `${s.githubToken === 'none' ? '○' : '●'} ${GH_SOURCE[s.githubToken]}` : '…'}
        </div>
        <label class="st-field"
          >{tr('Neuer Token')}
          <input class="input" type="password" bind:value={ghToken} placeholder={tr('github_pat_…')} autocomplete="off" /></label
        >
        <div class="st-row">
          <button class="btn primary small" disabled={busy || !ghToken.trim()} onclick={() => saveToken(ghToken.trim())}
            >{tr('Speichern')}</button
          >
          {#if s?.githubToken === 'stored'}<button class="btn small danger" disabled={busy} onclick={() => saveToken('')}
              >{tr('Entfernen')}</button
            >{/if}
        </div>
      {/if}

      <div class="spacer"></div>
      <div class="st-row st-foot">
        <span class="spacer"></span>
        <button class="btn" onclick={onClose}>{tr('Fertig')}</button>
      </div>
    </div>
  </div>
</div>
