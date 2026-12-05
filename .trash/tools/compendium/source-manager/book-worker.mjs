import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import {
  planBook,
  location,
  json,
  registryFile,
  profileFile,
  indexFile,
  identityFile,
} from "./book-plan.mjs";
import { sha } from "../src/validation.ts";
import { atomic } from "../src/migrate.ts";
import { build } from "../src/index-builder.ts";
const here = path.dirname(fileURLToPath(import.meta.url));
const digest = (b) => (b === null ? null : sha(b));
const current = (p) => (fs.existsSync(p) ? fs.readFileSync(p) : null);
function store(pathname, bytes) {
  if (bytes === null) fs.unlinkSync(pathname);
  else {
    fs.mkdirSync(path.dirname(pathname), { recursive: true });
    atomic(pathname, bytes);
  }
}
export function transact(root, plan) {
  if (plan.blocked.length)
    throw Error("Resolve blocking conflicts before applying");
  if (!plan.operations.length) return { changed: 0 };
  const lock = location(root, ".compendium-migration.lock"),
    indexLock = location(root, "tools/compendium/state/index.lock");
  const owner = fs.openSync(lock, "wx");
  let indexOwner,
    dir,
    records = [],
    finished = 0,
    recoveryFailed = false;
  try {
    indexOwner = fs.openSync(indexLock, "wx");
    dir = location(root, ".vault-backups/book-" + randomUUID());
    fs.mkdirSync(dir, { recursive: true });
    const journal = () =>
      atomic(
        path.join(dir, "journal.json"),
        json({ root, sourceId: plan.sourceId, records, finished }),
      );
    const prepare = (op) => {
      const dest = location(root, op.path),
        before = current(dest);
      if (digest(before) !== op.before)
        throw Error("Changed since review: " + op.path);
      const backup = records.length + ".original";
      if (before !== null) {
        fs.writeFileSync(path.join(dir, backup), before, { flag: "wx" });
        if (sha(fs.readFileSync(path.join(dir, backup))) !== op.before)
          throw Error("Backup verification failed");
      }
      records.push({
        path: op.path,
        before: op.before,
        after: op.after,
        backup,
      });
    };
    const commit = (op) => {
      const dest = location(root, op.path);
      if (digest(current(dest)) !== op.before)
        throw Error("Concurrent edit: " + op.path);
      store(dest, op.bytes);
      finished++;
      if (digest(current(dest)) !== op.after)
        throw Error("Post-write verification failed: " + op.path);
    };
    const previousIndex = current(location(root, indexFile)),
      previousState = current(location(root, identityFile));
    plan.operations.forEach(prepare);
    journal();
    plan.operations.forEach(commit);
    const result = build(root, JSON.parse(previousState).identities);
    const oldIndex = JSON.parse(previousIndex);
    for (const e of oldIndex.entities) {
      if (
        plan.operations.some(
          (op) => op.path === e.markdownPath && op.after === null,
        )
      )
        continue;
      if (
        !result.index.entities.some(
          (n) => n.entityId === e.entityId && n.markdownPath === e.markdownPath,
        )
      )
        throw Error("Existing identity lost: " + e.markdownPath);
    }
    const derived = [
      [
        identityFile,
        previousState,
        { schemaVersion: 1, identities: result.state },
      ],
      [indexFile, previousIndex, result.index],
    ]
      .map(([p, b, v]) => {
        const bytes = Buffer.from(JSON.stringify(v) + "\n");
        return { path: p, before: digest(b), after: sha(bytes), bytes };
      })
      .filter((op) => op.before !== op.after);
    derived.forEach(prepare);
    journal();
    derived.forEach(commit);
    journal();
    return { changed: plan.operations.length, recovery: dir };
  } catch (e) {
    try {
      for (const rec of records.slice(0, finished).reverse()) {
        const dest = location(root, rec.path);
        if (digest(current(dest)) !== rec.after)
          throw Error("Independent edit: " + rec.path);
        const original =
          rec.before === null
            ? null
            : fs.readFileSync(path.join(dir, rec.backup));
        if (digest(original) !== rec.before) throw Error("Damaged backup");
        store(dest, original);
      }
    } catch (failure) {
      recoveryFailed = true;
      throw Error(
        "Stop and inspect recovery journal " + dir + ": " + failure.message,
      );
    }
    throw e;
  } finally {
    if (indexOwner !== undefined) {
      fs.closeSync(indexOwner);
      if (!recoveryFailed) fs.unlinkSync(indexLock);
    }
    fs.closeSync(owner);
    if (!recoveryFailed) fs.unlinkSync(lock);
  }
}
const description = (p) => ({
  sourceId: p.sourceId,
  blocked: p.blocked,
  review: p.review,
  changes: p.operations.map(({ path, before, after }) => ({
    path,
    before,
    after,
  })),
});
function python(input, output) {
  const local =
    process.env.USERPROFILE &&
    path.join(
      process.env.USERPROFILE,
      ".cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe",
    );
  for (const exe of [
    process.env.COMPENDIUM_PYTHON,
    local,
    "python3",
    "python",
  ].filter(Boolean)) {
    const check = spawnSync(exe, ["-c", "import pdfplumber,pypdf,pypdfium2"], {
      windowsHide: true,
    });
    if (check.status !== 0) continue;
    const run = spawnSync(
      exe,
      [path.join(here, "extract_book.py"), input, output],
      { encoding: "utf8", windowsHide: true, timeout: 1800000 },
    );
    if (run.status !== 0)
      throw Error(run.stderr || run.error?.message || "PDF extraction failed");
    return;
  }
  throw Error(
    "Select Python with pdfplumber, pypdf and pypdfium2 using COMPENDIUM_PYTHON.",
  );
}
function cleanPreview(stage) {
  for (const name of ["source.pdf", "layout.json", "preview.json"]) {
    const file = path.join(stage, name);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  fs.rmdirSync(stage);
}
export function run(root, request) {
  const stage = request.token
    ? path.join(os.tmpdir(), request.token)
    : fs.mkdtempSync(path.join(os.tmpdir(), "dnd-book-"));
  if (
    !/^dnd-book-[A-Za-z0-9]{6}$/.test(path.basename(stage)) ||
    path.dirname(stage) !== os.tmpdir()
  )
    throw Error("Invalid preview token");
  try {
    return processPreview(root, request, stage);
  } catch (error) {
    if (!request.token) cleanPreview(stage);
    throw error;
  }
}
function processPreview(root, request, stage) {
  const registry = JSON.parse(fs.readFileSync(location(root, registryFile)));
  const snapshot = path.join(stage, "source.pdf"),
    layoutPath = path.join(stage, "layout.json"),
    receipt = path.join(stage, "preview.json");
  if (request.token) {
    const previous = JSON.parse(fs.readFileSync(receipt));
    if (previous.root !== root || previous.digest !== request.approve)
      throw Error("Invalid preview approval");
    if (request.discard) {
      cleanPreview(stage);
      return { discarded: true };
    }
    request = {
      ...previous.request,
      approve: request.approve,
      token: request.token,
    };
  }
  let layout = null,
    bytes = null;
  if (request.mode !== "remove") {
    const existing = registry.sources.find(
      (s) => s.sourceId === request.sourceId,
    );
    const input =
      request.file || (existing?.pdfPath && location(root, existing.pdfPath));
    if (!input) throw Error("Select a source PDF");
    if (!request.token) {
      fs.copyFileSync(input, snapshot, fs.constants.COPYFILE_EXCL);
      const fingerprint = sha(fs.readFileSync(snapshot));
      const other = registry.sources.find(
        (s) =>
          s.installed &&
          s.sourceId !== request.sourceId &&
          s.pdfPath &&
          digest(current(location(root, s.pdfPath))) === fingerprint,
      );
      if (other) {
        if (request.mode !== "add")
          throw Error("The selected PDF belongs to " + other.name);
        request = {
          ...request,
          mode: "refresh",
          sourceId: other.sourceId,
          name: other.name,
        };
      }
      python(snapshot, layoutPath);
    }
    bytes = fs.readFileSync(snapshot);
    if (sha(fs.readFileSync(input)) !== sha(bytes))
      throw Error("Selected PDF changed; preview again");
    layout = JSON.parse(fs.readFileSync(layoutPath));
    if (!layout.pages.some((p) => p.lines.length))
      throw Error("No readable text layer. This PDF requires OCR.");
  }
  const plan = planBook(root, request, layout, bytes),
    desc = description(plan),
    fingerprint = sha(JSON.stringify(desc));
  if (request.token) {
    if (fingerprint !== request.approve)
      throw Error("Inputs or proposed operations changed. Preview again.");
    const result = transact(root, plan);
    cleanPreview(stage);
    return result;
  }
  fs.writeFileSync(receipt, json({ root, request, digest: fingerprint }));
  const previews = {};
  for (const op of plan.operations.filter((x) =>
    x.path.startsWith("Compendium/") || (x.path.startsWith("Sources/") && x.path.endsWith(".md")),
  )) {
    const before = current(location(root, op.path))?.toString() ?? "",
      after = op.bytes?.toString() ?? "";
    const a = before.split(/\r?\n/),
      b = after.split(/\r?\n/);
    let first = 0,
      endA = a.length,
      endB = b.length;
    while (first < endA && first < endB && a[first] === b[first]) first++;
    while (endA > first && endB > first && a[endA - 1] === b[endB - 1]) {
      endA--;
      endB--;
    }
    previews[op.path] = {
      before: a.slice(first, endA).join("\n"),
      after: b.slice(first, endB).join("\n"),
    };
  }
  return {
    ...desc,
    previews,
    scannedPages: layout?.opticalPages?.length ?? 0,
    pages: layout?.pages.length ?? 0,
    candidates: layout?.cards.length ?? 0,
    token: path.basename(stage),
    digest: fingerprint,
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const req = JSON.parse(fs.readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
    console.log(JSON.stringify(run(fs.realpathSync(process.cwd()), req)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
