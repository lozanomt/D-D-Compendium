# D&D Compendium

The first desktop increment adds **D&D Compendium: Import SRD 5.2.1 Fireball** to the command palette. It writes native Markdown to `Compendium/Spells/Fireball.md` in a fresh vault. The card includes the complete spell, its PDF page citation, and the SRD attribution. An identical card with personal notes outside it is a no-op. A filename collision or changed card produces a review notice and preserves the file.

## Build and verify

From this directory run `node build.cjs`. Copy `dist/main.js` and `dist/manifest.json` into a disposable vault under `.obsidian/plugins/dnd-compendium/` and enable the plugin. The build accepts an optional output directory. Node is required for building only. The checked-in Fireball record comes from the English SRD 5.2.1 PDF, page 131. To regenerate it, run `python extract.py PATH_TO_SRD_PDF` with pypdf installed.

Run `node --test command.test.cjs` to build and exercise the packaged command with a filesystem-backed vault test double. For the desktop acceptance test, make Playwright available to Node, set `OBSIDIAN_EXE` to the desktop executable, then run `node smoke.cjs`. It stages a temporary vault and isolated app profile and checks Reading view, Quick Switcher, search, and an annotated repeat import. The desktop check requires an environment that can launch an interactive Obsidian renderer.

## Account access findings

| Input | Evidence | Development status |
|---|---|---|
| English SRD 5.2.1 | Official downloadable source, CC BY 4.0 attribution on PDF page 1, Fireball on page 131 | Local extraction, packaging, and command tests verified for Fireball. |
| Free Browse entry | Public catalog visibility alone does not verify a source version or an integration right | Authenticated enumeration and import unverified. |
| Purchased and campaign-shared entries | The same product inclusion rule applies to both | No authorized connector or live account test established for discovery, inline display, or retention. |
| Locked entry | No authenticated control case exercised | Exclusion, revocation, and account switching remain open. |

D&D Beyond staff explicitly describe the lack of a public API and address access to internal systems by side projects. No sign-in feature ships in this increment. [Developer guidance](https://www.dndbeyond.com/forums/d-d-beyond-general/d-d-beyond-feedback/148262-can-i-use-the-api-for-free) · [Official SRD](https://www.dndbeyond.com/srd)
