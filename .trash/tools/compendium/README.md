# D&D Compendium foundation

## Gate 2 result

The foundation reads the four existing source manifests and canonical Markdown, resolves source versions and builds a derived index. Production Markdown writes are disabled in this build. The new Obsidian snippet is inactive. Work stopped before the pilot.

### Completed

All paths in this table are relative to `tools/compendium/` except the explicitly vault-relative snippet.

| Files added | Purpose |
|---|---|
| `config/exclusions.json`, `src/protection.ts` | Canonical discovery and importer exclusions, including configured output folders, content signatures, linked assets, symlinks and junctions. Only ordinary Markdown files with one hard link are eligible. |
| `src/schema.ts`, `src/validation.ts` | Entity, source, version, block, component, relationship, campaign instance, parse result, validation and identity contracts. |
| `config/sources.json`, `src/source-manifests.ts` | Registry paths and adapters for the original DMG, MM, PHB and SRD inventories. |
| `config/profiles.json`, `src/resolver.ts`, `src/queries.ts` | Named profiles, whole-version selection and source-aware navigation. |
| `src/frontmatter.ts`, `src/blocks.ts`, `src/ownership.ts` | YAML, fenced Markdown, paired markers, source evidence and byte insertion plans. |
| `src/components.ts`, `src/identity.ts`, `src/relationships.ts` | Extract mechanics and references, retain source provenance and reconcile persistent component IDs. |
| `src/index-builder.ts`, `derived/index.json`, `state/component-identities.json` | Rebuildable index, file fingerprints and persistent identity history. Preserve the identity file when refreshing the index. |
| `src/cli.ts`, `src/migrate.ts`, `src/preservation.ts`, `src/report.ts` | Scope selection, dry-run, validation, reporting, approved fixture writes, recovery and byte comparisons. |
| `tests/protection.test.ts`, `tests/foundation.test.ts`, `tests/presentation.test.ts` | Exclusion, fixture migration, source resolution, identity, parsing, recovery and style tests. |
| `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`, `README.md` | Isolated Node package, locked dependencies, compiler settings, local dependency exclusion and this report. |
| `.obsidian/snippets/dnd-compendium-callouts.css` (vault-relative) | Additive spell, item, feat, class, species, background, rule, lore and table callouts. |

### Verified

Git began on `main` at `03c4c06ee00a691f89253eae8ed5eb0221567858`. Before the first repository write, the four aggregate fingerprints matched Gate 1. A checkpoint outside the vault captured HEAD, per-file hashes, the untracked specification and both uncommitted settings files.

| Gate 1 group | Files | SHA-256 before and after |
|---|---:|---|
| Importer tree | 24 | `753c8a7b4635b920b3fb4d8765ac75043157c3870d02ecbc7226aabdd2e7d343` |
| Existing player characters | 3 | `e2b8f429f9780a9314606fd6b7cd10c58fa16e20a13af8de4868593102be9ecb` |
| Shared CSS, theme and presentation settings | 6 | `ee7d1058f52b19ca1c8c9819254f0513264374c1b66c1a3b1396e6477f1e1435` |
| Book PDFs and Markdown | 36 | `fedd926c105e6cb0398a3a0139296092e3b4847ca52cd6aca52118c4c28b983a` |

The comparison also covered every file under `Compendium/`, giving 2,029 matching paths and SHA-256 values across the combined baseline. Aboleth matched byte for byte. The untracked specification and `.obsidian/graph.json` matched their checkpoint copies. The pre-existing modified `.obsidian/workspace.json` acquired a different `lastOpenFiles` list during the run. No foundation command wrote that settings file. Its current state and its original checkpoint copy were both retained.

**Automated verification.** Eleven foundation tests passed. Strict TypeScript checking passed. The importer's existing `test-functionality.cjs` also passed in an isolated plugin copy using its mocked Obsidian environment, including character generation, sheet rendering, offline state and preservation on failed refresh. The CSS test checked all nine callouts and compared computed legacy and player styles in an isolated DOM with light and dark theme classes.

**Index and dry-run.** The read-only run inspected 1,960 Markdown files. It indexed 1,956 entities, three historical ID aliases, 3,438 versions, 3,259 blocks, 18,000 components and 13,662 relationships. The remaining four files are category notes. Rebuilding from the saved identity registry reproduced the index and registry identically in 4.54 seconds on this machine. The full dry-run proposed marker insertions in 1,782 notes. The other 174 canonical entities had no proposed patch. Zero production patches were applied.

**Fixture migration.** A synthetic two-source creature produced one file patch with two start/end pairs. The fixture contained a BOM, CRLF, nested unknown YAML, a historical ID, source references and non-ASCII text. The second apply changed zero files. Rollback restored the exact original bytes. A separate two-file test injected a failure on the second replacement and verified that both originals survived. Recovery refused an independently edited file.

