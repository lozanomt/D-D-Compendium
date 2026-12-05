"use strict";
const {createHash} = require("node:crypto");

// Each original card supplies one display position. Everything outside those
// positions (including artwork, user notes and frontmatter) stays in place.
function cardSlots(catalog, path, text, profile, editor = false, sourceLink) {
  const entity = catalog.entitiesByPath.get(path);
  if (!entity) return [];
  const blocks = catalog.owned(entity.entityId)
    .flatMap(v => catalog.version(entity.entityId, v.versionId).blocks)
    .sort((a, b) => a.start - b.start);
  if (!blocks.length) return [];
  const hash = str => createHash("sha256").update(str).digest("hex");
  const expected = catalog.index.hashes[path];
  if (hash(text) !== expected) {
    if (!editor || text.includes("\r") || hash(text.replaceAll("\n", "\r\n")) !== expected) return [];
    text = text.replaceAll("\n", "\r\n");
  }
  const bytes = Buffer.from(text);
  const selected = catalog.select(entity.entityId, profile).flatMap(v => v.blocks);
  const slots = [];
  for (const [i, original] of blocks.entries()) {
    if (bytes.subarray(original.start, original.end).toString() !== original.raw) return [];
    const before = bytes.subarray(0, original.start).toString();
    const marker = before.lastIndexOf("<!-- dnd:block:start");
    if (marker < 0 || !before.slice(marker).split(/\r?\n/).includes("block_id: " + original.blockId)) return [];
    const endMarker = "<!-- dnd:block:end -->";
    if (!bytes.subarray(original.end).toString().startsWith(endMarker)) return [];
    const first = before.slice(0, marker).split("\n").length - 1;
    const heading = before.split("\n").length - 1;
    const last = heading + original.raw.split("\n").length - 1;
    const chosen = selected[i];
    let raw = chosen?.raw ?? "";
    const version = chosen && sourceLink && catalog.owned(entity.entityId).find(v => v.versionId === chosen.versionId);
    const link = version && sourceLink(version);
    if (link && !raw.includes("#^" + version.versionId + "|"))
      raw += "\n\n" + link + "\n";
    if (chosen?.blockId !== original.blockId || raw !== chosen?.raw)
      slots.push({first, heading, last, raw});
  }
  return slots;
}

