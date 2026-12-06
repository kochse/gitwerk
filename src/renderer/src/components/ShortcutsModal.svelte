<script lang="ts">
  import { tr } from '../i18n.svelte'

  let { isMac, onClose }: { isMac: boolean; onClose: () => void } = $props()

  const mod = $derived(isMac ? '⌘' : tr('Strg'))
  const alt = $derived(isMac ? '⌥' : 'Alt')
  const groups = $derived([
    {
      title: tr('Allgemein'),
      keys: [
        [[mod, 'K'], tr('Befehlspalette')],
        [[mod, ','], tr('Einstellungen')],
        [[mod, 'Z'], tr('Letzte Git-Aktion rückgängig machen')],
        [[mod, 'B'], tr('Linkes Panel ein-/ausblenden')],
        [[alt, mod, 'B'], tr('Rechtes Panel ein-/ausblenden')],
        [[mod, '+ / −'], tr('Text größer / kleiner')],
        [['?'], tr('Diese Übersicht')]
      ]
    },
    {
      title: tr('Verlauf und Dateien'),
      keys: [
        [['↑', '↓'], tr('Vorheriger / nächster Commit bzw. Datei')],
        [['j', 'k'], tr('Wie ↓ / ↑')],
        [['Enter'], tr('Erste Datei des Commits öffnen')],
        [['S'], tr('Ausgewählte Datei stagen oder unstagen')],
        [[mod, tr('Klick')], tr('Commit zur Auswahl hinzufügen')],
        [['⇧', tr('Klick')], tr('Bereich von Commits auswählen')],
        [['Esc'], tr('Diff schließen, Auswahl aufheben')]
      ]
    },
    {
      title: tr('Diff'),
      keys: [
        [['n'], tr('Nächste Änderung')],
        [['p'], tr('Vorige Änderung')],
        [['⇧', tr('Klick')], tr('Zeilenbereich auswählen')]
      ]
    },
    {
      title: tr('Commit'),
      keys: [[[mod, 'Enter'], tr('Commit erstellen')]]
    }
  ] as { title: string; keys: [string[], string][] }[])
</script>

<svelte:window onkeydown={(e) => (e.key === 'Escape' || e.key === '?') && (e.preventDefault(), onClose())} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal shortcuts" onmousedown={(e) => e.stopPropagation()}>
    <h2>{tr('Tastenkürzel')}</h2>
    <div class="sc-grid">
      {#each groups as g (g.title)}
        <section>
          <h3>{g.title}</h3>
          {#each g.keys as [keys, what] (what)}
            <div class="sc-row">
              <span class="sc-keys"
                >{#each keys as k, i (i)}<kbd>{k}</kbd>{/each}</span
              >
              <span>{what}</span>
            </div>
          {/each}
        </section>
      {/each}
    </div>
    <div class="row">
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>{tr('Schließen')}</button>
    </div>
  </div>
</div>
