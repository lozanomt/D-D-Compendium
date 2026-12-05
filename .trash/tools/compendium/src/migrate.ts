import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { policy, character } from "./protection.ts";
import { sha } from "./validation.ts";
import { decode } from "./frontmatter.ts";
import { insert, verify } from "./preservation.ts";
import { build, type Scope, type Change } from "./index-builder.ts";
import type { Identity } from "./identity.ts";
import { pilotChanges } from "./pilot.ts";
const live = fs.realpathSync(
  fileURLToPath(new URL("../../../", import.meta.url)),
);
function within(parent: string, child: string) {
  const p = path.relative(parent, child);
  return (
    p === "" ||
    (!p.startsWith(".." + path.sep) && p !== ".." && !path.isAbsolute(p))
  );
}
function fixture(root: string) {
  const actual = fs.realpathSync(root);
  if (
    within(live, actual) ||
    within(actual, live) ||
    fs.existsSync(path.join(actual, ".git"))
  )
    throw Error("Gate 2 writes require an isolated fixture");
  return actual;
}
const batchDigest = "1c3d58f0c8cb2ced7bbbcce460c13991093316dadd5d8f1386e90ef6c645f2fa";
const checkpoint = path.join(live, ".vault-backups", "gate5-first-1c3d58f0");
function reviewedBatch(root: string, approval: string): Change[] {
  if (root !== live || approval !== batchDigest) throw Error("Unapproved expansion batch");
  const patches = JSON.parse(fs.readFileSync(path.join(checkpoint, "first-batch.json"), "utf8")).patches;
  if (sha(JSON.stringify(patches)) !== batchDigest) throw Error("Reviewed batch changed");
  return patches;
}
function batchChanges(root: string, proposed: Change[], approval: string) {
  const patches = reviewedBatch(root, approval);
  const remaining = patches.filter(c => sha(fs.readFileSync(path.join(root, c.file))) !== c.after);
  if (!remaining.length) {
    if (proposed.some(c => patches.some(p => p.file === c.file))) throw Error("Batch is not idempotent");
    return [];
  }
  const selected = patches.map(c => proposed.find(p => p.file === c.file));
  if (sha(JSON.stringify(selected)) !== batchDigest) throw Error("Partial batch or changed migration input");
  return patches;
}
function locked<T>(root: string, work: () => T) {
  const file = path.join(root, ".compendium-migration.lock");
  const fd = fs.openSync(file, "wx");
  try {
    return work();
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(file);
  }
}
export function atomic(file: string, bytes: Buffer) {
  const stage = file + "." + randomUUID() + ".tmp";
  const fd = fs.openSync(stage, "wx");
  try {
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(stage, file);
  } finally {
    if (fs.existsSync(stage)) fs.unlinkSync(stage);
  }
}
interface RecordEntry {
  file: string;
  before: string;
  after: string;
  backup: string;
}
function restore(root: string, dir: string, records: RecordEntry[]) {
  const guard = policy(root);
  const pending = records.map((r, i) => {
    if (!guard.eligible(r.file) || r.backup !== String(i) + ".original")
      throw Error("Unsafe recovery path");
    const original = fs.readFileSync(path.join(dir, r.backup)),
      file = path.join(root, r.file),
      current = sha(fs.readFileSync(file));
    if (
      sha(original) !== r.before ||
      character(decode(original)) ||
      (current !== r.before && current !== r.after)
    )
      throw Error("Recovery precondition failed " + r.file);
    return { file, original, current, record: r };
  });
  for (const item of pending.reverse())
    if (item.current !== item.record.before) {
      if (sha(fs.readFileSync(item.file)) !== item.record.after)
        throw Error("Concurrent edit " + item.file);
      atomic(item.file, item.original);
    }
}
export function rollback(root: string, dir: string, batchApproval?: string) {
  root = batchApproval ? fs.realpathSync(root) : fixture(root);
  const patches = batchApproval ? reviewedBatch(root, batchApproval) : undefined;
  if (patches && fs.realpathSync(dir) !== path.join(checkpoint, "journal"))
    throw Error("Unexpected expansion recovery directory");
  const journal = JSON.parse(
    fs.readFileSync(path.join(dir, "journal.json"), "utf8"),
  );
  if (journal.root !== root) throw Error("Recovery root mismatch");
  if (patches && JSON.stringify(journal.records) !== JSON.stringify(patches.map((c,i) => ({
    file: c.file, before: c.before, after: c.after, backup: i + ".original"
  })))) throw Error("Recovery journal differs from approved batch");
  return locked(root, () => restore(root, dir, journal.records));
}
export function apply(
  root: string,
  scope: Scope,
  approved: string,
  state: Identity[] = [],
  pilot = false,
  expansion = false,
) {
  if (pilot || expansion) {
    root = fs.realpathSync(root);
    if (root !== live || scope.file || scope.directory || scope.type)
      throw Error("Gate 3 requires the exact vault and fixed pilot scope");
  } else {
    root = fixture(root);
  }
  return locked(root, () => {
    const plan = build(root, state, scope);
    if (!pilot && !expansion && plan.planId !== approved) throw Error("Plan changed or unapproved");
    const filter = (all: Change[]) => expansion ? batchChanges(root, all, approved) : pilot ? pilotChanges(all, approved) : all;
    const changes = filter(plan.changes);
    if (!changes.length) return { changed: 0 };
    const recovery = expansion ? path.join(checkpoint, "journal") : fs.mkdtempSync(
        path.join(os.tmpdir(), "compendium-recovery-"),
      ),
      records: RecordEntry[] = [];
    if (expansion) fs.mkdirSync(recovery);
    const guard = policy(root);
    const pending = changes.map((c, i) => {
      if (!guard.eligible(c.file)) throw Error("Protected target " + c.file);
      const file = path.join(root, c.file),
        original = fs.readFileSync(file);
      if (sha(original) !== c.before) throw Error("Changed " + file);
      const { output, ranges } = insert(original, c.insertions);
      if (sha(output) !== c.after) throw Error("Invalid patch " + file);
      const backup = String(i) + ".original";
      fs.writeFileSync(path.join(recovery, backup), original, { flag: "wx" });
      if (sha(fs.readFileSync(path.join(recovery, backup))) !== c.before)
        throw Error("Backup verification failed " + c.file);
      records.push({ file: c.file, before: c.before, after: c.after, backup });
      return { c, file, original, output, ranges };
    });
    fs.writeFileSync(
      path.join(recovery, "journal.json"),
      JSON.stringify({ root, records }),
      { flag: "wx" },
    );
    let committed = 0;
    try {
      for (const p of pending) {
        if (
          !guard.eligible(p.c.file) ||
          sha(fs.readFileSync(p.file)) !== p.c.before
        )
          throw Error("Changed before commit " + p.file);
        atomic(p.file, p.output);
        committed++;
        const written = fs.readFileSync(p.file);
        if (sha(written) !== p.c.after)
          throw Error("Changed during commit " + p.file);
        verify(p.original, written, p.ranges);
      }
      const second = build(root, state, scope).changes;
      if (filter(second).length)
        throw Error("Second apply would change files");
    } catch (cause) {
      try {
        restore(root, recovery, records.slice(0, committed));
      } catch (failure) {
        throw Error("Recovery required at " + recovery + ": " + failure, {
          cause,
        });
      }
      throw cause;
    }
    return { changed: committed, recovery };
  });
}
