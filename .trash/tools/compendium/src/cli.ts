import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "./index-builder.ts";
import profiles from "../config/profiles.json" with { type: "json" };
import { registry } from "./source-manifests.ts";
import { resolve, namedProfile } from "./resolver.ts";
import { report } from "./report.ts";
import { apply, atomic, rollback } from "./migrate.ts";
import type { Identity } from "./identity.ts";

const home = fileURLToPath(new URL("../", import.meta.url));
try {
  const { values } = parseArgs({
    options: {
      "dry-run": { type: "boolean" },
      apply: { type: "boolean" },
      "gate3-pilot": { type: "boolean" },
      "gate5-first": { type: "boolean" },
      validate: { type: "boolean" },
      report: { type: "boolean" },
      index: { type: "boolean" },
      rollback: { type: "string" },
      root: { type: "string" },
      file: { type: "string" },
      directory: { type: "string" },
      type: { type: "string" },
      approve: { type: "string" },
    },
  });
  const modes = [
    "dry-run",
    "apply",
    "validate",
    "report",
    "index",
    "rollback",
  ] as const;
  const selected = modes.filter((m) => values[m]);
  if (values["gate5-first"] && (values["gate3-pilot"] || !(values.apply || values.rollback) || !values.approve))
    throw Error("Gate 5 first batch requires a single apply or rollback with its approved digest");
  if (selected.length !== 1) throw Error("Select exactly one operation");
  if (values["gate3-pilot"] && !values.apply)
    throw Error("--gate3-pilot is only valid with --apply");
  const root = fs.realpathSync(values.root ?? path.resolve(home, "../.."));
  const scope = {
    file: values.file,
    directory: values.directory,
    type: values.type,
  };
  const live = root === fs.realpathSync(path.resolve(home, "../.."));
  const base = live ? home : path.join(root, "tools/compendium");
  const stateFile = path.join(base, "state/component-identities.json");
  const saved = fs.existsSync(stateFile)
    ? JSON.parse(fs.readFileSync(stateFile, "utf8"))
    : { schemaVersion: 1, identities: [] };
  if (saved.schemaVersion !== 1 || !Array.isArray(saved.identities))
    throw Error("Unsupported identity state");
  const state: Identity[] = saved.identities;
  if (values.rollback) {
    rollback(root, values.rollback, values["gate5-first"] ? values.approve : undefined);
    console.log("Restored verified originals");
  } else if (values.apply) {
    console.log(
      JSON.stringify(apply(root, scope, values.approve ?? "", state, values["gate3-pilot"], values["gate5-first"])),
    );
  } else {
    for (const name of Object.keys(profiles.profiles))
      resolve("", [], [], registry, namedProfile(name));
    namedProfile();
    const result = build(root, state, scope);
    if (values.index) {
      if (!live)
        throw Error("Use the in-memory index API for isolated fixtures");
      const lock = path.join(base, "state/index.lock");
      fs.mkdirSync(path.dirname(lock), { recursive: true });
      const fd = fs.openSync(lock, "wx");
      try {
        if (
          JSON.stringify(saved) !==
          JSON.stringify(
            fs.existsSync(stateFile)
              ? JSON.parse(fs.readFileSync(stateFile, "utf8"))
              : { schemaVersion: 1, identities: [] },
          )
        )
          throw Error("Identity state changed during build");
        const output = path.join(base, "derived/index.json");
        fs.mkdirSync(path.dirname(output), { recursive: true });
        atomic(
          stateFile,
          Buffer.from(
            JSON.stringify({ schemaVersion: 1, identities: result.state }) +
              "\n",
          ),
        );
        atomic(output, Buffer.from(JSON.stringify(result.index) + "\n"));
      } finally {
        fs.closeSync(fd);
        fs.unlinkSync(lock);
      }
    }
    console.log(
      JSON.stringify(
        report(result, Boolean(values["dry-run"]), scope),
        null,
        2,
      ),
    );
  }
} catch (err) {
  console.error(String(err));
  process.exitCode = 1;
}
