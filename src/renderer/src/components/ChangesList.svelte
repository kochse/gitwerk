<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { FileChange, StatusInfo } from '../../../shared/types'
  import type { FileKey } from './types'
  import FileRow from './FileRow.svelte'
  import { langFor, tokenize } from '../highlight'

  interface Bucket {
    id: string
    name: string
    paths: string[]
  }

  interface Props {
    repoPath?: string
    status: StatusInfo
    selected: FileKey | null
    onSelect: (f: FileChange, staged: boolean) => void
    onStage: (paths: string[]) => void
    onUnstage: (paths: string[]) => void
    onDiscard: (f: FileChange) => void
    conflict: string | null
    onOpenConflict: (path: string) => void
    onResolve: (path: string, side: 'ours' | 'theirs') => void
    onFileMenu: (f: FileChange, staged: boolean, e: MouseEvent) => void
    /** asks Claude to split all changes into commits */
    onSplit: () => void
    splitting: boolean
    /** offered in the empty state when there are unpushed commits */
    onPush?: () => void
    /** diff of a file, for the preview while hovering it */
    loadPreview?: (f: FileChange, staged: boolean) => Promise<string>
    /** commits only the paths of one bucket, optionally creating a new branch first */
    onCommitBucket?: (paths: string[], message: string, newBranch?: string) => void
  }
  let {
    repoPath = '',
    status,
    selected,
    onSelect,
    onStage,
    onUnstage,
    onDiscard,
    conflict,
    onOpenConflict,
    onResolve,
    onFileMenu,
    onSplit,
    splitting,
    onPush,
    loadPreview,
    onCommitBucket
  }: Props = $props()

  // Preview: the first changes of the file under the mouse, after a short pause
  type PeekLine = { kind: 'add' | 'del' | 'ctx'; text: string }
  let peek = $state.raw<{ path: string; line: number; lines: PeekLine[]; lang: string | null } | null>(null)
  /**
   * Where the preview floats (fixed, next to the hovered row). It must not take space in
   * the list: when the list is scrolled to the end, a preview in the flow changed its
   * height, the rows moved under the mouse and the preview jumped between files.
   */
  let peekPos = $state.raw<{ left: number; width: number; top?: number; bottom?: number }>({ left: 0, width: 0 })
  let peekTimer: ReturnType<typeof setTimeout> | undefined
  let peekSeq = 0
  function hover(f: FileChange, staged: boolean, inside: boolean, el: HTMLElement) {
    clearTimeout(peekTimer)
    const seq = ++peekSeq
    if (!inside || !loadPreview) {
      peekTimer = setTimeout(() => seq === peekSeq && (peek = null), 250)
      return
    }
    peekTimer = setTimeout(async () => {
      const text = await loadPreview(f, staged).catch(() => '')
      if (seq !== peekSeq || !el.isConnected) return
      const next = firstChanges(f.path, text)
      if (next) peekPos = placePeek(el.getBoundingClientRect(), next.lines.length)
      peek = next
    }, 350)
  }
  /** below the row, or above it when there is not enough room below */
  function placePeek(r: DOMRect, lines: number) {
    const height = 34 + lines * 19
    const pos = { left: r.left, width: Math.max(r.width, 280) }
    return r.bottom + 4 + height <= window.innerHeight ? { ...pos, top: r.bottom + 4 } : { ...pos, bottom: window.innerHeight - r.top + 4 }
  }
  /** first hunk, trimmed to the lines around the first changes */
  function firstChanges(path: string, diff: string) {
    const lines = diff.split('\n')
    const at = lines.findIndex((l) => l.startsWith('@@'))
    if (at === -1) return null
    const start = Number(/\+(\d+)/.exec(lines[at])?.[1] ?? 1)
    const out: PeekLine[] = []
    let firstChange = -1
    for (const l of lines.slice(at + 1)) {
      if (l.startsWith('@@') || l.startsWith('diff ')) break
      if (l === '' || l.startsWith('\\')) continue
      const kind = l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : 'ctx'
      if (kind !== 'ctx' && firstChange === -1) firstChange = out.length
      out.push({ kind, text: l.slice(1) })
    }
    if (firstChange === -1) return null
    const from = Math.max(0, firstChange - 2)
    const ctxBefore = out.slice(0, from).filter((l) => l.kind !== 'del').length
    return { path, line: start + ctxBefore, lines: out.slice(from, from + 9), lang: langFor(path) }
  }

  const isSel = (f: FileChange, staged: boolean) => selected?.kind === 'working' && selected.staged === staged && selected.path === f.path
  const total = $derived(status.staged.length + status.unstaged.length + status.conflicted.length)

  // ---- Change Buckets (Virtual Lanes) ---------------------------------------
  let bucketMode = $state(false)
  let buckets = $state<Bucket[]>([])
  let newBucketName = $state('')
  let bucketMsgs = $state<Record<string, string>>({})
  let bucketBranches = $state<Record<string, string>>({})
  let dragPath = $state<string | null>(null)
  let dragOverBucket = $state<string | null>(null)

  const storageKey = $derived(repoPath ? `gitwerk:buckets:${repoPath}` : '')

  $effect(() => {
    const key = storageKey
    if (!key) {
      buckets = []
      return
    }
    try {
      const raw = localStorage.getItem(key)
      const parsed = raw ? JSON.parse(raw) : null
      buckets = Array.isArray(parsed) ? parsed : []
    } catch {
      buckets = []
    }
  })

  function persist(next: Bucket[]) {
    buckets = next
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(next))
      } catch {
        // ignore storage quota errors
      }
    }
  }

  // Unique working-tree files (staged + unstaged deduplicated by path)
  const allFiles = $derived.by(() => {
    const map = new Map<string, { f: FileChange; staged: boolean }>()
    for (const f of status.unstaged) map.set(f.path, { f, staged: false })
    for (const f of status.staged) if (!map.has(f.path)) map.set(f.path, { f, staged: true })
    return [...map.values()]
  })
  const livePaths = $derived(new Set(allFiles.map((x) => x.f.path)))
  const assignedPaths = $derived(new Set(buckets.flatMap((b) => b.paths.filter((p) => livePaths.has(p)))))
  const unassignedFiles = $derived(allFiles.filter((x) => !assignedPaths.has(x.f.path)))

  function addBucket() {
    const name = newBucketName.trim()
    if (!name) return
    persist([...buckets, { id: Date.now().toString(36), name, paths: [] }])
    newBucketName = ''
  }

  function removeBucket(id: string) {
    persist(buckets.filter((b) => b.id !== id))
  }

  function moveFileToBucket(path: string, targetId: string | null) {
    const next = buckets.map((b) => ({
      ...b,
      paths: b.paths.filter((p) => p !== path)
    }))
    if (targetId) {
      const target = next.find((b) => b.id === targetId)
      if (target) target.paths.push(path)
    }
    persist(next)
  }

  function commitBucket(b: Bucket, asBranch: boolean) {
    if (!onCommitBucket) return
    const paths = b.paths.filter((p) => livePaths.has(p))
    const msg = (bucketMsgs[b.id] ?? '').trim() || b.name
    const branch = asBranch
      ? (bucketBranches[b.id] ?? '').trim() || `bucket/${b.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`
      : undefined
    if (!paths.length) return
    onCommitBucket(paths, msg, branch)
    bucketMsgs = { ...bucketMsgs, [b.id]: '' }
    bucketBranches = { ...bucketBranches, [b.id]: '' }
  }
