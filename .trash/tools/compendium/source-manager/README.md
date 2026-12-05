# D&D Source Manager

Open **Settings → Community plugins → D&D Source Manager** and choose its gear to manage profiles, enabled books, source priorities, and display mode. You can also select **D&D Source Manager** directly in the Settings sidebar. For entity previews and diagnostics, open **D&D Source Manager: Open Source Manager** from the command palette or choose the library icon on the ribbon.

## Install, refresh, or remove a book

Add and Refresh extract the PDF and link the book and its entries in the same preview. Follow an entry link in book text or a table to open its vault note. On a generated source card, choose **Source book** to return to its reference in the book, then choose a page number to open the PDF there. Where a heading is ambiguous, the reference appears by its source page or under **Entry references**.

Open **Settings → D&D Source Manager**. Choose **Add book from PDF** above the hierarchy. Pick a local PDF, check the book title and permanent source ID, then choose **Preview add**. Expand a proposed canonical file to inspect its changed text. Apply the reviewed changes when ready. New books start at the bottom of the active profile. Drag the row to change that order.

**Refresh** on a book’s row reads the complete installed PDF again. Choose a replacement file in the same dialog to use a revised edition under that source ID. Selecting the identical PDF through Add also refreshes the registered book. Changed import-owned cards update in place. Missing generated entries can be recreated with their original IDs. Hand-edited cards, ambiguous matches, unexpected locations and previously imported cards missing from the new extraction appear for review. Previously authored, verifiable cards retain their existing Markdown.

**Remove** opens a confirmation dialog and prepares the file list automatically. Expand **Files or records kept for review** to see any ownership conflicts. Type the displayed source ID and choose **Remove source**. This uninstalls the book across profiles, keeps the original PDF in its current folder for Reinstall, removes verified book Markdown and cards, and saves recoverable originals. Edited or unverified files stay in the vault. When ownership conflicts remain, the manifest stays with them for future reconciliation. Unchecking a book changes only the current profile.

### PDF extraction and review

Refresh can restore a completely deleted card in a shared note even if its source is still listed in YAML. It checks the registered entity and path, the surviving cards, and the remaining note text before appending a replacement from the PDF. Partial cards and unclassified text require review.

The generated source book uses the PDF’s chapter bookmarks, paragraph text, native Markdown tables, page citations, and links to verified source cards. Refresh regenerates an unchanged managed book using the current formatter. When the registered PDF is unchanged, Refresh links mentions directly in independently edited book Markdown and preserves its authored text. Replacing the PDF while that book has independent edits requires review. Add and Refresh use the same longest-name-first matching rule. Conflicting entity destinations are left as plain text.

The chapter links lead into the book text. The printed contents appear at the end, with links to Markdown sections or compendium entries and the original page numbers. The source PDF remains available at the end of the book. Creature cards use separate paragraphs for traits and actions and link conditions identified in the PDF glossary.

Refresh preserves verified hand-authored cards. When it first adopts a marked card without an accepted baseline, it saves a hash-verified recovery copy under `.vault-backups/authored-source-cards/`. For a complete deletion and an unchanged PDF, it can restore the original card from that copy or the accepted pilot baseline. Ambiguous remnants and changed hand-authored cards are reported for review.

The worker reads the entire PDF before using the vault to match destinations. It uses page geometry, text baselines, bookmarks, headings, statblock and spell signatures, and recognizable equipment tables. It writes one page-cited book Markdown, with supported raster artwork, alongside the PDF. Cards retain page citations. Unknown headings, scans, unsupported images and uncertain boundaries appear in review. Complex multi-column layouts, tables, vector figures and the accuracy of individual transcriptions still need review. The parser requires a readable text layer; OCR is outside this version.

The existing registry and per-book manifest remain authoritative for installation and identity. The manifest’s `book_import` section records hashes of imported files and cards so refresh and removal can detect subsequent edits. Changes use a reviewed plan digest, original-byte backups, atomic replacement, migration/index locks and a derived-index rebuild. Book recovery journals live under `.vault-backups/book-*/`. If a process stops unexpectedly, inspect its journal and backups before releasing the locks.

The desktop plugin runs the worker in `tools/compendium/source-manager/` using Node with native TypeScript support (tested on Node 26) and Python with `pdfplumber` 0.11 and `pypdf`. The current workstation has these dependencies. On another machine, set `COMPENDIUM_NODE` and `COMPENDIUM_PYTHON` if the executables are outside their usual locations. Keep the worker and existing compendium dependencies with the vault when installing the plugin.

### SRD acceptance test

Run `node --test tools/compendium/source-manager/book-srd.test.mjs` from the vault root. This test reads the vault’s real SRD 5.2.1 PDF and writes to disposable vaults. The 364-page trial identified 1,215 candidates, created 1,195 notes, and reported 920 review messages. Review messages include book headings as well as candidate conflicts; they are not a count of missing entities. Re-selecting the PDF ran the parser again and proposed zero file changes. Samples include Aboleth on page 258, Acid Splash on page 107, Longsword on page 91, Plate Armor on page 92, and Vorpal Sword on page 250. These tests cover discovery and lifecycle behavior; they do not independently verify every transcription.

Run `node --test tools/compendium/source-manager/book-changes.test.mjs` for revised-PDF, stale-plan and shared-entry checks. The test gives one creature two source versions, updates only one, then removes that source and verifies the surviving note, ID, mechanics and user notes.

## Use a source profile