function install(plugin, model, getResolver) {
  const {MarkdownRenderer, MarkdownRenderChild, editorInfoField, editorLivePreviewField, Notice} = require("obsidian");
  const {StateEffect, StateField} = require("@codemirror/state");
  const {EditorView, Decoration, WidgetType} = require("@codemirror/view");
  const {app} = plugin;
  const refresh = StateEffect.define();
  let catalog, active, revision = 0, disposed = false;
  const cache = new Map();
  const hasCards = path => {
    const e = catalog?.entitiesByPath.get(path);
    return e && catalog.owned(e.entityId).some(v => v.blockIds.length);
  };
  function redraw() {
    for (const {view} of app.workspace.getLeavesOfType("markdown")) {
      if (!hasCards(view.file?.path)) continue;
      if (view.getMode() === "preview") view.previewMode.rerender(true);
      else view.editor?.cm?.dispatch({effects: refresh.of(null)});
    }
  }
  async function reload() {
    const request = ++revision;
    try {
      const [registry, profiles, index] = await Promise.all(
        [model.files.registry, model.files.profiles, model.files.index].map(async path =>
          JSON.parse(await app.vault.adapter.read(path))));
      if (disposed || request !== revision) return;
      const next = new model.Catalog(registry, index, getResolver(profiles));
      active = profiles.profiles[profiles.activeProfile];
      next.resolve("", [], [], registry, active);
      catalog = next;
      cache.clear();
      redraw();
    } catch (error) {
      if (!disposed && request === revision) new Notice("Source card display: " + error.message);
    }
  }
  const render = (raw, el, path, owner) => MarkdownRenderer.render(app, raw, el, path, owner);
  // Authored source cards keep their original bytes. Expose the return link
  // only after Obsidian has indexed its actual destination in the source book.
  const sourceLink = version => {
    const book = catalog.sources.get(version.sourceId)?.documentPath;
    const file = book && app.vault.getAbstractFileByPath(book);
    if (!file || !app.metadataCache?.getFileCache(file)?.blocks?.[version.versionId]) return "";
    return "[[" + book.replace(/\.md$/i,"") + "#^" + version.versionId + "|Source book]]";
  };
  plugin.registerMarkdownPostProcessor(async (el, ctx) => {
    const path = ctx.sourcePath;
    if (!hasCards(path) || [el, ctx.containerEl].some(n => n?.closest(".dsm-note-card, .dnd-source-manager, .cm-editor"))) return;
    const info = ctx.getSectionInfo(el);
    if (!info) return;
    const file = app.vault.getAbstractFileByPath(path);
    if (!file) return;
    let entry = cache.get(path);
    if (!entry || entry.time !== file.stat.mtime) {
      const currentCatalog = catalog, currentProfile = active;
      entry = {time: file.stat.mtime, slots: app.vault.cachedRead(file).then(text =>
        cardSlots(currentCatalog, path, text, currentProfile, false, sourceLink))};
      cache.set(path, entry);
    }
    const slots = await entry.slots;
    if (disposed || cache.get(path) !== entry) return;
    const slot = slots.find(s => info.lineStart >= s.first && info.lineStart <= s.last &&
      info.lineEnd >= s.heading && info.lineStart < s.last);
    if (!slot) return;
    // Never consume adjacent unowned sections in a combined render fragment.
    if (info.lineEnd > slot.last && el.children.length > 1) return;
    if (info.lineStart <= slot.heading && slot.raw) {
      const card = el.ownerDocument.createElement("div");
      card.className = "dsm-note-card";
      const child = new MarkdownRenderChild(card);
      ctx.addChild(child);
      await render(slot.raw, card, path, child);
      el.replaceChildren(card);
    } else el.replaceChildren();
  });
  class Card extends WidgetType {
    constructor(raw, path) { super(); this.raw = raw; this.path = path; }
    eq(other) { return this.raw === other.raw && this.path === other.path; }
    toDOM(view) {
      const el = view.dom.ownerDocument.createElement("div");
      el.className = "dsm-note-card markdown-rendered";
      const child = new MarkdownRenderChild(el);
      el.renderOwner = child;
      child.load();
      render(this.raw, el, this.path, child).catch(error => { el.textContent = error.message; });
      return el;
    }
    destroy(el) { el.renderOwner?.unload(); }
  }
  const ranges = state => {
    const path = state.field(editorInfoField, false)?.file?.path;
    if (!hasCards(path) || !state.field(editorLivePreviewField, false)) return Decoration.none;
    return Decoration.set(cardSlots(catalog, path, state.doc.toString(), active, true, sourceLink).map(slot =>
      Decoration.replace({block: true, widget: slot.raw ? new Card(slot.raw, path) : undefined})
        .range(state.doc.line(slot.first + 1).from, state.doc.line(slot.last + 1).to)));
  };
  const field = StateField.define({
    create: ranges,
    update: (old, tr) => tr.docChanged || tr.reconfigured || tr.effects.some(e => e.is(refresh)) ||
      tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false) ||
      tr.startState.field(editorInfoField, false)?.file?.path !== tr.state.field(editorInfoField, false)?.file?.path
      ? ranges(tr.state) : old,
    provide: f => [EditorView.decorations.from(f), EditorView.atomicRanges.of(view => view.state.field(f))],
  });
  plugin.registerEditorExtension(field);
  plugin.registerEvent(app.vault.on("modify", file => {
    if (Object.values(model.files).includes(file.path)) void reload();
    else cache.delete(file.path);
  }));
  if (app.metadataCache?.on) plugin.registerEvent(app.metadataCache.on("changed", file => {
    if (catalog?.registry.sources.some(s => s.documentPath === file.path)) { cache.clear(); redraw(); }
  }));
  plugin.register(() => { disposed = true; cache.clear(); });
  app.workspace.onLayoutReady(reload);
}
module.exports = {cardSlots, install};