</script>

<div class="files">
  {#if total > 0 && !status.operation}
    <div class="mode-strip">
      <button class="btn small" class:on={!bucketMode} onclick={() => (bucketMode = false)}>{tr('☰ Standard')}</button>
      <button
        class="btn small"
        class:on={bucketMode}
        onclick={() => (bucketMode = true)}
        title={tr('Änderungen parallel in Entwurfs-Buckets gruppieren und getrennt committen oder als Branch abspalten')}
      >
        {tr('◫ Buckets')}
        {#if buckets.length > 0}({buckets.length}){/if}
      </button>
      <span class="spacer"></span>
      {#if status.staged.length + status.unstaged.length > 1}
        <button
          class="btn small ai"
          disabled={splitting}
          onclick={onSplit}
          title={tr('Claude schlägt vor, wie sich alle Änderungen auf mehrere sinnvolle Commits verteilen')}
        >
          {#if splitting}<span class="spin"></span>{:else}{tr('✨ KI-Split')}{/if}
        </button>
      {/if}
    </div>
  {/if}

  {#if status.conflicted.length > 0}
    <div class="sec">{tr('Konflikte ({n})', { n: status.conflicted.length })}</div>
    {#each status.conflicted as p (p)}
      <FileRow f={{ path: p, code: 'U' }} on={conflict === p} onclick={() => onOpenConflict(p)}>
        <button
          class="iconbtn"
          title={tr('Unsere Version übernehmen (aktueller Branch)')}
          onclick={(e) => {
            e.stopPropagation()
            onResolve(p, 'ours')
          }}>{tr('unsere')}</button
        >
        <button
          class="iconbtn"
          title={tr('Deren Version übernehmen (eingehender Branch)')}
          onclick={(e) => {
            e.stopPropagation()
            onResolve(p, 'theirs')
          }}>{tr('deren')}</button
        >
        <button
          class="iconbtn"
          title={tr('Als gelöst markieren (Datei wie sie ist stagen)')}
          onclick={(e) => {
            e.stopPropagation()
            onStage([p])
          }}>✓</button
        >
      </FileRow>
    {/each}
  {/if}

  {#if bucketMode && !status.operation}
    <div class="bucket-create">
      <input
        class="input"
        bind:value={newBucketName}
        placeholder={tr('Neuer Bucket (z. B. Bugfix, Refactor)…')}
        onkeydown={(e) => e.key === 'Enter' && addBucket()}
      />
      <button class="btn small primary" disabled={!newBucketName.trim()} onclick={addBucket}>＋</button>
    </div>

    {#each buckets as b (b.id)}
      {@const filesInBucket = allFiles.filter((x) => b.paths.includes(x.f.path))}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="bucket-card"
        class:drop-over={dragOverBucket === b.id}
        ondragover={(e) => {
          e.preventDefault()
          dragOverBucket = b.id
        }}
        ondragleave={() => {
          if (dragOverBucket === b.id) dragOverBucket = null
        }}
        ondrop={(e) => {
          e.preventDefault()
          dragOverBucket = null
          if (dragPath) moveFileToBucket(dragPath, b.id)
          dragPath = null
        }}
      >
        <div class="bucket-head">
          <b>◫ {b.name}</b>
          <span class="dim">({filesInBucket.length})</span>
          <span class="spacer"></span>
          <button class="iconbtn" title={tr('Bucket entfernen')} onclick={() => removeBucket(b.id)}>✕</button>
        </div>
        {#if filesInBucket.length === 0}
          <div class="bucket-empty dim">{tr('Dateien hierher ziehen')}</div>
        {:else}
          {#each filesInBucket as item (item.f.path)}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              draggable="true"
              ondragstart={() => (dragPath = item.f.path)}
              ondragend={() => ((dragPath = null), (dragOverBucket = null))}
            >
              <FileRow
                f={item.f}
                on={isSel(item.f, item.staged)}
                onclick={() => onSelect(item.f, item.staged)}
                oncontext={(e) => onFileMenu(item.f, item.staged, e)}
              >
                <button
                  class="iconbtn"
                  title={tr('Aus Bucket entfernen')}
                  onclick={(e) => {
                    e.stopPropagation()
                    moveFileToBucket(item.f.path, null)
                  }}>↩</button
                >
              </FileRow>
            </div>
          {/each}
          {#if onCommitBucket}
            <div class="bucket-actions">
              <input
                class="input"
                value={bucketMsgs[b.id] ?? ''}
                oninput={(e) => (bucketMsgs = { ...bucketMsgs, [b.id]: (e.target as HTMLInputElement).value })}
                placeholder={tr('Commit-Nachricht (Standard: {name})', { name: b.name })}
              />
              <div class="bucket-btn-row">
                <button class="btn small primary" onclick={() => commitBucket(b, false)}>{tr('Bucket committen')}</button>
                <input
                  class="input bucket-br"
                  value={bucketBranches[b.id] ?? ''}
                  oninput={(e) => (bucketBranches = { ...bucketBranches, [b.id]: (e.target as HTMLInputElement).value })}
                  placeholder={tr('Branch-Name…')}
                />
                <button
                  class="btn small"
                  onclick={() => commitBucket(b, true)}
                  title={tr('Diesen Bucket als eigenen Branch abspalten und committen')}
                >
                  {tr('⑂ Als Branch')}
                </button>
              </div>
            </div>
          {/if}
        {/if}
      </div>
    {/each}

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="bucket-card unassigned"
      class:drop-over={dragOverBucket === '__none__'}
      ondragover={(e) => {
        e.preventDefault()
        dragOverBucket = '__none__'
      }}
      ondragleave={() => {
        if (dragOverBucket === '__none__') dragOverBucket = null
      }}
      ondrop={(e) => {
        e.preventDefault()
        dragOverBucket = null
        if (dragPath) moveFileToBucket(dragPath, null)
        dragPath = null
      }}
    >
      <div class="bucket-head">
        <span class="dim">{tr('Nicht zugeordnet ({n})', { n: unassignedFiles.length })}</span>
      </div>
      {#each unassignedFiles as item (item.f.path)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div draggable="true" ondragstart={() => (dragPath = item.f.path)} ondragend={() => ((dragPath = null), (dragOverBucket = null))}>
          <FileRow
            f={item.f}
            on={isSel(item.f, item.staged)}
            onclick={() => onSelect(item.f, item.staged)}
            oncontext={(e) => onFileMenu(item.f, item.staged, e)}
          >
            {#if buckets.length > 0}
              <select
                class="bucket-pick"
                value=""
                onclick={(e) => e.stopPropagation()}
                onchange={(e) => {
                  const id = (e.target as HTMLSelectElement).value
                  if (id) moveFileToBucket(item.f.path, id)
                }}
              >
                <option value="">→ Bucket</option>
                {#each buckets as b (b.id)}
                  <option value={b.id}>{b.name}</option>
                {/each}
              </select>
            {/if}
          </FileRow>
        </div>
      {/each}
    </div>
  {:else}
    <div class="sec">
      {tr('Gestaged · {n}', { n: status.staged.length })}
      {#if status.staged.length > 0}
        <button onclick={() => onUnstage(status.staged.map((f) => f.path))}>{tr('Alle entfernen')}</button>
      {/if}
    </div>
    {#if status.staged.length === 0 && status.unstaged.length > 0}
      <div class="stage-hint">
        {tr('Noch nichts gestaged. Datei anklicken zum Ansehen, Häkchen setzen zum Stagen – oder einzelne Zeilen im Diff.')}
      </div>
    {/if}
    {#each status.staged as f ('s' + f.path)}
      <FileRow
        {f}
        on={isSel(f, true)}
        onclick={() => onSelect(f, true)}
        oncontext={(e) => onFileMenu(f, true, e)}
        check={{ on: true, label: tr('Unstage'), toggle: () => onUnstage([f.path]) }}
        onhover={(i, el) => hover(f, true, i, el)}
      />
    {/each}

    <div class="sec">
      {tr('Nicht gestaged · {n}', { n: status.unstaged.length })}
      {#if status.unstaged.length > 0}
        <button onclick={() => onStage(status.unstaged.map((f) => f.path))}>{tr('Alle stagen')}</button>
      {/if}
    </div>
    {#each status.unstaged as f ('u' + f.path)}
      <FileRow
        {f}
        on={isSel(f, false)}
        onclick={() => onSelect(f, false)}
        oncontext={(e) => onFileMenu(f, false, e)}
        check={{ on: false, label: tr('Stage'), toggle: () => onStage([f.path]) }}
        onhover={(i, el) => hover(f, false, i, el)}
      >
        <button
          class="iconbtn"
          title={tr('Änderungen verwerfen')}
          onclick={(e) => {
            e.stopPropagation()
            onDiscard(f)
          }}>↺</button
        >
      </FileRow>
    {/each}
  {/if}

  {#if peek}
    <div
      class="peek"
      style:left="{peekPos.left}px"
      style:width="{peekPos.width}px"
      style:top={peekPos.top === undefined ? null : `${peekPos.top}px`}
      style:bottom={peekPos.bottom === undefined ? null : `${peekPos.bottom}px`}
    >
      <div class="peek-head"><span>{peek.path.split('/').pop()}</span><span class="dim">{tr('ab Zeile {n}', { n: peek.line })}</span></div>
      {#each peek.lines as l, i (i)}
        <div class="peek-line peek-{l.kind}">
          <span class="peek-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span
          >{#each tokenize(l.text, peek.lang) as t, j (j)}<span class={t.kind ? `sy-${t.kind}` : undefined}>{t.text}</span>{/each}
        </div>
      {/each}
    </div>
  {/if}

  {#if total === 0}
    <div class="clean-state">
      <div class="clean-ico">✓</div>
      <div class="clean-title">{tr('Arbeitsverzeichnis ist sauber ✓')}</div>
      {#if status.ahead > 0 && onPush}
        <p class="dim">
          {status.ahead === 1 ? tr('1 Commit ist noch nicht gepusht.') : tr('{n} Commits sind noch nicht gepusht.', { n: status.ahead })}
        </p>
        <button class="btn primary small" onclick={onPush}>{tr('⇡ Push')}</button>
      {:else if status.behind > 0}
        <p class="dim">{tr('Auf dem Remote gibt es {n} neue Commits.', { n: status.behind })}</p>
      {:else}
        <p class="dim">{tr('Änderungen an Dateien erscheinen hier automatisch.')}</p>
      {/if}
    </div>
  {/if}
</div>
