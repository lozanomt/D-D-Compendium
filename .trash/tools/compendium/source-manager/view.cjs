"use strict";
const {
  Plugin,
  ItemView,
  PluginSettingTab,
  MarkdownRenderer,
  Component,
  Notice,
} = require("obsidian");
const VIEW = "dnd-source-manager";
const pageSize = 40;
function element(parent, tag, text, cls) {
  const el = parent.ownerDocument.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  parent.append(el);
  return el;
}
function button(parent, text, fn, disabled = false) {
  const el = element(parent, "button", text);
  el.type = "button";
  el.disabled = disabled;
  el.onclick = () =>
    Promise.resolve()
      .then(fn)
      .catch((err) => new Notice(err.message));
  return el;
}
function select(parent, label, options, value, onchange) {
  const wrap = element(parent, "label", label + " "),
    el = element(wrap, "select");
  for (const [key, name] of options) {
    const opt = element(el, "option", name);
    opt.value = key;
  }
  el.value = value;
  el.onchange = () => onchange(el.value);
  return el;
}
module.exports = (model, getResolver) => {
  const { Catalog, Profiles, files, clone, validateName } = model;
  const profileEditor = (Base) => class extends Base {
    async load() {
      const request = this.loadRequest = (this.loadRequest ?? 0) + 1;
      this.clearPreview?.();
      const vault = this.app.vault;
      try {
        const [registry, raw, index] = await Promise.all(
          [files.registry, files.profiles, files.index].map((f) =>
            vault.adapter.read(f),
          ),
        );
        if (request !== this.loadRequest) return;
        const resolve = getResolver(JSON.parse(raw));
        this.cat = new Catalog(
          JSON.parse(registry),
          JSON.parse(index),
          resolve,
        );
        this.profiles = new Profiles(raw, this.cat, async (before, after) => {
          const file = vault.getAbstractFileByPath(files.profiles);
          if (!file)
            throw Error(
              "Cannot locate the existing profile configuration in this vault.",
            );
          await vault.process(file, (current) => {
            if (current !== before)
              throw Error(
                "Profile settings changed elsewhere. Reload the manager before saving.",
              );
            return after;
          });
        });
        this.selectProfile(this.profiles.doc.activeProfile);
        const e = this.cat.entities.get(this.selected) ??
          this.cat.index.entities.find(
            (e) => e.markdownPath === this.selected,
          ) ?? this.cat.index.entities.find((e) => e.name === "Aboleth");
        this.selected = e?.entityId;
        this.draw();
      } catch (err) {
        if (request !== this.loadRequest) return;
        this.contentEl.replaceChildren();
        element(this.contentEl, "p", String(err));
        button(this.contentEl, "Retry loading", () => this.load());
      }
    }
    selectProfile(name) {
      this.name = name;
      this.draft = clone(this.profiles.doc.profiles[name]);
      this.dirty = false;
      this.isNew = false;
      this.preview = false;
      this.impact = null;
      this.confirmDelete = false;
      this.alt = null;
    }
    get active() {
      return this.profiles.doc.profiles[this.profiles.doc.activeProfile];
    }
    get effective() {
      return this.preview ? this.draft : this.active;
    }
    changed() {
      this.dirty = true;
      this.preview = false;
      this.impact = null;
      this.alt = null;
      this.draw();
    }
    async save(activate) {
      if (!this.preview) throw Error("Preview this draft before saving.");
      if (!activate && this.name === this.profiles.doc.activeProfile)
        throw Error("Use Save and activate for the active profile.");
      await this.profiles.save(this.name, this.draft, {
        create: this.isNew,
        activate,
      });
      await this.plugin.refreshOtherEditors(this);
      this.selectProfile(this.name);
      this.draw();
      new Notice(
        activate ? "Source profile activated." : "Source profile saved.",
      );
    }
    sources(root) {
      const names = Object.keys(this.profiles.doc.profiles);
      const pick = select(
        root,
        "Edit profile",
        [...names, ...(this.isNew ? [this.name] : [])].map((s) => [s, s]),
        this.name,
        (n) => {
          this.selectProfile(n);
          this.draw();
        },
      );
      pick.disabled = this.dirty;
      const fork = element(root, "div", undefined, "dsm-bar");
      const name = element(fork, "input");
      name.placeholder = "New profile name";
      name.setAttribute("aria-label", "New profile name");
      button(fork, "Create from draft", () => {
        const n = name.value.trim();
        validateName(n);
        if (Object.hasOwn(this.profiles.doc.profiles, n))
          throw Error("A profile already has this name.");
        this.name = n;
        this.isNew = true;
        this.changed();
      });
      element(root, "p", "Drag books into priority order. The highest enabled book with a version of the entry wins. With the drag handle focused, use the Up and Down arrow keys.");
      const library = element(root, "table", undefined, "dsm-library");
      const head = element(element(library, "thead"), "tr");
      for (const title of [
        "Order",
        "Enabled",
        "Source book",
        "Installation",
      ])
        element(head, "th", title);
      const body = element(library, "tbody");
      const manageBooks = this instanceof PluginSettingTab;
      if (manageBooks) element(head, "th", "Manage book");
      const rows = new Map(this.draft.sources.map((s) => [s.sourceId, s]));
      const ordered = [...this.cat.registry.sources].sort(
        (a, b) =>
          (rows.get(a.sourceId)?.priority ?? Infinity) -
          (rows.get(b.sourceId)?.priority ?? Infinity),
      );
      let dragged = null;
      const move = (from, to) => {
        if (from === to || to < 0 || to >= ordered.length) return;
        const books = ordered.slice();
        books.splice(to, 0, books.splice(from, 1)[0]);
        this.draft.sources = books.map(({sourceId}, i) => ({
          enabled: false,
          ...rows.get(sourceId),
          sourceId,
          priority: i + 1,
        }));
        this.changed();
        root.querySelectorAll(".dsm-grip")[to]?.focus();
      };
      const clearMarker = () => {
        const marked = body.querySelector("[data-drop]");
        if (marked) delete marked.dataset.drop;
      };
      for (const [index, s] of ordered.entries()) {
        const row = element(body, "tr"),
          grip = element(element(row, "td"), "button", "⠿", "dsm-grip"),
          cell = element(row, "td"),
          enabled = element(cell, "input");
        grip.type = "button";
        grip.setAttribute("aria-label", "Move " + s.name + ", position " + (index + 1) + " of " + ordered.length);
        grip.title = "Drag to reorder, or use the Up and Down arrow keys";
        grip.onkeydown = (event) => {
          if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          move(index, index + (event.key === "ArrowUp" ? -1 : 1));
        };
        row.draggable = true;
        row.ondragstart = (event) => {
          dragged = index;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", s.sourceId);
        };
        const afterMiddle = (event) => {
          const bounds = row.getBoundingClientRect();
          return event.clientY >= bounds.top + bounds.height / 2;
        };
        row.ondragover = (event) => {
          if (dragged === null) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          clearMarker();
          if (dragged !== index) row.dataset.drop = afterMiddle(event) ? "after" : "before";
        };
        row.ondrop = (event) => {
          if (dragged === null) return;
          event.preventDefault();
          const from = dragged;
          dragged = null;
          clearMarker();
          if (from !== index) move(from, index + Number(afterMiddle(event)) - Number(from < index));
        };
        row.ondragend = () => { dragged = null; clearMarker(); };
        const setting = rows.get(s.sourceId);
        const ensure = () => {
          if (setting) return setting;
          const newSetting = {
            sourceId: s.sourceId,
            enabled: false,
            priority:
              Math.max(0, ...this.draft.sources.map((x) => x.priority)) + 1,
          };
          this.draft.sources.push(newSetting);
          return newSetting;
        };
        enabled.type = "checkbox";
        enabled.checked = !!setting?.enabled;
        enabled.setAttribute("aria-label", "Enable " + s.name);
        enabled.onchange = () => {
          ensure().enabled = enabled.checked;
          this.changed();
        };
        const info = element(row, "td");
        element(info, "strong", s.name);
        element(info, "small", s.sourceId);
        element(row, "td", s.installed ? "Installed" : "Unavailable");
        if (manageBooks) {
          const controls = element(row, "td");
          button(controls, s.installed ? "Refresh" : "Reinstall", () =>
            require("./book-ui.cjs").openBook(this, "refresh", s));
          if (s.installed) button(controls, "Remove", () =>
            require("./book-ui.cjs").openBook(this, "remove", s));
        }
      }
      select(
        root,
        "Display mode",
        [
          ["all-enabled", "All enabled versions"],
          ["primary-only", "Primary version only"],
        ],
        this.draft.displayMode,
        (v) => {
          this.draft.displayMode = v;
          this.changed();
        },
      );
      const actions = element(root, "div", undefined, "dsm-bar");
      button(actions, "Preview changes", () => this.previewDraft());
      button(
        actions,
        "Discard draft",
        () => {
          this.selectProfile(
            this.isNew ? this.profiles.doc.activeProfile : this.name,
          );
          this.draw();
        },
        !this.dirty && !this.preview,
      );
      if (this.preview) {
        const x = this.impact;
        element(
          root,
          "p",
          x.effective +
            " effective previews change; " +
            x.primary +
            " primary versions change; " +
            x.availability +
            " entries change visibility.",
        );
        const controls = element(root, "div", undefined, "dsm-bar");
        if (this instanceof ItemView) button(controls, "Inspect draft results", () => {
          this.tab = "Entities";
          this.draw();
        });
        if (this.isNew || this.name !== this.profiles.doc.activeProfile)
          button(controls, "Save without activating", () => this.save(false));
        button(controls, "Save and activate", () => this.save(true));
      }
      if (!this.isNew && this.name !== this.profiles.doc.activeProfile) {
        button(
          root,
          this.confirmDelete ? "Confirm delete " + this.name : "Delete profile",
          async () => {
            if (!this.confirmDelete) {
              this.confirmDelete = true;
              this.draw();
              return;
            }
            await this.profiles.remove(this.name);
            await this.plugin.refreshOtherEditors(this);
            this.selectProfile(this.profiles.doc.activeProfile);
            this.draw();
          },
        );
        if (this.confirmDelete)
          button(root, "Cancel deletion", () => {
            this.confirmDelete = false;
            this.draw();
          });
      }
    }
    previewDraft() {
      this.cat.resolve("", [], [], this.cat.registry, this.draft);
      this.impact = this.cat.impact(this.active, this.draft);
      this.preview = true;
      this.alt = null;
      this.draw();
    }
  };
  class Manager extends profileEditor(ItemView) {
    getViewType() {
      return VIEW;
    }
    getDisplayText() {
      return "D&D Source Manager";
    }
    getIcon() {
      return "library";
    }
    async onOpen() {
      this.tab = "Sources";
      this.query = "";
      this.diagQuery = "";
      this.page = 0;
      this.inspect = false;
      this.selected = this.app.workspace.getActiveFile()?.path;
      await this.load();
    }
    clearPreview() {
      this.generation = (this.generation ?? 0) + 1;
      if (this.renderer) {
        this.removeChild(this.renderer);
        this.renderer = null;
      }
    }
    async onClose() {
      this.clearPreview();
    }
    draw() {
      this.clearPreview();
      const root = this.contentEl;
      root.replaceChildren();
      root.classList.add("dnd-source-manager");
      element(root, "h2", "Source Manager");
      const bar = element(root, "div", undefined, "dsm-bar");
      element(
        bar,
        "span",
        "Active profile · " + this.profiles.doc.activeProfile,
      );
      if (this.preview) element(bar, "strong", "Previewing " + this.name);
      button(bar, "Reload", () => this.load(), this.dirty);
      const nav = element(root, "nav");
      nav.setAttribute("aria-label", "Source Manager sections");
      for (const name of ["Sources", "Entities", "Diagnostics"]) {
        const b = button(nav, name, () => {
          this.tab = name;
          this.draw();
        });
        b.setAttribute("aria-pressed", String(this.tab === name));
      }
      if (this.tab === "Sources") this.sources(root);
      if (this.tab === "Entities") this.entities(root);
      if (this.tab === "Diagnostics") this.diagnostics(root);
    }
    entities(root) {
      const grid = element(root, "div", undefined, "dsm-grid"),
        side = element(grid, "section"),
        details = element(grid, "section");
      const search = element(side, "input");
      search.type = "search";
      search.placeholder = "Search entity name, path or ID";
      search.setAttribute("aria-label", "Find an entity");
      search.value = this.query;
      const label = element(side, "label"),
        flag = element(label, "input");
      flag.type = "checkbox";
      flag.checked = this.inspect;
      label.append(" Inspect disabled sources");
      flag.onchange = () => {
        this.inspect = flag.checked;
        this.alt = null;
        this.page = 0;
        this.draw();
      };
      const list = element(side, "div");
      const update = () => {
        this.clearPreview();
        details.replaceChildren();
        list.replaceChildren();
        const all = this.cat.search(this.query, this.effective, this.inspect);
        const selected =
          all.find((e) => e.entityId === this.selected) ?? all[0];
        const pages = Math.max(1, Math.ceil(all.length / pageSize));
        this.page = Math.min(this.page, pages - 1);
        element(list, "p", all.length + " matching entries");
        for (const e of all.slice(
          this.page * pageSize,
          (this.page + 1) * pageSize,
        )) {
          const b = button(list, e.name + " · " + e.entityType, () => {
            this.selected = e.entityId;
            this.alt = null;
            update();
          });
          b.classList.add("dsm-result");
          b.title = e.markdownPath;
          b.setAttribute("aria-pressed", String(selected === e));
        }
        if (pages > 1) {
          button(
            list,
            "Previous",
            () => {
              this.page--;
              update();
            },
            this.page === 0,
          );
          element(list, "span", " " + (this.page + 1) + " / " + pages + " ");
          button(
            list,
            "Next",
            () => {
              this.page++;
              update();
            },
            this.page + 1 >= pages,
          );
        }
        if (selected) this.selected = selected.entityId;
        if (selected)
          this.showEntity(details, selected).catch((err) => {
            if (details.isConnected) new Notice(err.message);
          });
      };
      search.oninput = () => {
        this.query = search.value;
        this.alt = null;
        this.page = 0;
        update();
      };
      update();
    }
    async showEntity(root, e) {
      this.clearPreview();
      const generation = this.generation;
      root.replaceChildren();
      element(root, "h3", e.name);
      element(root, "small", e.entityType + " · " + e.markdownPath);
      const profile = this.effective,
        all = this.cat.select(e.entityId, {
          ...profile,
          displayMode: "all-enabled",
        });
      const selected = this.cat.select(e.entityId, profile);
      const primary = all[0]?.version.versionId;
      const enabled = new Set(all.map((x) => x.version.versionId));
      const src = (id) => this.cat.sources.get(id)?.name ?? id;
      const owned = this.cat.owned(e.entityId);
      const disabled = owned.filter((v) => !enabled.has(v.versionId));
      element(
        root,
        "p",
        "Primary: " +
          (all[0] ? src(all[0].version.sourceId) : "No enabled version") +
          " · " +
          disabled.length +
          " disabled or unavailable",
      );
      element(
        root,
        "small",
        (this.inspect ? "Associated sources: " : "Enabled sources: ") +
          (this.inspect
            ? e.sourceIds
            : [...new Set(all.map((item) => item.version.sourceId))]
          )
            .map(src)
            .join(", "),
      );
      const options = owned.filter(
        (v) => enabled.has(v.versionId) || this.inspect,
      );
      const alternate = options.find((v) => v.versionId === this.alt);
      select(
        root,
        "Content",
        [
          ["", "Effective preview"],
          ...options.map((v) => [
            v.versionId,
            src(v.sourceId) +
              " · " +
              (v.versionId === primary
                ? "primary"
                : enabled.has(v.versionId)
                  ? "alternate"
                  : "disabled / unavailable") +
              " · " +
              v.versionId,
          ]),
        ],
        alternate?.versionId ?? "",
        (v) => {
          this.alt = v || null;
          this.showEntity(root, e).catch((err) => new Notice(err.message));
        },
      );
      const target = element(root, "div");
      const file = this.app.vault.getAbstractFileByPath(e.markdownPath);
      if (!file) {
        element(target, "p", "Canonical note is missing.");
        return;
      }
      let neutral;
      try {
        neutral = this.cat.neutral(e, await this.app.vault.read(file));
      } catch (err) {
        if (generation === this.generation) element(target, "p", err.message);
        return;
      }
      if (generation !== this.generation) return;
      const renderer = new Component();
      this.renderer = renderer;
      this.addChild(renderer);
      const render = async (raw, where) => {
        const card = element(
          where,
          "div",
          undefined,
          "markdown-rendered markdown-preview-view",
        );
        for (const cls of e.metadata.cssclasses ?? [])
          if (typeof cls === "string" && /^[\w-]+$/.test(cls))
            card.classList.add(cls);
        await MarkdownRenderer.render(
          this.app,
          raw,
          card,
          e.markdownPath,
          renderer,
        );
      };
      for (const text of neutral) {
        element(target, "small", "Source-neutral notes");
        await render(text, target);
        if (generation !== this.generation) return;
      }
      if (!selected.length && !alternate)
        element(target, "p", "No source version is enabled.");
      for (const item of alternate
        ? [this.cat.version(e.entityId, alternate.versionId)]
        : selected) {
        const section = element(target, "section");
        section.dataset.sourceId = item.version.sourceId;
        element(
          section,
          "h4",
          src(item.version.sourceId) +
            " · " +
            (item.version.versionId === primary
              ? "Primary"
              : enabled.has(item.version.versionId)
                ? "Alternate"
                : "Disabled / unavailable"),
        );
        if (!item.blocks.length)
          element(
            section,
            "p",
            "Source listed without a confirmed content block. Review the provenance diagnostics.",
          );
        for (const b of item.blocks) {
          await render(b.raw, section);
          if (generation !== this.generation) return;
        }
      }
    }
    diagnostics(root) {
      const label = element(root, "label");
      const include = element(label, "input");
      include.type = "checkbox";
      include.checked = !!this.diagnosticAll;
      label.append(" Inspect diagnostics from disabled sources");
      const q = element(root, "input");
      q.type = "search";
      q.placeholder = "Filter diagnostics by path or issue";
      q.setAttribute("aria-label", "Filter diagnostics");
      q.value = this.diagQuery;
      const list = element(root, "section");
      let limit = pageSize;
      const update = () => {
        list.replaceChildren();
        const key = q.value.toLowerCase();
        const rows = this.cat
          .diagnostics(this.effective, this.diagnosticAll)
          .filter((d) => (d.path + " " + d.text).toLowerCase().includes(key));
        element(list, "p", rows.length + " diagnostic records");
        for (const d of rows.slice(0, limit)) {
          const el = element(list, "p");
          element(el, "strong", d.path);
          element(el, "small", d.text);
        }
        if (rows.length > limit)
          button(list, "Show more", () => {
            limit += pageSize;
            update();
          });
      };
      q.oninput = () => {
        this.diagQuery = q.value;
        limit = pageSize;
        update();
      };
      include.onchange = () => {
        this.diagnosticAll = include.checked;
        limit = pageSize;
        update();
      };
      update();
    }
  }
  class SourceSettings extends profileEditor(PluginSettingTab) {
    display() {
      this.visible = true;
      this.contentEl = this.containerEl;
      this.contentEl.replaceChildren();
      element(this.contentEl, "p", "Loading source profiles…");
      return this.load();
    }
    hide() {
      this.visible = false;
      this.loadRequest++;
    }
    draw() {
      const root = this.containerEl;
      root.replaceChildren();
      root.classList.add("dnd-source-manager");
      element(root, "h2", "D&D Source Manager");
      button(root, "Add book from PDF", () => require("./book-ui.cjs").openBook(this, "add"));
      element(root, "p", "Active profile: " + this.profiles.doc.activeProfile);
      element(root, "p", "Choose a profile to edit, or enter a new name to copy its settings.");
      this.sources(root);
      if (!this.preview) element(root, "p", "Preview changes to review their impact and unlock the save options.");
    }
  }
  return class SourceManager extends Plugin {
    async refreshOtherEditors(origin) {
      const others = this.app.workspace.getLeavesOfType(VIEW).map((leaf) => leaf.view);
      if (this.settingsTab.visible) others.push(this.settingsTab);
      await Promise.all(others.filter((v) => v !== origin && !v.dirty && !v.preview).map((v) => v.load()));
    }
    onload() {
      require("./note-display.cjs").install(this, model, getResolver);
      this.settingsTab = new SourceSettings(this.app, this);
      this.settingsTab.plugin = this;
      this.addSettingTab(this.settingsTab);
      this.registerView(VIEW, (leaf) => {
        const view = new Manager(leaf);
        view.plugin = this;
        return view;
      });
      const open = async () => {
        const ws = this.app.workspace;
        let leaf = ws.getLeavesOfType(VIEW)[0];
        if (!leaf) {
          leaf = ws.getLeaf("tab");
          await leaf.setViewState({ type: VIEW, active: true });
        }
        await ws.revealLeaf(leaf);
        return leaf.view;
      };
      this.addCommand({
        id: "open",
        name: "Open Source Manager",
        callback: open,
      });
      this.addRibbonIcon("library", "Open D&D Source Manager", open);
      const picker = (id, name, items, label, choose) => {
        this.addCommand({
          id,
          name,
          callback: async () => {
            const view = await open();
            if (!view?.profiles) return;
            const entries = items(view);
            if (!entries.length) {
              new Notice("No available choices.");
              return;
            }
            const { FuzzySuggestModal } = require("obsidian");
            const modal = new (class extends FuzzySuggestModal {
              getItems() {
                return entries;
              }
              getItemText(item) {
                return label(item);
              }
              onChooseItem(item) {
                choose(view, item);
              }
            })(this.app);
            modal.modalEl.classList.add("dsm-picker");
            modal.setPlaceholder(name);
            modal.open();
          },
        });
      };
      picker(
        "preview-profile",
        "Preview a saved source profile",
        (v) => Object.keys(v.profiles.doc.profiles),
        (n) => n,
        (v, n) => {
          if (v.dirty) {
            new Notice("Save or discard the current draft first.");
            return;
          }
          v.selectProfile(n);
          v.tab = "Entities";
          v.previewDraft();
        },
      );
      picker(
        "find-entity",
        "Find a source-aware entity",
        (v) => v.cat.search("", v.effective, v.inspect),
        (e) => e.name + " · " + e.markdownPath,
        (v, e) => {
          v.tab = "Entities";
          v.selected = e.entityId;
          v.query = e.entityId;
          v.alt = null;
          v.page = 0;
          v.draw();
        },
      );
      picker(
        "inspect-version",
        "Inspect a version of the selected entity",
        (v) => {
          if (v.tab !== "Entities" || !v.selected) return [];
          const versions = v.inspect
            ? v.cat.owned(v.selected)
            : v.cat
                .select(v.selected, {
                  ...v.effective,
                  displayMode: "all-enabled",
                })
                .map((x) => x.version);
          return versions.map((version) => ({
            version,
            title:
              (v.cat.sources.get(version.sourceId)?.name ?? version.sourceId) +
              " · " +
              version.versionId,
          }));
        },
        (item) => item.title,
        (v, item) => {
          v.alt = item.version.versionId;
          v.draw();
        },
      );
    }
  };
};
