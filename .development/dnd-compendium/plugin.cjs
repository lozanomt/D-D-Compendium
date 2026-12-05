const { Plugin, Notice, TFile } = require("obsidian");
const card = require("./fireball.json");

function renderCard(entry) {
  const key = entry.id + "/" + entry.sourceId;
  const fields = entry.fields.map(field => {
    const split = field.indexOf(":");
    return "**" + field.slice(0, split + 1) + "**" + field.slice(split + 1);
  });
  return [
    "<!-- dnd-compendium:begin " + key + " -->",
    "## " + entry.source, "*" + entry.detail + "*", fields.join("  \n"),
    ...entry.paragraphs,
    "[Spells, p. 131](" + entry.citation + ")",
    "This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode. Formatting adapted for Markdown.",
    "<!-- dnd-compendium:end " + key + " -->"
  ].join("\n\n");
}

async function importSpell(app, entry) {
  const {vault, metadataCache} = app;
  const path = "Compendium/Spells/" + entry.name + ".md";
  const matches = vault.getMarkdownFiles().filter(file =>
    metadataCache.getFileCache(file)?.frontmatter?.["compendium-id"] === entry.id);
  if (matches.length > 1) throw Error("Multiple notes have this entity ID. Resolve the duplicate before importing.");
  const content = renderCard(entry);
  const existing = matches[0] || vault.getAbstractFileByPath(path);
  if (existing) {
    const current = existing instanceof TFile && await vault.read(existing);
    if (current && current.split(/\r?\n/).includes("compendium-id: " + entry.id) &&
        current.replace(/\r\n/g, "\n").includes(content)) return "Already imported";
    throw Error("Existing note needs review. Its contents were preserved.");
  }
  for (const folder of ["Compendium", "Compendium/Spells"]) {
    if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
  }
  const front = ["---", "compendium-id: " + entry.id, "kind: " + entry.kind, "---"].join("\n");
  await vault.create(path, front + "\n\n# " + entry.name + "\n\n" + content + "\n");
  return "Imported";
}

module.exports = class CompendiumPlugin extends Plugin {
  onload() {
    this.addCommand({id:"import-srd-fireball", name:"Import SRD 5.2.1 Fireball", callback: async () => {
      try {
        new Notice((await importSpell(this.app, card)) + ": Fireball (SRD 5.2.1)");
      } catch (error) {
        new Notice("Fireball import: " + error.message);
      }
    }});
  }
};
