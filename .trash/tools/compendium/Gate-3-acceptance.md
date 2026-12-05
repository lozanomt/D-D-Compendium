# Gate 3 acceptance

**Baseline preserved. Visual sign-off remains partial.** The verified recovery snapshot is in `.vault-backups/gate3-live-baseline-1795009469271/`. Its manifest covers the 12 approved entries and Gate 3 tooling, index, registry and inactive snippet. All 45 saved files matched their live counterparts at final verification. The registry also matched its pre-migration checkpoint. Aarakocra Aeromancer matched its original hash.

## Obsidian 1.15.1

Compared the checkpoint originals and migrated notes in the running vault with the Transparent theme and its two existing snippets. The table records checks of Obsidian’s rendered accessibility tree. The new snippet stayed inactive.

| Entry | Reading View and Live Preview observations |
|---|---|
| Aboleth | Source and creature headings, artwork, linked mechanics and the responsive ability-score table were present. The sampled heading, image, link and table elements matched across versions in each mode. |
| Fireball | Spell card heading, artwork and links were present. The Source References heading and chapter link were present in both Reading View versions when scrolled to the end. |
| Fighter | Class heading, artwork, Core Fighter Traits and feature links were present. The lower SRD links and Source References matched when scrolled into view. |
| Acolyte | Card heading, artwork and feat/skill links were present. Lower links and Source References matched at comparable scroll positions. |

On all four notes, the editor exposed the inserted HTML marker text to accessibility tools. Reading View did not expose those comments as note text. Screenshot capture timed out, so the markers’ visible footprint in Live Preview, exact spacing, artwork sizing, wrapping and table alignment remain unverified. No presentation correction was applied. Final visual approval requires a sighted side-by-side check of those details.

## Player characters and integrity

Asher Black opened in the live reader with its class/level line, ability table and rest controls. The importer functionality suite passed on a separate plugin copy. All four Gate 1 protected fingerprints matched after testing, including the importer tree, all player-character notes, shared presentation files and book documents.

During desktop testing, Fighter and Fireball changed line endings and Acolyte gained two characters. The affected notes were restored from verified baseline bytes and all 12 approved hashes passed again. No Git staging, reset, stash or commit was performed. Obsidian workspace state changed during navigation. The previously dirty graph file ceased to appear in Git status; its earlier checkpoint copy and the earlier workspace copy are preserved under `prior-settings-checkpoint/`. The exact session-start settings bytes were not independently captured. Gate 4 has not begun.