1. Open the plugin’s settings and select a saved profile. To create another, enter a name and choose **Create from draft**. The **Sources** section in the workspace view offers the same controls.
2. Enable the books you want. Drag each book above or below another book, or focus its handle and press the Up or Down arrow. The first enabled, installed book with a version of the entry is primary. Disabled books keep their place for later. Select the display mode for all enabled versions or the primary version.
3. Choose **Preview changes**. Inspect the affected results before saving. **Save without activating** stores an inactive profile. **Save and activate** applies the selection across the manager. To remove an inactive profile, select it, choose **Delete profile**, and confirm its name. Activate another profile before removing the active one.
4. Open **Entities** and find a note by name, path or identity. Select a complete version to inspect its blocks and citations. Disabled sources require explicit inspection. The profile sets the preferred source order across entities. Inspecting an alternate is temporary. Campaign pins and runtime overrides belong to the campaign instance.
5. Open **Diagnostics** to inspect unresolved ownership, identities and provenance. Missing or stale evidence can prevent a preview. Keep the original note available for reference. The manager makes no automatic repairs.

The command palette also offers **Preview a saved source profile**, **Find a source-aware entity**, and **Inspect a version of the selected entity**. For example, preview `monster-manual-primary`, find Ape, and inspect its System Reference Document alternate. The Monster Manual stays primary throughout that inspection.

## Installation and development

From the vault root, run `node tools/compendium/source-manager/build.cjs` using the existing compendium development dependencies. Copy `main.js`, `manifest.json`, and `styles.css` from `tools/compendium/source-manager/plugin/` to `.obsidian/plugins/dnd-source-manager/`. Enable **D&D Source Manager** under **Settings → Community plugins**. The plugin uses the desktop runtime and expects the existing compendium foundation at its original vault paths.

| File | Responsibility |
|---|---|
| `model.cjs` | Adapts the existing source registry, profile document and derived index. Groups version records by entity, delegates resolution, checks content hashes, and validates profile changes. |
| `view.cjs` | Native Obsidian view, ribbon, commands, paginated search, diagnostics, profile controls and Markdown rendering with the canonical note path. |
| `build.cjs` | Packages the model and view with the existing TypeScript resolver and validation implementation. |
| `plugin/main.js`, `plugin/manifest.json`, `plugin/styles.css` | Installable bundle, desktop plugin metadata and manager-scoped controls. The same three files are installed in the vault. |
| `manager.test.mjs` | Model tests, persistence tests and a compiled-view integration test using an Obsidian API double. |

The manager reads the four books from `config/sources.json` and uses the entity, version and block identities in `derived/index.json`. Rendering checks indexed bytes against the current canonical Markdown. Explicit note sections outside indexed source blocks can appear as source-neutral notes. Unclassified prose cannot establish source ownership. Marketing titles, filenames and similar monster names are insufficient provenance.

Explicit profile saves write `tools/compendium/config/profiles.json`. A concurrent change cancels the save so the profile can be reloaded. The plugin does not rewrite canonical notes, rebuild the identity registry, activate the Gate 2 snippet or filter native Obsidian views.

## Gate 4 verification

Run `node --test tools/compendium/source-manager/manager.test.mjs` and `npm --prefix tools/compendium test` from the vault root. Five manager test groups and eleven foundation tests passed. The manager suite covers 48 Aboleth and Ape resolution scenarios, representative spell, class, background and item previews, profile persistence, stale saves, neutral notes, diagnostics and disabled-source inspection.

In Obsidian 1.15.1, the installed plugin opened and listed all four sources. Previewing the Monster Manual profile selected the Monster Manual for Aboleth and Ape. Selecting Ape’s SRD alternate displayed its own Fist and Rock text while retaining the Monster Manual primary designation. The live active profile remained `official`. Native testing used the accessibility interface. Pixel-level validation of artwork, spacing and callout styling remains open. Profile writes and importer regression tests ran in isolation.

All 45 accepted baseline files and the four protected groups passed SHA-256 comparison. The accepted pilot includes 12 entries. The identity registry and excluded Aarakocra Aeromancer passed verification. The unresolved Aeromancer provenance, Troglodyte and Helmed Horror records, missing guide targets, stale templates and duplicate-looking names remain follow-up work. Source-specific previews require verified boundaries. A larger library can therefore list more entities than it can currently preview.
### Refreshing a scanned book

In Source Manager settings, choose **Refresh** beside the book, then **Preview refresh**. Expand the source Markdown and individual entries to inspect the proposed text before applying. Each physical page has a PDF citation. The Markdown contains the extracted paragraphs, headings and recognized tables.

Select **For scans, refresh the book and only visually verified cards** for the narrow Handbook repair. On the reviewed edition this includes the Land, Sea and Sky companion statblocks. The preview lists both old generated filenames before moving the verified replacements into their corrected paths.

On Windows, full-page scans with invisible text are rendered and read using the English Windows OCR engine. This path requires the Windows 10 or 11 SDK, .NET Framework, and the Python packages `pdfplumber`, `pypdf` and `pypdfium2`. If OCR cannot run, the preview fails before changing the vault. Printed titles, mechanics and boundaries need independent evidence before automatic card creation. Review diagnostics identify uncertain sections. OCR in the book can still misread decorative initials, numbers, table columns and captions.

Visually verified exceptions in `scan-reviews/` are bound to the exact PDF fingerprint, physical page and region. The verified Handbook corrections retain the previous entity IDs when the original generated note and source receipt both match exactly. Edited notes and conflicting destinations require review.

