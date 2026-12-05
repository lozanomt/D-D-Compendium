import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import model from "./model.cjs";
import noteDisplay from "./note-display.cjs";
import { resolve } from "../src/resolver.ts";
const root = process.env.COMPENDIUM_TEST_VAULT ?? path.resolve(import.meta.dirname, "../../..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const registry = JSON.parse(read(model.files.registry)),
  raw = JSON.stringify({
    schemaVersion: 1, activeProfile: "official",
    profiles: Object.fromEntries([
      ["official", "all-enabled", ["srd-5.2.1", "mm-2025", "phb-2024", "dmg-2024"]],
      ["monster-manual-primary", "primary-only", ["mm-2025", "srd-5.2.1", "phb-2024", "dmg-2024"]]
    ].map(([name, displayMode, ids]) => [name, {displayMode, sources: ids.map((sourceId, i) =>
      ({sourceId, enabled: true, priority: i + 1}))}]))
  });
const catalog = new model.Catalog(
  registry,
  JSON.parse(read(model.files.index)),
  resolve,
);
const find = (name) => catalog.index.entities.find((e) => e.name === name);
const profile = JSON.parse(raw).profiles.official;
test("native note display follows the active profile for Aboleth and Ape", () => {
  for (const name of ["Aboleth", "Ape"]) {
    const path = find(name).markdownPath, text = read(path);
    for (const enabledMM of [true, false]) {
      const p = structuredClone(profile);
      p.sources.find(s => s.sourceId === "mm-2025").enabled = enabledMM;
      const slots = noteDisplay.cardSlots(catalog, path, text, p);
      const lines = text.split(/\r?\n/);
      for (const slot of slots.toReversed()) lines.splice(slot.first, slot.last - slot.first + 1, slot.raw);
      const headings = lines.join("\n").match(/^## .+$/gm);
      assert.equal(headings[0], "## SRD 5.2.1");
      assert.equal(headings.includes("## Monster Manual"), enabledMM);
      assert.deepEqual(noteDisplay.cardSlots(catalog, path, text + "edited", p), []);
    }
  }
});
test("source-neutral notes survive filters and ambiguous or disabled material stays separate", () => {
  const e = find("Aboleth"),
    text =
      read(e.markdownPath) +
      "\n## Campaign Notes\nMy own observation.\n\n## Other material\nUnverified paragraph.\n";
  const index = {
    ...catalog.index,
    hashes: {
      ...catalog.index.hashes,
      [e.markdownPath]: createHash("sha256").update(text).digest("hex"),
    },
  };
  const c = new model.Catalog(registry, index, resolve);
  assert.deepEqual(c.neutral(e, text), [
    "## Campaign Notes\nMy own observation.",
  ]);
  const off = {
    ...profile,
    sources: profile.sources.map((s) => ({ ...s, enabled: false })),
  };
  assert.ok(!c.diagnostics(off).some((d) => d.path.endsWith("Aeromancer.md")));
  assert.ok(
    c
      .diagnostics(off, true)
      .some(
        (d) =>
          d.path.endsWith("Aeromancer.md") && d.text.includes("provenance"),
      ),
  );
});
test("authored note display shows return links for the visible source version",()=>{
  const path=find("Aboleth").markdownPath, original=read(path);
  const p=structuredClone(profile);
  p.sources.find(s=>s.sourceId==="mm-2025").enabled=false;
  const slots=noteDisplay.cardSlots(catalog,path,original,p,false,
    v=>"[[Book#^"+v.versionId+"|Source book]]");
  const srd=catalog.owned(find("Aboleth").entityId).find(v=>v.sourceId==="srd-5.2.1");
  assert(slots.some(slot=>slot.raw.includes("#^"+srd.versionId+"|Source book")));
  assert.equal(read(path),original);
});
test("Gate 3 scenarios resolve whole Aboleth and Ape versions for every mask and priority order", () => {
  for (const name of ["Aboleth", "Ape"]) {
    const e = find(name);
    for (const ids of [e.sourceIds, e.sourceIds.toReversed()])
      for (const displayMode of ["all-enabled", "primary-only"])
        for (let mask = 0; mask < 2 ** ids.length; mask++) {
          const sources = ids.map((sourceId, i) => ({
            sourceId,
            enabled: !!(mask & (1 << i)),
            priority: i + 1,
          }));
          const expected = sources
            .filter((s) => s.enabled)
            .map((s) => s.sourceId);
          const selected = catalog.select(e.entityId, { displayMode, sources });
          assert.deepEqual(
            selected.map((x) => x.version.sourceId),
            displayMode === "primary-only" ? expected.slice(0, 1) : expected,
          );
          for (const v of selected) {
            assert.equal(v.blocks.length, 1);
            assert.ok(
              v.blocks.every(
                (b) =>
                  b.sourceId === v.version.sourceId &&
                  b.raw.includes("> [!statblock]"),
              ),
            );
          }
        }
  }
});
test("representative previews use canonical source bytes, aliases and disabled inspection", () => {
  for (const name of [
    "Aboleth",
    "Ape",
    "Fireball",
    "Fighter",
    "Acolyte",
    "Longsword",
    "Plate Armor",
    "Vorpal Sword",
  ]) {
    const e = find(name),
      text = read(e.markdownPath);
    assert.deepEqual(catalog.neutral(e, text), []);
    for (const v of catalog.select(e.entityId, profile))
      for (const b of v.blocks) assert.ok(text.includes(b.raw));
  }
  const off = {
    ...profile,
    sources: profile.sources.map((s) => ({ ...s, enabled: false })),
  };
  assert.deepEqual(catalog.search("", off), []);
  assert.ok(catalog.search("Ape", off, true).some((e) => e.name === "Ape"));
  assert.throws(() => catalog.neutral(find("Aboleth"), "stale"), /changed/);
  const [alias, eid] = Object.entries(catalog.index.aliases)[0];
  assert.ok(catalog.search(alias, profile).some((e) => e.entityId === eid));
  assert.ok(
    catalog.issues.some(
      (d) => d.path.endsWith("Aeromancer.md") && /ownership/.test(d.text),
    ),
  );
  assert.ok(
    catalog.issues.some((d) => /unresolved relationship/i.test(d.text)),
  );
  const e = find("Ape"),
    pin = catalog.owned(e.entityId)[0],
    instance = {
      instanceId: "encounter",
      entityId: e.entityId,
      versionId: pin.versionId,
      overrides: { hp: 3 },
    };
  assert.equal(
    catalog.instance(instance, off).versions[0].version.versionId,
    pin.versionId,
  );
  assert.deepEqual(instance.overrides, { hp: 3 });
  assert.throws(() =>
    catalog.version(find("Fireball").entityId, pin.versionId),
  );
});
test("profile persistence, preview isolation, safe deletion and stale or invalid saves", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "source-profiles-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "profiles.json");
  fs.writeFileSync(file, raw);
  const load = () =>
    new model.Profiles(
      fs.readFileSync(file, "utf8"),
      catalog,
      async (before, after) => {
        if (fs.readFileSync(file, "utf8") !== before) throw Error("stale");
        fs.writeFileSync(file, after);
      },
    );
  const manager = load(),
    concurrent = load();
  const draft = { ...structuredClone(profile), displayMode: "primary-only" };
  assert.ok(catalog.impact(profile, draft).effective > 0);
  assert.equal(fs.readFileSync(file, "utf8"), raw);
  await manager.save("Fixture", draft, { create: true });
  assert.equal(load().doc.activeProfile, "official");
  await manager.save("Fixture", draft, { activate: true });
  assert.equal(load().doc.activeProfile, "Fixture");
  await assert.rejects(manager.remove("Fixture"));
  await assert.rejects(
    concurrent.save("Other", draft, { create: true }),
    /stale/,
  );
  const invalid = structuredClone(draft);
  invalid.sources[0].priority = invalid.sources[1].priority;
  await assert.rejects(manager.save("Fixture", invalid), /priority/);
  await manager.save("official", profile, { activate: true });
  await manager.remove("Fixture");
  assert.deepEqual(load().doc, JSON.parse(raw));
});
test("compiled Obsidian entry opens a native view and renders independently selected raw Markdown", async () => {
  const dom = new JSDOM("<body></body>"),
    renders = [],
    messages = [];
  let app, view, factory, command, settings;
  const state = new Map([[model.files.profiles, raw]]);
  class ItemView {
    constructor() {
      this.app = app;
      this.contentEl = dom.window.document.body;
    }
    addChild() {}
    removeChild() {}
  }
  class Plugin {
    constructor() {
      this.app = app;
    }
    registerView(k, f) {
      factory = f;
    }
    addCommand(c) {
      if (c.id === "open") command = c;
    }
    addRibbonIcon() {}
    registerMarkdownPostProcessor() {}
    registerEditorExtension() {}
    registerEvent() {}
    register() {}
    addSettingTab(tab) { settings = tab; }
  }
  const api = {
    Plugin,
    PluginSettingTab: class {
      constructor(app) {
        this.app = app;
        this.containerEl = dom.window.document.createElement("section");
      }
    },
    ItemView,
    Component: class {},
    Notice: class {
      constructor(m) {
        messages.push(m);
      }
    },
    MarkdownRenderer: {
      render: async (a, markdown, el, canonical) => {
        renders.push({ markdown, canonical });
        el.textContent = markdown;
      },
    },
  };
  app = {
    vault: {
      on() {},
      adapter: { read: async (f) => state.get(f) ?? read(f) },
      getAbstractFileByPath: (path) => ({ path }),
      read: async (f) => read(f.path),
      process: async (f, transform) =>
        state.set(f.path, transform(state.get(f.path))),
    },
    workspace: {
      onLayoutReady() {},
      getActiveFile: () => ({ path: find("Aboleth").markdownPath }),
      getLeavesOfType: () => view ? [{view}] : [],
      getLeaf: () => ({
        setViewState: async () => {
          view = factory({});
          await view.onOpen();
        },
      }),
      revealLeaf: async () => {},
    },
  };
  const req = createRequire(import.meta.url),
    mod = { exports: {} };
  vm.runInNewContext(read("tools/compendium/source-manager/plugin/main.js"), {
    module: mod,
    require: (k) => k === "obsidian" ? api :
      k === "@codemirror/state" ? {StateEffect: {define: () => ({})}, StateField: {define: spec => spec}} :
      k === "@codemirror/view" ? {WidgetType: class {}} : req(k),
    structuredClone,
    Buffer,
  });
  new mod.exports().onload();
  await command.callback();
  const tick = () => new Promise((r) => setTimeout(r, 15)),
    doc = dom.window.document;
  const btn = (text) =>
    [...doc.querySelectorAll("button")].find((b) => b.textContent === text);
  const click = async (text) => {
    assert.ok(btn(text), text);
    btn(text).click();
    await tick();
  };
  assert.equal(doc.querySelectorAll("input[type=checkbox]").length, 4);
  const edit = doc.querySelector("select");
  edit.value = "monster-manual-primary";
  edit.onchange();
  await click("Preview changes");
  await click("Inspect draft results");
  assert.ok(doc.body.textContent.includes("Monster Manual · Primary"));
  assert.equal(renders.length, 1);
  assert.ok(renders[0].markdown.includes("Aboleth Lairs"));
  let content = [...doc.querySelectorAll("select")].at(-1);
  content.value = catalog
    .owned(find("Aboleth").entityId)
    .find((v) => v.sourceId === "srd-5.2.1").versionId;
  content.onchange();
  await tick();
  assert.ok(!renders.at(-1).markdown.includes("Aboleth Lairs"));
  assert.equal(renders.at(-1).canonical, find("Aboleth").markdownPath);
  await click("Sources");
  await click("Save and activate");
  assert.equal(
    JSON.parse(state.get(model.files.profiles)).activeProfile,
    "monster-manual-primary",
  );
  assert.equal(messages.filter((m) => m.includes("Error")).length, 0);
  await settings.display();
  const panel = settings.containerEl;
  assert.ok([...panel.querySelectorAll("button")].some(b=>b.textContent==="Add book from PDF"));
  const installed = registry.sources.filter(s=>s.installed).length;
  assert.equal([...panel.querySelectorAll("button")].filter(b=>b.textContent==="Refresh").length,installed);
  assert.equal([...panel.querySelectorAll("button")].filter(b=>b.textContent==="Remove").length,installed);
  assert.equal([...panel.querySelectorAll("button")].filter(b=>b.textContent==="Reinstall").length,registry.sources.length-installed);
  assert.equal(panel.querySelectorAll('input[type="number"]').length, 0);
  assert.equal(panel.querySelectorAll('input[type="checkbox"]').length, 4);
  panel.querySelector("select").value = "official";
  panel.querySelector("select").onchange();
  const books = () => [...panel.querySelectorAll("tbody tr")];
  const order = () => books().map(row => row.querySelector("small").textContent);
  const original = state.get(model.files.profiles);
  const transfer = {setData() {}};
  const drag = (from, to, y) => {
    const event = {dataTransfer: transfer, clientY: y, preventDefault() {}};
    const rows = books();
    rows[from].ondragstart(event);
    rows[to].ondragover(event);
    rows[to].ondrop(event);
  };
  drag(1, 0, -1);
  assert.deepEqual(order(), ["mm-2025", "srd-5.2.1", "phb-2024", "dmg-2024"]);
  drag(0, 3, 1);
  assert.equal(order().at(-1), "mm-2025");
  books()[3].querySelector(".dsm-grip").dispatchEvent(new dom.window.KeyboardEvent("keydown", {key: "ArrowUp"}));
  assert.deepEqual(order(), ["srd-5.2.1", "phb-2024", "mm-2025", "dmg-2024"]);
  assert.equal(state.get(model.files.profiles), original);
  const press = async (name) => {
    const control = [...panel.querySelectorAll("button")].find(b => b.textContent === name);
    assert.ok(control, name);
    control.click();
    await tick();
  };
  await press("Preview changes");
  await press("Save and activate");
  assert.equal(JSON.parse(state.get(model.files.profiles)).activeProfile, "official");
  assert.equal(view.profiles.doc.activeProfile, "official");
  const saved = JSON.parse(state.get(model.files.profiles)).profiles.official.sources;
  assert.deepEqual(saved.map(s => s.priority), [1, 2, 3, 4]);
  assert.deepEqual(saved.map(s => s.sourceId), order());
  settings.hide();
  await settings.display();
  assert.equal(panel.querySelector("select").value, "official");
  assert.deepEqual(order(), saved.map(s => s.sourceId));
  await view.onClose();
  dom.window.close();
});
