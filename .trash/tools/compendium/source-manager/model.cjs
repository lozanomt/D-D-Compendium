"use strict";
const clone = (value) => structuredClone(value);
const { createHash } = require("node:crypto");
const ROOT = "tools/compendium/";
const files = {
  registry: ROOT + "config/sources.json",
  profiles: ROOT + "config/profiles.json",
  index: ROOT + "derived/index.json",
};

function group(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[key])) groups.set(row[key], []);
    groups.get(row[key]).push(row);
  }
  return groups;
}
function validateName(name) {
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name !== name.trim() ||
    name.length > 100 ||
    ["__proto__", "constructor", "prototype"].includes(name)
  )
    throw Error("Choose a valid profile name (1–100 characters).");
}
function validateDocument(doc, registry, resolve) {
  if (
    doc?.schemaVersion !== 1 ||
    !doc.profiles ||
    Array.isArray(doc.profiles) ||
    !Object.hasOwn(doc.profiles, doc.activeProfile)
  )
    throw Error("Invalid profile document or active profile.");
  for (const [name, profile] of Object.entries(doc.profiles)) {
    validateName(name);
    if (!Array.isArray(profile?.sources))
      throw Error("Invalid sources for " + name);
    resolve("", [], [], registry, profile);
  }
}
class Catalog {
  constructor(registry, index, resolve) {
    if (registry?.schemaVersion !== 1 || index?.schemaVersion !== 1)
      throw Error(
        "Unsupported registry or index schema. Rebuild the foundation index.",
      );
    this.registry = registry;
    this.resolve = resolve;
    this.index = index;
    this.sources = new Map(registry.sources.map((s) => [s.sourceId, s]));
    if (this.sources.size !== registry.sources.length)
      throw Error("Duplicate source ID in registry.");
    this.entities = new Map(index.entities.map((e) => [e.entityId, e]));
    this.blocks = new Map(index.blocks.map((b) => [b.blockId, b]));
    this.versions = group(index.versions, "entityId");
    const versionSources = new Map(
      index.versions.map((v) => [v.versionId, v.sourceId]),
    );
    this.entitiesByPath = new Map(
      index.entities.map((e) => [e.markdownPath, e]),
    );
    this.issues = index.diagnostics.map((d) => ({
      path: d.file,
      text: d.message,
      sourceId: registry.sources.find(
        (s) =>
          d.message.includes(s.sourceId) ||
          d.message.endsWith("under " + s.name),
      )?.sourceId,
    }));
    for (const r of index.relationships)
      if (!r.targetEntityId)
        this.issues.push({
          path:
            this.entities.get(r.sourceEntityId)?.markdownPath ??
            r.sourceEntityId,
          sourceId: versionSources.get(r.sourceVersionId),
          text:
            (r.metadata.status ?? "Unresolved") +
            " relationship: " +
            r.metadata.target,
        });
    for (const [eid, versions] of this.versions) {
      for (const [source, items] of group(versions, "sourceId")) {
        const path = this.entities.get(eid)?.markdownPath ?? eid;
        for (const item of items) {
          if (!item.blockIds.length)
            this.issues.push({
              path,
              sourceId: source,
              text:
                "Missing confirmed provenance or card boundary for " + source,
            });
          for (const id of item.blockIds) {
            const block = this.blocks.get(id);
            if (
              !block ||
              block.versionId !== item.versionId ||
              block.sourceId !== source
            )
              this.issues.push({
                path,
                sourceId: source,
                text: "Conflicting or missing block identity: " + id,
              });
            else if (
              !/^>\s*\*\*Source:\*\*/im.test(block.raw) &&
              !block.sourcePage &&
              !block.sourceSection
            )
              this.issues.push({
                path,
                sourceId: source,
                text:
                  "No recognized source citation or indexed page/section for " +
                  id,
              });
          }
        }
        if (!this.sources.has(source))
          this.issues.push({ path, text: "Unknown source: " + source });
        if (items.length > 1)
          this.issues.push({
            path,
            text:
              "Multiple versions from " +
              source +
              "; stable version ID determines order.",
          });
      }
    }
  }
  owned(eid) {
    return this.versions.get(eid) ?? [];
  }
  diagnostics(profile, includeDisabled = false) {
    if (includeDisabled) return this.issues;
    const enabled = new Set(
      profile.sources
        .filter((s) => s.enabled && this.sources.get(s.sourceId)?.installed)
        .map((s) => s.sourceId),
    );
    return this.issues.filter((d) => {
      if (d.sourceId && this.sources.has(d.sourceId))
        return enabled.has(d.sourceId);
      const e = this.entitiesByPath.get(d.path);
      return !e || e.sourceIds.some((s) => enabled.has(s));
    });
  }
  select(eid, profile) {
    const versions = this.owned(eid).filter((v) =>
      this.sources.has(v.sourceId),
    );
    const blocks = versions.flatMap((v) =>
      v.blockIds.map((id) => this.blocks.get(id)).filter(Boolean),
    );
    return this.resolve(eid, versions, blocks, this.registry, profile);
  }
  // Inspection and pinned instances select an existing whole version independent of a profile.
  version(eid, vid) {
    const version = this.owned(eid).find((v) => v.versionId === vid);
    if (!version)
      throw Error("Version does not belong to the selected entity.");
    const blocks = version.blockIds.map((id) => {
      const b = this.blocks.get(id);
      if (!b || b.sourceId !== version.sourceId || b.versionId !== vid)
        throw Error("Conflicting block ownership: " + id);
      return b;
    });
    return { version, blocks };
  }
  instance(instance, profile) {
    const versions = instance.versionId
      ? [this.version(instance.entityId, instance.versionId)]
      : this.select(instance.entityId, profile);
    return {
      instanceId: instance.instanceId,
      versions,
      overrides: clone(instance.overrides),
    };
  }
  search(query, profile, inspectDisabled = false) {
    const enabled = new Set(
      profile.sources
        .filter((s) => s.enabled && this.sources.get(s.sourceId)?.installed)
        .map((s) => s.sourceId),
    );
    const q = query.trim().toLowerCase();
    return this.index.entities.filter(
      (e) =>
        (!q ||
          e.markdownPath.toLowerCase().includes(q) ||
          e.entityId === q ||
          this.index.aliases[q] === e.entityId) &&
        (inspectDisabled ||
          this.owned(e.entityId).some((v) => enabled.has(v.sourceId))),
    );
  }
  impact(active, draft) {
    let availability = 0,
      primary = 0,
      effective = 0;
    for (const e of this.index.entities) {
      const a = this.select(e.entityId, active).map((v) => v.version.versionId),
        b = this.select(e.entityId, draft).map((v) => v.version.versionId);
      if (Boolean(a.length) !== Boolean(b.length)) availability++;
      if (a[0] !== b[0]) primary++;
      if (JSON.stringify(a) !== JSON.stringify(b)) effective++;
    }
    return { availability, primary, effective };
  }
  neutral(e, text) {
    // Explicit note sections only. An unparsed publication card is never neutral.
    const bytes = Buffer.from(text);
    if (
      createHash("sha256").update(bytes).digest("hex") !==
      this.index.hashes[e.markdownPath]
    )
      throw Error(
        "Canonical note changed since indexing. Rebuild the index before previewing it.",
      );
    const spans = this.owned(e.entityId)
      .flatMap((v) => this.version(e.entityId, v.versionId).blocks)
      .sort((a, b) => a.start - b.start);
    const parts = [];
    let pos = 0;
    for (const b of spans) {
      if (b.start < pos || bytes.subarray(b.start, b.end).toString() !== b.raw)
        throw Error("Index block range mismatch.");
      parts.push(bytes.subarray(pos, b.start).toString());
      pos = b.end;
    }
    parts.push(bytes.subarray(pos).toString());
    const notes = [];
    for (const part of parts) {
      let section = null,
        fence = "";
      for (const line of part
        .replace(/<!-- dnd:block:(?:start|end)\b[\s\S]*?-->/g, "")
        .split(/\r?\n/)) {
        if (!fence && /^#{1,2}\s/.test(line)) {
          if (section) notes.push(section.join("\n").trim());
          section =
            /^## (?:Notes|User Notes|Campaign Notes|Personal Notes)\s*$/i.test(
              line,
            )
              ? []
              : null;
        }
        if (section) section.push(line);
        const token = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (token && !fence) fence = token;
        else if (token && token[0] === fence[0] && token.length >= fence.length)
          fence = "";
      }
      if (section) notes.push(section.join("\n").trim());
    }
    return notes;
  }
}
class Profiles {
  constructor(raw, catalog, replace) {
    this.raw = raw;
    this.doc = JSON.parse(raw);
    this.catalog = catalog;
    this.replace = replace;
    validateDocument(this.doc, catalog.registry, catalog.resolve);
  }
  async commit(edit) {
    if (this.busy) throw Error("A profile save is in progress.");
    this.busy = true;
    try {
      const doc = clone(this.doc);
      edit(doc);
      validateDocument(doc, this.catalog.registry, this.catalog.resolve);
      const next = JSON.stringify(doc, null, 2) + "\n";
      await this.replace(this.raw, next);
      this.raw = next;
      this.doc = doc;
    } finally {
      this.busy = false;
    }
  }
  save(name, profile, { create = false, activate = false } = {}) {
    validateName(name);
    return this.commit((doc) => {
      if (create === Object.hasOwn(doc.profiles, name))
        throw Error(
          create
            ? "A profile already has this name."
            : "Profile no longer exists.",
        );
      doc.profiles[name] = clone(profile);
      if (activate) doc.activeProfile = name;
    });
  }
  remove(name) {
    return this.commit((doc) => {
      if (name === doc.activeProfile || !Object.hasOwn(doc.profiles, name))
        throw Error("Select a different active profile before deletion.");
      delete doc.profiles[name];
    });
  }
}
module.exports = { Catalog, Profiles, files, validateName, clone };