**Source resolution.** On the read-only Aboleth index, `official` selected SRD then Monster Manual, one block apiece. `monster-manual-primary` selected the Monster Manual block. On the synthetic fixture, Monster Manual priority returned its 22 HP card and SRD priority returned its 17 HP card. Disabling both returned zero versions. Lore and table blocks followed their owning version. No profile operation writes Markdown.

### Not verified

Live Obsidian Reading View and Live Preview remain visually unverified. A headless Edge attempt could not initialize a usable rendering process in this session. The isolated DOM and importer tests cover selector behavior and mocked rendering. For visual acceptance in a disposable vault copy, compare Aboleth, a player sheet and a typed card with the snippet off and on. Check normal and narrow widths, both themes, heading spacing, artwork, long text, ability tables and horizontal overflow in both views.

### Skipped

Pilot and bulk migration, live CSS activation, source-book transcription, content correction, importer refresh, full PDF ingestion and live Source Manager UI integration remain outside Gate 2. The repository was left uncommitted.

### Unresolved

- The Monster Manual Troglodyte record points to a missing path. Its recorded ID occurs in `Compendium/Creatures/Troglodyte 1.md`. The Helmed Horror path and recorded ID remain unresolved.
- Eleven repeated basenames, including Shield, still require path or identity disambiguation. The missing guide targets are `Sources/Sources.md`, `Compendium/Compendium.md` and `Audits/Card-Formatting.md`. The template setting points to a legacy directory and the observed creature template has a repeated statblock opener.
- The full index contains 529 review diagnostics and 1,885 unresolved relationship records. Counts describe diagnostics and links, not distinct files. See `diagnostics` and `relationships` in the index for individual records. Uncertain ownership retains the canonical definition and suppresses automatic migration. A version can have no extracted block pending review.
- The parser handles corroborated contiguous source cards and explicit markers. Free-form mechanics and uncertain links retain their raw Markdown. The foundation does not infer a formal relationship from plain prose. It does not certify transcription accuracy or full mechanical extraction.
- Indexing currently performs a full rebuild. The per-file fingerprints support future incremental invalidation. The native explorer, search and unintegrated views continue to display vault files independently of these profiles.
- The DMG, PHB and SRD use multiple Markdown documents. Their registries omit a single-document path. Source reorganization remains a separate task.

### Next approval required

Gate 3 requires separate approval of the pilot and its representative entries. The foundation CLI rejects production apply and rollback.

## Running the foundation

From the repository root with Node 24.12 or newer, run `npm ci --prefix tools/compendium` to install the locked package. The verification environment used Node 26.13.0.

```powershell
npm --prefix tools/compendium test
node tools/compendium/node_modules/typescript/bin/tsc -p tools/compendium
node tools/compendium/src/cli.ts --report
node tools/compendium/src/cli.ts --validate --type creature
node tools/compendium/src/cli.ts --dry-run --file "Compendium/Creatures/Aboleth.md"
node tools/compendium/src/cli.ts --index
```

Dry-run, validate and report perform no writes. Scope by vault-relative `--file`, `--directory` or `--type`. Global identity checks still run so that conflicts outside a selected file remain detectable. Dry-run returns the plan digest, original/output hashes and exact insertion texts at UTF-8 byte offsets. Only `--index` publishes derived data and identity state. The derived index is disposable. Rebuild it after changing a definition. Keep the identity state with the vault so renames, reordering and retirements retain their history.

Existing `entity_type` and unknown frontmatter are retained. Historical IDs resolve to the canonical entity. Where version metadata has not been added to Markdown, a manifest path and ID, matching source heading, and a corroborating PDF citation establish a proposed card boundary. Inferred blocks are labeled in index metadata. Component records that expose partial mechanics retain raw Markdown. Source-neutral notes remain outside the inferred block.

For a disposable fixture outside the repository, pass the same `--root` and scope to dry-run and apply. Review the patch, then use `--apply --approve <planId>`. Apply recalculates the plan, checks input hashes, takes a writer lock, preserves originals, atomically replaces each file and reverses the recorded insertions for comparison. The returned `recovery` directory holds the originals and journal. Use `--rollback <recovery-directory>` with that fixture root to restore verified originals. If a process is interrupted, retain its journal and inspect the lock before recovery. A later independent edit requires manual reconciliation.

Applications can call `resolve` and `visibleEntries`. Lower priority numbers win. Equal priorities are invalid. Multiple enabled versions from one source sort by stable version ID. A campaign instance with `versionId` pins a particular version. An unpinned instance uses the active profile when read. Runtime overrides belong to the instance.

The Gate 2 checkpoint for this run is `C:\Users\lozan\AppData\Local\Temp\compendium-gate2-OESOEs`. It contains the original dirty files, baseline and dry-run report. Git HEAD supplies the tracked baseline. Compare individual copies before restoring anything over current work.
