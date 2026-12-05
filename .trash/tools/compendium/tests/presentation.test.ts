import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";

test("isolated theme DOM applies all nine typed callouts and preserves legacy and player selectors", () => {
  const cssDir = path.resolve(
    import.meta.dirname,
    "../../../.obsidian/snippets",
  );
  const read = (name: string) =>
    fs.readFileSync(path.join(cssDir, name + ".css"), "utf8");
  const kinds = [
    "spell",
    "item",
    "feat",
    "class",
    "species",
    "background",
    "rule",
    "lore",
    "table",
  ];
  const render = (kind: string) =>
    '<div class="callout" data-callout="' +
    kind +
    '"><div class="callout-title">Title</div><div class="callout-content"><table><tr><td>Text</td></tr></table></div></div>';
  for (const theme of ["theme-dark", "theme-light"]) {
    const dom = new JSDOM(
      '<body class="' +
        theme +
        '"><div class="dnd-book" id="typed">' +
        kinds.map(render).join("") +
        '</div><div class="dnd-book" id="legacy">' +
        ["info", "statblock"].map(render).join("") +
        '</div><div class="dnd-book" id="pc">' +
        ["player-character", "item"].map(render).join("") +
        "</div></body>",
    );
    const { document, getComputedStyle } = dom.window;
    function style(text: string) {
      const sheet = document.createElement("style");
      sheet.textContent = text;
      document.head.append(sheet);
    }
    style(read("dnd-2024-book"));
    style(read("dndbeyond-compact"));
    function snapshot() {
      return [
        ...document.querySelectorAll("#legacy .callout,#pc .callout"),
      ].map((e) => getComputedStyle(e).cssText);
    }
    const baseline = snapshot();
    style(read("dnd-compendium-callouts"));
    for (const e of document.querySelectorAll("#typed .callout"))
      assert.equal(getComputedStyle(e).overflowWrap, "anywhere");
    assert.deepEqual(snapshot(), baseline);
    dom.window.close();
  }
});
