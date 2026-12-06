<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { NewCommit, WhatsNew } from '../../../shared/types'
  import { initials, personColor, relTime } from '../util'

  interface Props {
    news: WhatsNew
    /** commits shown in the history (others cannot be jumped to) */
    known: Set<string>
    onShow: (hash: string) => void
    onSummarize: () => void
    onSeen: () => void
  }
  let { news, known, onShow, onSummarize, onSeen }: Props = $props()

  let open = $state(false)

  const commitsOn = (n: number, branch: string) =>
    n === 1 ? tr('1 neuer Commit auf {branch}', { branch }) : tr('{n} neue Commits auf {branch}', { n, branch })
  const otherCount = $derived(news.others.reduce((n, o) => n + o.commits.length, 0))
  const parts = $derived(
    [
      news.onDefault.length ? commitsOn(news.onDefault.length, news.defaultBranch ?? '') : '',
      news.others.length === 1
        ? commitsOn(otherCount, news.others[0].branch)
        : otherCount
          ? tr('{n} Commits in {b} anderen Branches', { n: otherCount, b: news.others.length })
          : '',
      news.added.length === 1
        ? tr('neuer Branch {name}', { name: news.added[0] })
        : news.added.length
          ? tr('{n} neue Branches', { n: news.added.length })
          : '',
      news.removed.length === 1
        ? tr('Branch {name} gelöscht', { name: news.removed[0] })
        : news.removed.length
          ? tr('{n} gelöschte Branches', { n: news.removed.length })
          : ''
    ].filter(Boolean)
  )
  const SHOW = 8
</script>

{#snippet commitList(list: NewCommit[])}
  {#each list.slice(0, SHOW) as c (c.hash)}
    <button
      class="wn-commit"
      disabled={!known.has(c.hash)}
      title={known.has(c.hash) ? tr('Im Verlauf zeigen') : tr('Nicht im angezeigten Verlauf')}
      onclick={() => onShow(c.hash)}
    >
      <span class="mono dim">{c.hash.slice(0, 7)}</span>
      <span class="wn-subj">{c.subject}</span>
      <span class="dim">{c.author} · {relTime(c.date)}</span>
    </button>
  {/each}
  {#if list.length > SHOW}<div class="dim wn-more">{tr('… und {n} weitere', { n: list.length - SHOW })}</div>{/if}
{/snippet}

<div class="whatsnew" role="region" aria-label={tr('Neu seit deinem letzten Blick')}>
  <div class="wn-head">
    <button
      class="wn-toggle"
      onclick={() => (open = !open)}
      aria-expanded={open}
      title={open ? tr('Details ausblenden') : tr('Details zeigen')}
    >
      <span class="wn-dot"></span>
      <b>{tr('Neu seit deinem letzten Blick')}</b>
      <span class="dim">({relTime(news.since)})</span>
      <span class="wn-sum">{parts.join(' · ')}</span>
      <span class="dim">{open ? '▾' : '▸'}</span>
    </button>
    <span class="wn-authors">
      {#each news.byAuthor.slice(0, 5) as a (a.email || a.author)}
        <span
          class="avatar"
          style:background="var(--lane{personColor(a.email || a.author)})"
          title={tr('{author}: {n} Commits ({branches})', { author: a.author, n: a.count, branches: a.branches.join(', ') })}
          >{initials(a.author)}</span
        >
      {/each}
    </span>
    {#if news.hashes.length}
      <button class="btn small ai" onclick={onSummarize}>{tr('✨ Mit Claude zusammenfassen')}</button>
    {/if}
    <button class="btn small" onclick={onSeen} title={tr('Markierung zurücksetzen')}>{tr('Gesehen')}</button>
  </div>

  {#if open}
    <div class="wn-body">
      {#if news.byAuthor.length}
        <div class="wn-sec">
          <div class="wn-title">{tr('Nach Autor')}</div>
          {#each news.byAuthor as a (a.email || a.author)}
            <div class="wn-author">
              <span class="avatar" style:background="var(--lane{personColor(a.email || a.author)})">{initials(a.author)}</span>
              <b>{a.author}</b>
              <span class="dim">{tr('{n} Commits', { n: a.count })} · {a.branches.join(', ')}</span>
            </div>
          {/each}
        </div>
      {/if}
      {#if news.onDefault.length}
        <div class="wn-sec">
          <div class="wn-title">{tr('Neu auf {branch}', { branch: news.defaultBranch ?? '' })}</div>
          {@render commitList(news.onDefault)}
        </div>
      {/if}
      {#each news.others as o (o.branch)}
        <div class="wn-sec">
          <div class="wn-title">⎇ {o.branch}</div>
          {@render commitList(o.commits)}
        </div>
      {/each}
      {#if news.added.length || news.removed.length}
        <div class="wn-sec">
          <div class="wn-title">{tr('Branches')}</div>
          {#each news.added as b (b)}<div class="wn-branch"><span class="wn-plus">＋</span> {b}</div>{/each}
          {#each news.removed as b (b)}<div class="wn-branch dim"><span class="wn-minus">－</span> <s>{b}</s></div>{/each}
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .whatsnew {
    border-bottom: 1px solid var(--line);
    background: var(--acc-bg);
    font-size: 12px;
    flex: none;
    max-height: 45%;
    display: flex;
    flex-direction: column;
  }
  .wn-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    min-width: 0;
  }
  .wn-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    background: none;
    border: 0;
    color: var(--text);
    padding: 0;
    text-align: left;
    cursor: pointer;
  }
  .wn-sum {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
    color: var(--acc-soft-fg);
  }
  .wn-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--acc);
    flex: none;
  }
  .wn-authors {
    display: flex;
    gap: 2px;
    flex: none;
  }
  .avatar {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    color: #fff;
    font-size: 9px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
  }
  .wn-body {
    overflow: auto;
    padding: 0 10px 8px 23px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .wn-title {
    color: var(--dim);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-bottom: 2px;
  }
  .wn-author,
  .wn-branch {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 1px 0;
  }
  .wn-commit {
    display: grid;
    grid-template-columns: 60px minmax(0, 1fr) auto;
    gap: 8px;
    width: 100%;
    background: none;
    border: 0;
    color: var(--text);
    padding: 2px 4px;
    border-radius: 4px;
    text-align: left;
    font-size: 12px;
  }
  .wn-commit:not(:disabled):hover {
    background: var(--hover);
  }
  .wn-commit:disabled {
    opacity: 0.7;
  }
  .wn-subj {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wn-more {
    padding-left: 4px;
  }
  .wn-plus {
    color: var(--green);
  }
  .wn-minus {
    color: var(--red);
  }
</style>
