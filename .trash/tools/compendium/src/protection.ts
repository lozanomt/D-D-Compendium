import fs from "node:fs";
import path from "node:path";
import rules from "../config/exclusions.json" with { type: "json" };

export function character(text: string) {
  return /\[!player[- ]character\][+-]?|(?:`{3,}|~{3,})\s*dnd-player-character\b|^\s*(?:-\s*|tags:\s*\[.*)player-character\b|^\s*(?:dndbeyond_(?:id|character_id)|characterId|charId):/im.test(
    text,
  );
}
function clean(value: string) {
  if (
    typeof value !== "string" ||
    !value ||
    /[:\x00]/.test(value) ||
    path.isAbsolute(value) ||
    value.split(/[\\/]/).some((s) => s === ".." || s === "." || /[ .]$/.test(s))
  )
    throw Error("Unsafe vault path: " + value);
  return value.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}
export function policy(root: string) {
  root = fs.realpathSync(root);
  const directories = rules.directories.map(clean);
  const config = path.join(root, rules.importerConfig);
  if (fs.existsSync(path.dirname(config)) || fs.existsSync(config)) {
    const settings = JSON.parse(fs.readFileSync(config, "utf8"));
    directories.push(clean(settings.outputFolder));
  }
  // Markdown transclusions can be importer assets even inside a canonical folder.
  // Reserve every matching basename when an Obsidian embed has no unique path.
  const assets = new Set<string>();
  function collect(relative: string, owned: boolean) {
    const current = path.join(root, relative);
    if (!fs.existsSync(current) || fs.lstatSync(current).isSymbolicLink())
      return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const file = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) {
        collect(file, owned);
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md"))
        continue;
      const text = fs.readFileSync(path.join(root, file), "utf8");
      if (!owned && !character(text)) continue;
      for (const m of text.matchAll(
        /!\[\[([^#|\]]+)|!\[[^\]]*\]\(([^)]+)\)/g,
      )) {
        const target = (m[1] ?? m[2]).replaceAll("\\", "/").toLowerCase();
        assets.add(path.posix.basename(target).replace(/\.md$/, ""));
      }
    }
  }
  for (const dir of new Set([
    "Compendium",
    "Notes",
    "Homebrew",
    "Characters",
    ...(fs.existsSync(config)
      ? [JSON.parse(fs.readFileSync(config, "utf8")).outputFolder]
      : []),
  ])) {
    collect(
      dir,
      dir === "Characters" ||
        (fs.existsSync(config) && clean(dir) === directories.at(-1)),
    );
  }
  function eligible(rel: string, creating = false) {
    const key = clean(rel);
    if (assets.has(path.posix.basename(key, ".md"))) return false;
    if (
      key
        .split("/")
        .some((s) => ["attachments", "assets", "templates"].includes(s))
    )
      return false;
    if (
      !key.startsWith("compendium/") ||
      !key.endsWith(".md") ||
      rules.files.some((p) => clean(p) === key) ||
      directories.some((d) => key === d || key.startsWith(d + "/"))
    )
      return false;
    let p = root;
    for (const segment of rel.split(/[\\/]/)) {
      p = path.join(p, segment);
      if (creating && !fs.existsSync(p)) continue;
      const stat = fs.lstatSync(p);
      if (stat.isSymbolicLink()) return false;
    }
    if (creating && !fs.existsSync(p)) return true;
    const stat = fs.statSync(p);
    return (
      stat.isFile() &&
      stat.nlink === 1 &&
      !character(fs.readFileSync(p, "utf8"))
    );
  }
  function discover(rel = rules.canonicalDirectory): string[] {
    const key = clean(rel);
    if (directories.some((d) => key === d || key.startsWith(d + "/")))
      return [];
    const dir = path.join(root, rel);
    if (fs.lstatSync(dir).isSymbolicLink()) return [];
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => {
        const child = rel + "/" + e.name;
        if (e.isSymbolicLink()) return [];
        return e.isDirectory()
          ? discover(child)
          : eligible(child)
            ? [child]
            : [];
      })
      .sort();
  }
  return { eligible, discover: () => discover() };
}
