import { formatBook } from "./book-markdown.mjs";
import { bookTargets, linkBookMentions } from "./book-mentions.mjs";
import { sourceNavigation } from "./book-navigation.mjs";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseDocument } from "yaml";
import { build } from "../src/index-builder.ts";
import { policy, character } from "../src/protection.ts";
import { id, sha } from "../src/validation.ts";
import { frontmatter, decode } from "../src/frontmatter.ts";

export const registryFile = "tools/compendium/config/sources.json";
export const profileFile = "tools/compendium/config/profiles.json";
export const indexFile = "tools/compendium/derived/index.json";
export const identityFile = "tools/compendium/state/component-identities.json";
export const json = (value) =>
  Buffer.from(JSON.stringify(value, null, 2) + "\n");
const normalized = (value) =>
  value.normalize("NFKC").replaceAll("’", "'").trim().toLowerCase();
function newEntityId(source, type, name) {
  // RFC 4122 URL-namespace UUIDv5, allocated only after vault matching.
  const namespace = Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex");
  const bytes = createHash("sha1")
    .update(namespace)
    .update(JSON.stringify(["dnd-compendium", source, type, name]))
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
const safeName = (s) =>
  typeof s === "string" &&
  s.length > 0 &&
  s.length <= 120 &&
  !/[\x00-\x1f<>:"/\\|?*#^[\]{}!\x7f]/.test(s) &&
  !/[. ]$/.test(s) &&
  !/^(?:\.|con|aux|nul|prn|com\d|lpt\d)(?:\.|$)/i.test(s);
export function location(root, rel) {
  if (
    typeof rel !== "string" ||
    rel.includes("\\") ||
    rel
      .split("/")
      .some(
        (s) => !s || s === "." || s === ".." || /[:\x00-\x1f]|[. ]$/.test(s),
      )
  )
    throw Error("Unsafe vault path");
  let p = root;
  for (const segment of rel.split("/")) {
    p = path.join(p, segment);
    let st;
    try {
      st = fs.lstatSync(p);
    } catch (e) {
      if (e.code === "ENOENT") continue;
      throw e;
    }
    if (
      st.isSymbolicLink() ||
      (!st.isDirectory() && (!st.isFile() || st.nlink !== 1))
    )
      throw Error("Linked or unsupported path: " + rel);
  }
  return p;
}
const escapeText = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/([\\\x60*_#[\]|!~=])/g, "\\$1");
function definition(card) {
  const { kind, name, level } = card;
  const directories = {
    creature: "Creatures",
    spell: "Spells/" + (level ? "Level " + level : "Cantrip"),
    item: "Items/Magic Items",
    condition: "Rules/Conditions",
    class: "Character Options/Classes/" + name,
    species: "Character Options/Species",
    background: "Character Options/Backgrounds",
    feat: "Character Options/Feats",
  };
  const rarity = card.lines
    .slice(1, 3)
    .join(" ")
    .match(
      /,\s*(Very Rare|Uncommon|Common|Rare|Legendary|Artifact|Varies)\b/i,
    )?.[1]
    .toLowerCase();
  const tiers = [
    "Varies",
    "Common",
    "Uncommon",
    "Rare",
    "Very Rare",
    "Legendary",
    "Artifact",
  ];
  if (kind === "item" && rarity) {
    const tier = tiers.findIndex((t) => t.toLowerCase() === rarity);
    directories.item += "/0" + tier + ") " + tiers[tier];
  }
  const feats = ["Origin", "General", "Fighting Style", "Epic Boon"];
  const feat = feats.findIndex((f) => card.lines[1]?.startsWith(f + " Feat"));
  if (kind === "feat" && feat >= 0)
    directories.feat += "/0" + (feat + 1) + ") " + feats[feat] + " Feats";
  directories.gear = "Items/Adventuring Gear";
  directories.pack = "Items/Gear Packs";
  directories.poison = "Items/Poison";
  directories.tool = card.parent === "artisan" ? "Items/Tools/Artisan's Tools" : "Items/Tools";
  directories.lore = "Lore";
  directories.trap = "Rules/Traps";
  if (
    kind === "weapon" &&
    [
      "Simple Melee",
      "Simple Ranged",
      "Martial Melee",
      "Martial Ranged",
    ].includes(card.parent)
  )
    directories.weapon = "Items/Weapons/" + card.parent;
  if (kind === "armor" && ["Light", "Medium", "Heavy"].includes(card.parent))
    directories.armor = "Items/Armor/" + card.parent;
  if (kind === "armor" && card.parent === "Shield")
    directories.armor = "Items/Armor";
  directories.action = "Rules/Actions";
  directories.rule = "Rules/Common Terms";
  directories.subclass = safeName(card.parent)
    ? "Character Options/Classes/" + card.parent + "/" + name
    : null;
  const type =
    {
      class: "character-option",
      subclass: "character-option",
      species: "character-option",
      background: "character-option",
      feat: "character-option",
      condition: "rule",
      action: "rule",
      gear: "item",
      pack: "item",
      tool: "item",
      poison: "item",
      trap: "rule",
      weapon: "item",
      armor: "item",
    }[kind] ?? kind;
  return { type, dir: directories[kind] };
}
function cardText(card, src, eid, heading, legacy = false, terms) {
  const version = id("version", eid, src.sourceId),
    block = id("block", version, "card"),
    p = card.pages[0],
    kind = card.kind === "creature" ? "statblock" : "info";
  const lines = card.lines.slice(1),
    bodyLines = [];
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i],
      ability = /^(Str|Int)\s/.test(s)
        ? [
            ...s.matchAll(
              /\b(Str|Dex|Con|Int|Wis|Cha)\s+(\d+)\s+([+−-]?\d+)\s+([+−-]?\d+)/gi,
            ),
          ]
        : [];
    if (card.kind === "creature" && ability.length === 3) {
      if (ability[0][1] === "Str")
        bodyLines.push(
          "| | | MOD | SAVE | | | MOD | SAVE | | | MOD | SAVE |",
          "|:--|--:|--:|--:|:--|--:|--:|--:|:--|--:|--:|--:|",
        );
      bodyLines.push(
        "| " +
          ability
            .map(
              (m) =>
                "**" +
                m[1] +
                "** | " +
                m
                  .slice(2)
                  .map((x) => x.replace("−", "-"))
                  .join(" | "),
            )
            .join(" | ") +
          " |",
      );
      continue;
    }
    if (card.kind === "creature" && /^MOD\s+SAVE/i.test(s)) continue;
    const ac = s.match(/^AC\s+(.+?)\s+Initiative\s+(.+)$/);
    if (ac) {
      bodyLines.push(
        "**AC:** " + escapeText(ac[1]),
        "**Initiative:** " + escapeText(ac[2]),
      );
      continue;
    }
    const field = s.match(
      /^(Casting Time|Duration|Components|Range|HP|AC|Speed|Skills|Immunities|Resistances|Vulnerabilities|Gear|Senses|Languages|CR):?\s+(.+)$/,
    );
    if (field) {
      bodyLines.push("**" + field[1] + ":** " + escapeText(field[2]));
      continue;
    }
    if (
      card.kind === "creature" &&
      /^(Traits|Actions|Bonus Actions|Reactions|Legendary Actions)$/.test(s)
    ) {
      bodyLines.push("", "#### " + s, "");
      continue;
    }
    const abilityName =
      card.kind === "creature" &&
      s.match(/^([A-Z][\w ’'()/,–-]{1,56})\. (.+)$/);
    bodyLines.push(
      abilityName
        ? "***" +
            escapeText(abilityName[1]) +
            ".*** " +
            escapeText(abilityName[2])
        : escapeText(s),
    );
  }
  let body = legacy ? bodyLines.map((s) => "> " + s).join("  \n") : cardParagraphs(bodyLines, card.kind);
  if (!legacy && terms && card.kind === "creature")
    body = body.replace(terms, label => "[[" + label + "|" + label + "]]");
  return [
    "<!-- dnd:block:start",
    "block_id: " + block,
    "version_id: " + version,
    "source_id: " + src.sourceId,
    "type: " + (kind === "statblock" ? kind : definition(card).type),
    "schema_version: 1",
    "source_page: " + p,
    "-->",
    "## " + heading,
    "",
    "> [!" + kind + "]",
    "> ### " + escapeText(card.name),
    ">",
    body,
    ">",
    "> **Source:** [[" +
      src.pdfPath +
      "#page=" +
      p +
      "|" +
      heading +
      ", p. " +
      card.pages.join(", ") +
      "]]",
    "<!-- dnd:block:end -->",
    "",
  ].join("\n");
}
function cardParagraphs(lines, kind) {
  const paragraphs = [];
  let current = "";
  const flush = () => {
    if (current) paragraphs.push(current);
    current = "";
  };
  for (const [i,line] of lines.entries()) {
    if (!line) { flush(); continue; }
    if (line.startsWith("|")) {
      flush();
      if (paragraphs.at(-1)?.startsWith("|")) paragraphs[paragraphs.length-1] += "\n" + line;
      else paragraphs.push(line);
      continue;
    }
    if (i === 0 && ["creature","spell","item"].includes(kind)) {
      current = "*" + line + "*";
      flush();
      continue;
    }
    const startsField = line.startsWith("**") || line.startsWith("#### ") ||
      /^[A-Z][A-Za-z ]{1,30}: /.test(line);
    if (/^\*\*Duration:\*\*/.test(current) && /^[A-Z]/.test(line)) flush();
    if (startsField || (/[.!?]$/.test(current) && /^[A-Z]/.test(line))) flush();
    if (current.startsWith("#### ")) flush();
    if (current.endsWith("-") && /^[a-z]/.test(line)) {
      current = current.slice(0,-1) + line;
    } else {
      current += (current ? " " : "") + line;
    }
    if (line.startsWith("#### ")) flush();
  }
  flush();
  return paragraphs.map(p => p.split("\n").map(l => "> "+l).join("\n")).join("\n>\n");
}
// Change only the two source-list YAML values. Preserve unknown keys and all body bytes.
function lists(text, sourceId, heading, add) {
  const { raw, metadata } = frontmatter(text),
    prefix = raw.match(/^\uFEFF?---[^\n]*\n/)[0],
    yaml = raw.slice(prefix.length).replace(/^---[ \t]*\r?\n?$/m, "");
  const doc = parseDocument(yaml),
    edits = [];
  for (const [key, value] of [
    ["source_ids", sourceId],
    ["source_versions", heading],
  ]) {
    const existing = metadata[key] ?? [];
    if (!Array.isArray(existing) || existing.some((x) => typeof x !== "string"))
      throw Error("Nonstandard " + key);
    const next = add
      ? [...new Set([...existing, value])]
      : existing.filter((x) => x !== value);
    if (JSON.stringify(existing) === JSON.stringify(next)) continue;
    const node = doc.get(key, true);
    if (
      node &&
      (!node.range ||
        node.comment ||
        node.items?.some((it) => it.comment || it.commentBefore))
    )
      throw Error("Annotated source list requires review");
    const nl = raw.includes("\r\n") ? "\r\n" : "\n";
    if (node) {
      const [a, b] = node.range,
        old = yaml.slice(a, b);
      edits.push([a, b, JSON.stringify(next) + (old.endsWith("\n") ? nl : "")]);
    } else
      edits.push([
        yaml.length,
        yaml.length,
        key + ": " + JSON.stringify(next) + nl,
      ]);
  }
  let changed = text;
  for (const [a, b, v] of edits.sort((a, b) => b[0] - a[0]))
    changed =
      changed.slice(0, prefix.length + a) +
      v +
      changed.slice(prefix.length + b);
  frontmatter(changed);
  return changed;
}
export function planBook(root, request, layout, pdfBytes) {
  if (request.mode === "refresh" && request.reviewedScanOnly && layout?.opticalPages?.length) {
    const scanned = new Set(layout.opticalPages);
    const cards = layout.cards.filter(card => !card.pages.some(p => scanned.has(p)) ||
      // Only records loaded from a fingerprint-bound visual review carry this field.
      card.visuallyReviewed === true);
    layout = {...layout,cards,review:[...layout.review,
      {title:"Scan review scope",reason:(layout.cards.length-cards.length)+" additional candidate cards deferred by the selected refresh scope."}]};
  }
  const read = (rel) => {
    const p = location(root, rel);
    return fs.existsSync(p) ? fs.readFileSync(p) : null;
  };
  const parse = (rel) => JSON.parse(read(rel));
  const registry = parse(registryFile),
    profiles = parse(profileFile),
    sid = request.sourceId,
    removing = request.mode === "remove";
  if (
    !["add", "refresh", "remove"].includes(request.mode) ||
    !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(sid)
  )
    throw Error("Invalid book action or source ID");
  let src = registry.sources.find((s) => s.sourceId === sid);
  if (!src) {
    if (request.mode !== "add" || !safeName(request.name))
      throw Error("A new book requires a valid title and source ID");
    const folder = "Sources/5.5e/" + request.name;
    if (fs.existsSync(location(root, folder)))
      throw Error("Existing source folder needs explicit registration");
    src = {
      sourceId: sid,
      name: request.name,
      installed: true,
      manifestPath: folder + "/source-manifest.json",
      pdfPath: folder + "/" + request.name + ".pdf",
    };
    registry.sources.push(src);
  }
  if (!safeName(src.name)) throw Error("Unsupported source title");
  const folder = path.posix.dirname(src.manifestPath);
  if (!folder.startsWith("Sources/") || !src.pdfPath?.startsWith(folder + "/"))
    throw Error("Invalid registered source directory");
  src.documentPath ??=
    folder + "/" + path.posix.basename(src.pdfPath, ".pdf") + ".md";
  for (const rel of [src.manifestPath, src.pdfPath, src.documentPath]) {
    if (
      path.posix.dirname(rel) !== folder ||
      registry.sources.some(
        (other) =>
          other !== src &&
          [other.pdfPath, other.manifestPath, other.documentPath].includes(rel),
      )
    )
      throw Error("Overlapping source resources");
  }
  const oldManifest = read(src.manifestPath),
    manifest = oldManifest
      ? JSON.parse(oldManifest)
      : { source_id: sid, book: src.name, entities: [] };
  if (manifest.source_id !== sid || !Array.isArray(manifest.entities))
    throw Error("Invalid manifest");
  const ledger = manifest.book_import ?? { cards: {} },
    owned = { ...ledger.cards };
  const assets = { ...ledger.assets };
  const assetPath = (name) => {
    if (!/^[a-f0-9]{64}\.(?:png|jpe?g|jp2|tiff?|bmp|gif)$/.test(name))
      throw Error("Unsupported book artwork path");
    return folder + "/Artwork/" + name;
  };
  const operations = [],
    review = [],
    blocked = [],
    guard = policy(root);
  const change = (rel, bytes, expected) => {
    const prior = read(rel);
    if (expected !== undefined && !(prior === expected || (prior && expected && prior.equals(expected))))
      throw Error("File changed while building the preview: " + rel);
    if (bytes !== null && !Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
    if (
      (prior?.equals(bytes ?? Buffer.alloc(0)) && bytes !== null) ||
      (prior === null && bytes === null)
    )
      return;
    if (operations.some((o) => o.path.toLowerCase() === rel.toLowerCase()))
      throw Error("Overlapping operation " + rel);
    operations.push({
      path: rel,
      before: prior === null ? null : sha(prior),
      after: bytes === null ? null : sha(bytes),
      bytes,
    });
  };
  const initial = parse(identityFile).identities;
  // Rebuild from disk for path/alias matching; extraction has already completed.
  const { index } = build(root, initial);
  const belongsToEntity = (eid, blockId) =>
    index.versions.some(
      (v) =>
        v.entityId === eid &&
        v.sourceId === sid &&
        v.blockIds.includes(blockId),
    );
  const byId = new Map(index.entities.map((e) => [e.entityId, e])),
    byPath = new Map(
      index.entities.map((e) => [e.markdownPath.toLowerCase(), e]),
    );
  const fail = (name, reason) => review.push({ title: name, reason });
  let heading = manifest.entities.find((r) => r.section)?.section ?? src.name;
  if (!safeName(heading)) throw Error("Unsupported source heading");
  const baseline = ".vault-backups/gate3-live-baseline-1795009469271/";
  const accepted = !removing && read(baseline+"baseline.json");
  const acceptedFiles = accepted ? JSON.parse(accepted).files : {};
  const glossary = [...new Set((layout?.cards ?? []).filter(c => c.kind === "condition" ||
    (c.kind === "rule" && ["Hit Points","Passive Perception","Difficult Terrain"].includes(c.name)))
    .map(c => c.name).filter(name => /^[A-Za-z][A-Za-z ]+$/.test(name)))];
  const terms = glossary.length ? new RegExp("\\b(?:"+glossary.sort((a,b)=>b.length-a.length).join("|")+")\\b","g") : null;
  const samePDF = !removing && (ledger.pdfHash ?? manifest.pdf_sha256) === sha(pdfBytes);
  function acceptedCard(file, blockId, versionId, page) {
    if (!samePDF || !acceptedFiles[file]) return null;
    const original = read(baseline+file);
    if (!original || sha(original) !== acceptedFiles[file]) return null;
    const span = locate(decode(original), blockId);
    const fields = span?.raw.split("-->")[0].split(/\r?\n/) ?? [];
    return fields.includes("source_id: "+sid) && fields.includes("version_id: "+versionId) &&
      fields.includes("source_page: "+page) ? span : null;
  }
  function update(card, e, file, eid, receipt, legacyName) {
    const buf = read(file),
      old = buf ? decode(buf) : "",
      nl = old.includes("\r\n") ? "\r\n" : "\n",
      block = cardText(card, src, eid, heading, false, terms).replaceAll("\n", nl);
    const versionId = id("version", eid, sid), expectedBlock = id("block", versionId, "card");
    const bookLink = "> **Source book:** [[" + src.documentPath.replace(/\.md$/i,"") + "#^" + versionId + "|" + heading + "]]";
    const withNavigation = raw => raw.includes(bookLink) ? raw :
      raw.replace(/^> \*\*Source:\*\*/m, () => bookLink + nl + ">" + nl + "> **Source:**");
    let managed = withNavigation(block);
    const archived = acceptedCard(file,expectedBlock,versionId,card.pages[0]);
    // Receipts created before the paragraph renderer fingerprinted the old
    // rendered Markdown. Compare that representation for backward compatibility.
    const oldFormatHash = () => sha(cardText(card,src,eid,heading,true).replaceAll("\n",nl));
    if (!guard.eligible(file, !buf) || character(block))
      throw Error("Protected path or protected content");
    let next;
    // A source listed in YAML can outlive its entire card. Prove absence rather
    // than treating a surviving metadata row as proof of surviving prose.
    let missingCard = false;
    if (buf && e && !index.versions.some(v => v.entityId === eid && v.sourceId === sid && v.blockIds.length)) {
      const records = manifest.entities.filter(r =>
        (r.entity_id === eid || index.aliases[r.entity_id] === eid) &&
        r.entity.replace(/\.md$/i, "") + ".md" === file && r.section === heading);
      const expectedId = id("block", id("version", eid, sid), "card");
      if (records.length === 1 && (!receipt || receipt.blockId === expectedId)) {
        let remainder = old.slice(frontmatter(old).bodyStart);
        for (const version of index.versions.filter(v => v.entityId === eid && v.sourceId !== sid)) {
          for (const bid of version.blockIds) {
            const other = locate(old, bid);
            if (other) remainder = remainder.replace(other.raw, "");
          }
        }
        missingCard = remainder.trim() === "# " + e.name;
      }
    }
    const existing = buf && locate(old, expectedBlock);
    const matchesReceipt = !receipt || (receipt.blockId === expectedBlock &&
      (receipt.blockHash === sha(managed) || receipt.blockHash === sha(block) || receipt.blockHash === oldFormatHash() ||
        (archived && receipt.blockHash === sha(archived.raw))));
    if (missingCard && receipt?.adopted && samePDF && /^[a-f0-9]{64}$/.test(receipt.blockHash)) {
      const saved = read(".vault-backups/authored-source-cards/" + receipt.blockHash + ".md");
      if (saved && sha(saved) === receipt.blockHash && locate(decode(saved),expectedBlock)?.raw === decode(saved)) {
        change(file,lists(old,sid,heading,true)+nl+decode(saved));
        return;
      }
    }
    if (archived && matchesReceipt && (missingCard || (!receipt?.adopted && existing?.raw === archived.raw))) {
      if (missingCard) change(file, lists(old,sid,heading,true)+nl+archived.raw);
      owned[eid] = {entityId:eid, blockId:expectedBlock, blockHash:sha(archived.raw),
        path:file, name:card.name, kind:card.kind, adopted:true, extractedHash:sha(block)};
      return;
    }
    if (missingCard && receipt?.adopted)
      throw Error("Missing hand-authored card requires recovery from its original");
    if (buf && receipt && !missingCard && !belongsToEntity(eid, receipt.blockId))
      throw Error(
        "Stored ownership no longer matches the indexed source version",
      );
    if (!buf) {
      if (receipt && !receipt.fileHash)
        throw Error(
          "Missing shared or independently edited note requires review",
        );
      next = [
        "---",
        "tags: [" + definition(card).type + "]",
        "cssclasses: [dnd-book]",
        "entity_id: " + eid,
        "entity_type: " + definition(card).type,
        ...(legacyName ? ["aliases: " + JSON.stringify([legacyName])] : []),
        "source_ids: " + JSON.stringify([sid]),
        "source_versions: " + JSON.stringify([heading]),
        "---",
        "# " + card.name,
        "",
        managed,
      ].join(nl);
    } else if (missingCard) {
      next = lists(old, sid, heading, true) + nl + managed;
    } else if (receipt?.adopted || (e?.sourceIds.includes(sid) && !receipt)) {
      const version = index.versions.filter(
        (v) => v.entityId === eid && v.sourceId === sid,
      );
      const proven =
        version.length === 1 &&
        version[0].blockIds.length === 1 &&
        index.blocks.find((b) => b.blockId === version[0].blockIds[0]);
      if (!proven)
        throw Error("Existing card lacks a verified source boundary");
      const span = locate(old, proven.blockId) ?? legacySpan(buf, proven);
      if (!span || (receipt && sha(span.raw) !== receipt.blockHash))
        throw Error(
          "Existing source card was edited; compare before refreshing",
        );
      if (receipt && receipt.extractedHash !== sha(block) && receipt.extractedHash !== oldFormatHash())
        throw Error(
          "New PDF text differs from the extraction recorded for this hand-authored card",
        );
      if (!receipt && !archived && locate(old,proven.blockId)) {
        // A recovery copy lets Refresh undo a later complete card deletion
        // without reconstructing artwork, links, or spacing from PDF text.
        const recoveryPath = ".vault-backups/authored-source-cards/" + sha(span.raw) + ".md";
        const saved = read(recoveryPath);
        if (saved && sha(saved) !== sha(span.raw)) throw Error("Authored recovery copy differs from its fingerprint");
        if (!saved) change(recoveryPath,span.raw);
      }
      owned[eid] = {
        entityId: eid,
        blockId: proven.blockId,
        blockHash: sha(span.raw),
        path: file,
        name: card.name,
        kind: card.kind,
        adopted: true,
        extractedHash: receipt?.extractedHash ?? sha(block),
      };
      if (!receipt)
        fail(
          card.name,
          "Existing verified source card retained in its authored format",
        );
      return;
    } else if (receipt) {
      const span = locate(old, receipt.blockId);
      if (!span || sha(span.raw) !== receipt.blockHash)
        throw Error(
          "Managed card was edited or moved; compare before refreshing",
        );
      if (samePDF && (receipt.blockHash === oldFormatHash() || span.raw === withNavigation(cardText(card,src,eid,heading,true).replaceAll("\n",nl))))
        managed = withNavigation(span.raw);
      next = old.slice(0, span.start) + managed + old.slice(span.end);
    } else {
      if (!e || e.sourceIds.includes(sid))
        throw Error(
          "Existing source content has no verified import receipt; preserve and review",
        );
      if (
        e.versionIds.some((v) =>
          index.blocks.some(
            (b) =>
              b.versionId === v &&
              b.metadata.origin === "inferred-from-legacy-card",
          ),
        )
      )
        throw Error(
          "Existing legacy cards need verified markers before appending",
        );
      next = lists(old, sid, heading, true) + nl + managed;
    }
    const blockId = id("block", id("version", eid, sid), "card");
    const exclusivelyGenerated = !buf || receipt?.fileHash === sha(buf);
    const nextReceipt = {
      entityId: eid,
      blockId,
      blockHash: sha(managed),
      path: file,
      name: card.name,
      kind: card.kind,
      ...(exclusivelyGenerated ? { fileHash: sha(next) } : {}),
    };
    change(file, next);
    owned[eid] = nextReceipt;
    const entry = {
      entity_id: eid,
      entity: file.slice(0, -3),
      section: heading,
      source_heading: card.name,
      source_pages: card.pages,
    };
    const prior = manifest.entities.find(
      (x) => x.entity_id === eid || index.aliases[x.entity_id] === eid,
    );
    if (prior)
      Object.assign(prior, {
        entity: entry.entity,
        ...(legacyName ? {source_heading: card.name} : {}),
        source_pages: entry.source_pages,
      });
    else manifest.entities.push(entry);
  }
  if (removing) {
    const retainConflicts = request.keepUnverified === true;
    const retain = (file, reason) => {
      if (retainConflicts) fail(file, "Kept: " + reason);
      else blocked.push(file + ": " + reason);
    };
    const indexedHashes = parse(indexFile).hashes;
    for (const e of index.entities.filter((e) => e.sourceIds.includes(sid))) {
      const file = e.markdownPath,
        bytes = read(file),
        text = decode(bytes);
      let receipt = owned[e.entityId];
      if (!receipt) {
        const version = index.versions.filter(
          (v) => v.sourceId === sid && v.entityId === e.entityId,
        );
        const records = manifest.entities.filter(
          (r) =>
            (r.entity_id === e.entityId ||
              index.aliases[r.entity_id] === e.entityId) &&
            r.entity.replace(/\.md$/i, "") + ".md" === file,
        );
        const block =
          version.length === 1 &&
          version[0].blockIds.length === 1 &&
          index.blocks.find((b) => b.blockId === version[0].blockIds[0]);
        const proven =
          block && (locate(text, block.blockId) ?? legacySpan(bytes, block));
        if (
          records.length !== 1 ||
          !proven ||
          indexedHashes[file] !== sha(bytes)
        ) {
          retain(file, "existing card needs ownership review");
          continue;
        }
        receipt = {
          blockId: block.blockId,
          blockHash: sha(proven.raw),
          adopted: true,
        };
      }
      const span =
        locate(text, receipt.blockId) ??
        (receipt.adopted &&
          legacySpan(
            bytes,
            index.blocks.find((b) => b.blockId === receipt.blockId),
          ));
      if (
        !guard.eligible(file) ||
        !belongsToEntity(e.entityId, receipt.blockId) ||
        !span ||
        sha(span.raw) !== receipt.blockHash
      ) {
        retain(file, "protected or edited card");
        continue;
      }
      if (receipt.fileHash === sha(text) && e.sourceIds.length === 1)
        change(file, null);
      else {
        let remaining;
        try {
          remaining = lists(text.slice(0, span.start) + text.slice(span.end), sid, heading, false);
        } catch (error) {
          retain(file,"source metadata requires review (" + error.message + ")");
          continue;
        }
        change(file,remaining,bytes);
      }
      delete owned[e.entityId];
    }
    for (const receipt of Object.values(owned)) {
      if (!review.some(r=>r.title===receipt.path))
        retain(receipt.path,"previously managed card is missing or unresolved");
    }
    for (const record of manifest.entities) {
      if (!byId.has(index.aliases[record.entity_id] ?? record.entity_id))
        retain(record.entity,"unresolved manifest record");
    }
    const bookMarkdown = read(src.documentPath);
    if (bookMarkdown && sha(bookMarkdown) === ledger.docHash)
      change(src.documentPath,null,bookMarkdown);
    else if (bookMarkdown || ledger.docHash)
      retain(src.documentPath,bookMarkdown ? "no matching import receipt" : "already absent");
    if (retainConflicts && review.length)
      fail(src.manifestPath,"Kept: ownership history for retained or missing files");
    else change(src.manifestPath, null);
    // Keep an imported image if another surviving note still embeds or links it.
    const referenced = new Set(),
      names = Object.keys(assets);
    function scan(dir) {
      for (const d of fs.readdirSync(path.join(root, dir), {
        withFileTypes: true,
      })) {
        if (
          d.name.startsWith(".") ||
          d.name === "node_modules" ||
          d.isSymbolicLink()
        )
          continue;
        const rel = path.posix.join(dir, d.name);
        if (d.isDirectory()) {
          scan(rel);
          continue;
        }
        if (!d.isFile() || !d.name.endsWith(".md")) continue;
        const pending = operations.find((o) => o.path === rel);
        const text = (
          pending ? pending.bytes : fs.readFileSync(path.join(root, rel))
        )
          ?.toString()
          .toLowerCase();
        for (const name of names)
          if (text?.includes(name)) referenced.add(name);
      }
    }
    if (names.length) scan("");
    for (const name of names) {
      const rel = assetPath(name),
        buf = read(rel);
      if (!buf) continue;
      if (referenced.has(name) || sha(buf) !== assets[name])
        fail(rel, "Retained shared or independently edited artwork");
      else change(rel, null);
    }
    src.installed = false;
  } else {
    src.installed = true;
    const pdfHash = sha(pdfBytes),

      priorDoc = read(src.documentPath),
      priorPdf = read(src.pdfPath);
    if (
      priorPdf &&
      sha(priorPdf) !== pdfHash &&
      sha(priorPdf) !== (ledger.pdfHash ?? manifest.pdf_sha256)
    )
      blocked.push("Existing PDF differs from recorded source");
    review.push(...layout.review);
    const found = new Set(),
      counts = new Map(),
      reserved = new Set();
    for (const c of layout.cards) {
      const k = definition(c).type + "|" + normalized(c.name);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const card of layout.cards) {
      const { type, dir } = definition(card),
        key = normalized(card.name);
      if (!dir || !safeName(card.name) || counts.get(type + "|" + key) !== 1) {
        fail(card.name, "Ambiguous title or unsupported destination");
        continue;
      }
      const prior = manifest.entities.filter(
        (r) => {
          if (normalized(r.source_heading ?? path.posix.basename(r.entity)) !== key) return false;
          const existingId=index.aliases[r.entity_id]??r.entity_id;
          const knownType=byId.get(existingId)?.entityType ??
            (owned[existingId] && definition({...owned[existingId],lines:[]}).type);
          return !knownType || knownType===type;
        },
      );
      const matches = index.entities.filter(
        (e) =>
          e.entityType === type &&
          [
            e.name,
            ...(Array.isArray(e.metadata.aliases) ? e.metadata.aliases : []),
          ].some((a) => typeof a === "string" && normalized(a) === key),
      );
      if (!matches.length && !prior.length && key.includes(", ")) {
        const [noun, qualifier] = key.split(", ");
        if (
          index.entities.some(
            (e) =>
              e.entityType === type &&
              normalized(e.name) === qualifier + " " + noun,
          )
        ) {
          fail(
            card.name,
            "Possible inverted title in the vault; verify identity before creating",
          );
          continue;
        }
      }
      const oldReceipt = Object.values(owned).find(
        (r) => normalized(r.name) === key && r.kind === card.kind,
      );
      const legacy = card.legacyGenerated;
      const oldScan = legacy && Object.values(owned).find(r => r.name === legacy.name && r.kind === card.kind);
      if (oldScan) {
        const destination = "Compendium/" + dir + "/" + card.name + ".md";
        const original = read(oldScan.path);
        const entity = byId.get(oldScan.entityId);
        const rows = manifest.entities.filter(r => r.entity_id === oldScan.entityId);
        if (oldReceipt || matches.length || prior.length || read(destination) || byPath.has(destination.toLowerCase()) ||
            reserved.has(destination.toLowerCase()) || !samePDF || oldScan.adopted ||
            oldScan.path !== "Compendium/" + dir + "/" + legacy.name + ".md" ||
            !guard.eligible(oldScan.path,false) || !original || oldScan.fileHash !== legacy.hash ||
            sha(original) !== legacy.hash || entity?.markdownPath !== oldScan.path ||
            entity.sourceIds.length !== 1 || entity.sourceIds[0] !== sid ||
            rows.length !== 1 || rows[0].source_heading !== legacy.name ||
            JSON.stringify(rows[0].source_pages) !== JSON.stringify(card.pages)) {
          fail(card.name, "Legacy scan note changed or conflicts with the reviewed correction; preserved for review");
          continue;
        }
        update(card, undefined, destination, oldScan.entityId, undefined, legacy.name);
        change(oldScan.path, null, original);
        reserved.add(destination.toLowerCase());
        found.add(oldScan.entityId);
        continue;
      }
      const pinned = oldReceipt
        ? [oldReceipt.entityId]
        : prior.map((r) => index.aliases[r.entity_id] ?? r.entity_id);
      const e = pinned.length === 1 ? byId.get(pinned[0]) : matches[0];
      const expectedPath = "Compendium/" + dir + "/" + card.name + ".md";
      const canRecreate =
        !e &&
        !matches.length &&
        oldReceipt?.fileHash &&
        oldReceipt.path === expectedPath &&
        !read(expectedPath);
      if (
        pinned.length > 1 ||
        (pinned.length && !canRecreate && (!e || e.entityType !== type)) ||
        (!pinned.length && matches.length > 1)
      ) {
        fail(card.name, "Ambiguous identity or manifest path");
        continue;
      }
      const file = e?.markdownPath ?? expectedPath,
        eid =
          e?.entityId ?? oldReceipt?.entityId ?? newEntityId(sid, type, key);
      found.add(eid);
      if (
        oldReceipt &&
        (oldReceipt.path !== file ||
          (oldReceipt.fileHash && !oldReceipt.adopted && expectedPath !== file))
      ) {
        fail(
          card.name,
          "Location differs from its registered or extracted destination: " +
            file +
            "; expected " +
            expectedPath,
        );
        continue;
      }
      if (
        reserved.has(file.toLowerCase()) ||
        (!e && byPath.has(file.toLowerCase()))
      ) {
        fail(card.name, "Destination collision");
        continue;
      }
      reserved.add(file.toLowerCase());
      try {
        update(card, e, file, eid, owned[eid]);
      } catch (err) {
        fail(card.name, err.message);
      }
    }
    for (const [eid, r] of Object.entries(owned))
      if (!found.has(eid))
        fail(
          r.name,
          "Previously managed card absent from extraction; retained for review",
        );
    for (const [name, data] of Object.entries(layout.images ?? {})) {
      const dest = assetPath(name),
        image = Buffer.from(data, "base64"),
        fingerprint = sha(image),
        prior = read(dest);
      if (!name.startsWith(fingerprint + "."))
        throw Error("PDF artwork failed hash verification");
      if (prior && !prior.equals(image))
        blocked.push("Conflicting artwork: " + dest);
      if (!prior || assets[name]) assets[name] = fingerprint;
      change(dest, image);
    }
    const creates = new Set(operations.filter(op => op.before === null && op.bytes).map(op => op.path));
    const planned = Object.fromEntries(Object.entries(owned).filter(([,card]) => creates.has(card.path)));
    const removed = new Set(operations.filter(op => op.after === null).map(op => op.path));
    const remainingEntities = index.entities.filter(e => !removed.has(e.markdownPath));
    const editedBook = priorDoc && sha(priorDoc) !== ledger.docHash;
    const preserveBook = editedBook && samePDF;
    if (preserveBook && frontmatter(decode(priorDoc)).metadata.source_id !== sid)
      throw Error("Book source identity mismatch");
    const navigable = manifest.entities.filter(r => {
      const eid=index.aliases[r.entity_id]??r.entity_id;
      if (!preserveBook && layout.opticalPages?.length && owned[eid] && !found.has(eid)) return false;
      return (planned[eid]?.path ?? byId.get(eid)?.markdownPath) === r.entity.replace(/\.md$/i,"")+".md";
    });
    const targets = bookTargets(layout.opticalPages?.length ? navigable : manifest.entities, remainingEntities, index.aliases, planned);
    const body = preserveBook ? decode(priorDoc) : formatBook(layout, src, manifest, navigable).toString();
    const linked = linkBookMentions(body, targets);
    const doc = Buffer.from(sourceNavigation(linked,src,navigable,index.aliases));
    if (editedBook && !preserveBook && !priorDoc.equals(doc))
      blocked.push(
        "Existing book Markdown was independently authored or edited",
      );
    manifest.book_import = {
      schema: 1,
      pdfHash,
      // Keep the last generated hash for independently edited books. Future
      // refreshes must continue to preserve the author's Markdown.
      docHash: preserveBook ? ledger.docHash : sha(doc),
      cards: owned,
      assets,
    };
    manifest.pdf_sha256 = pdfHash;
    change(src.pdfPath, pdfBytes);
    change(src.documentPath, doc, priorDoc);
    change(src.manifestPath, json(manifest), oldManifest);
    const active = profiles.profiles[profiles.activeProfile];
    if (!active.sources.some((s) => s.sourceId === sid)) {
      active.sources.push({
        sourceId: sid,
        enabled: true,
        priority: Math.max(0, ...active.sources.map((s) => s.priority)) + 1,
      });
      change(profileFile, json(profiles));
    }
  }
  if (JSON.stringify(parse(registryFile)) !== JSON.stringify(registry))
    change(registryFile, json(registry));
  return { operations, review, blocked, sourceId: sid };
}
function locate(text, blockId) {
  const hits = [
    ...text.matchAll(
      /^<!-- dnd:block:start\r?\n[\s\S]*?^<!-- dnd:block:end -->[ \t]*(?:\r?\n|$)/gm,
    ),
  ].filter((m) => m[0].split(/\r?\n/).includes("block_id: " + blockId));
  if (hits.length !== 1) return null;
  const m = hits[0];
  return { start: m.index, end: m.index + m[0].length, raw: m[0] };
}
function legacySpan(bytes, block) {
  if (
    block?.metadata.origin !== "inferred-from-legacy-card" ||
    bytes.subarray(block.start, block.end).toString() !== block.raw
  )
    return null;
  return {
    start: bytes.subarray(0, block.start).toString().length,
    end: bytes.subarray(0, block.end).toString().length,
    raw: block.raw,
  };
}
