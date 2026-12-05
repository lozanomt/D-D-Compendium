"use strict";
const { Modal, Notice } = require("obsidian");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawn } = require("node:child_process");
function worker(root, message) {
  const exe =
    process.env.COMPENDIUM_NODE ||
    (process.platform === "win32" &&
    fs.existsSync("C:\\Program Files\\nodejs\\node.exe")
      ? "C:\\Program Files\\nodejs\\node.exe"
      : "node");
  return new Promise((resolve, reject) => {
    const child = spawn(
      exe,
      [path.join(root, "tools/compendium/source-manager/book-worker.mjs")],
      { cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    const out = [],
      err = [];
    child.stdout.on("data", (b) => out.push(b));
    child.stderr.on("data", (b) => err.push(b));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0)
        return reject(
          Error(Buffer.concat(err).toString().trim() || "Book worker failed"),
        );
      try {
        resolve(JSON.parse(Buffer.concat(out).toString()));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify(message));
  });
}
function add(parent, tag, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}
function action(parent, label, fn) {
  const b = add(parent, "button", label);
  b.type = "button";
  b.onclick = () =>
    Promise.resolve()
      .then(fn)
      .catch((e) => new Notice(e.message));
  return b;
}
function field(parent, title, type) {
  const el = add(add(parent, "label", title + " "), "input");
  el.type = type;
  return el;
}
function openBook(settings, mode, source) {
  if (settings.dirty) {
    new Notice(
      "Save or discard your profile draft before managing installed books.",
    );
    return;
  }
  const root = settings.app.vault.adapter.getBasePath();
  new (class extends Modal {
    onOpen() {
      const el = this.contentEl;
      el.replaceChildren();
      el.classList.add("dsm-book-dialog");
      add(
        el,
        "h2",
        {
          add: "Add book from PDF",
          refresh: "Refresh book",
          remove: "Remove book",
        }[mode],
      );
      if (source) add(el, "p", source.name);
      if (mode === "remove")
        add(
          el,
          "p",
            "The source PDF stays in its current folder for reinstall. Removal affects every profile and removes verified book Markdown and cards. Edited, protected, and unverified files are kept.",
        );
      const file =
        (mode === "add" || mode === "refresh")
          ? field(
              el,
              source ? "Replacement PDF (optional)" : "Source PDF",
              "file",
            )
          : null;
      if (file) file.accept = ".pdf,application/pdf";
      const verifiedOnly = mode === "refresh"
        ? field(el, "For scans, refresh the book and only visually verified cards", "checkbox")
        : null;
      let title, identifier;
      if (!source) {
        title = field(el, "Book title", "text");
        identifier = field(el, "Source ID", "text");
        file.onchange = () => {
          if (!title.value)
            title.value = file.files[0]?.name.replace(/\.pdf$/i, "") ?? "";
          if (!identifier.value)
            identifier.value = title.value
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "");
        };
      }
      const status = add(el, "p");
      status.setAttribute("role", "status");
      const results = add(el, "section");
      const preview = action(el, "Preview " + mode, async () => {
        if (!source && !file?.files.length)
          throw Error("Choose a PDF to import.");
        preview.disabled = true;
        results.replaceChildren();
        status.textContent =
          mode === "remove"
            ? "Checking ownership and recoverable files…"
            : "Reading the entire PDF and checking destinations…";
        try {
          await this.discard();
          this.reading = true;
          const selected = file?.files[0];
          let local;
          if (selected) {
            try {
              local =
                require("electron").webUtils?.getPathForFile(selected) ||
                selected.path;
            } catch {}
            if (!local) {
              this.temp = fs.mkdtempSync(
                path.join(os.tmpdir(), "dnd-selected-"),
              );
              local = path.join(this.temp, "source.pdf");
              fs.writeFileSync(
                local,
                Buffer.from(await selected.arrayBuffer()),
              );
            }
          }
          const plan = await worker(root, {
            mode,
            keepUnverified: mode === "remove",
            sourceId: source?.sourceId ?? identifier.value.trim(),
            reviewedScanOnly: !!verifiedOnly?.checked,
            name: source?.name ?? title.value.trim(),
            file: local,
          });
          this.pending = { root, token: plan.token, approve: plan.digest };
          this.reading = false;
          if (!this.opened) {
            await this.discard();
            return;
          }
          status.textContent =
            plan.sourceId +
            " · " +
            (mode === "remove"
              ? ""
              : plan.pages +
                " PDF pages · " +
                plan.candidates +
                " candidate cards · ") +
            plan.changes.length +
            " file changes · " +
            plan.review.length +
            " items for review";
          for (const message of plan.blocked.slice(0, 10))
            add(results, "p", message);
          if (plan.scannedPages)
            add(results, "p", plan.scannedPages + " pages were read from their printed images. Expand the book Markdown to inspect the transcription. Check uncertain names, numbers and columns against the cited PDF page.");
          if (plan.blocked.length > 10)
            add(
              results,
              "p",
              plan.blocked.length - 10 + " further blocking conflicts",
            );
          const filter = field(
              results,
              "Filter files and review items",
              "search",
            ),
            list = add(results, "div"),
            more = add(results, "button", "Show more");
          const controls = add(results, "div");
          results.prepend(controls);
          if (mode === "remove" && plan.review.length) {
            const kept = add(controls,"details");
            add(kept,"summary","Files or records kept for review (" + plan.review.length + ")");
            for (const r of plan.review) add(kept,"p",r.title + " — " + r.reason);
          }
          let limit = 40;
          const rows = [
            ...plan.changes.slice().sort((a,b) => Number(/^Sources\/.*\.md$/i.test(b.path)) - Number(/^Sources\/.*\.md$/i.test(a.path))).map(
              (c) =>
                (c.after === null
                  ? "Delete"
                  : c.before === null
                    ? "Create"
                    : "Update") +
                " · " +
                c.path,
            ),
            ...plan.review.map(
              (r) =>
                "Review · " +
                (r.title || "Page " + r.page) +
                (r.page ? " (p. " + r.page + ")" : "") +
                " · " +
                r.reason,
            ),
            ...plan.blocked,
          ];
          const show = () => {
            list.replaceChildren();
            const hits = rows.filter((r) =>
              r.toLowerCase().includes(filter.value.toLowerCase()),
            );
            for (const row of hits.slice(0, limit)) {
              const diff = plan.previews?.[row.slice(row.indexOf(" · ") + 3)];
              if (!diff) {
                add(list, "p", row);
                continue;
              }
              const details = add(list, "details");
              add(details, "summary", row);
              details.ontoggle = () => {
                if (!details.open || details.childElementCount > 1) return;
                if (diff.before) {
                  add(details, "strong", "Before");
                  add(details, "pre", diff.before);
                }
                if (diff.after) {
                  add(details, "strong", "After");
                  add(details, "pre", diff.after);
                }
              };
            }
            more.hidden = hits.length <= limit;
          };
          filter.oninput = () => {
            limit = 40;
            show();
          };
          more.onclick = () => {
            limit += 40;
            show();
          };
          show();
          if (!plan.blocked.length && plan.changes.length) {
            const confirm =
              mode === "remove"
                ? field(
                    controls,
                    "Type " + source.sourceId + " to confirm removal",
                    "text",
                  )
                : null;
            const apply = action(
              controls,
              mode === "remove"
                ? "Remove source"
                : "Apply reviewed changes",
              async () => {
                if (confirm && confirm.value.trim() !== source.sourceId)
                  throw Error("Enter the exact source ID to confirm.");
                apply.disabled = true;
                preview.disabled = true;
                status.textContent =
                  "Applying verified changes and rebuilding the index…";
                try {
                  this.applying = true;
                  const done = await worker(root, {
                    token: plan.token,
                    approve: plan.digest,
                  });
                  this.pending = null;
                  new Notice(
                    done.changed +
                      " source files changed. Recovery: " +
                      done.recovery,
                    10000,
                  );
                  this.close();
                  await settings.plugin.refreshOtherEditors(settings);
                  if (settings.visible) await settings.display();
                } catch (e) {
                  status.textContent = e.message;
                  preview.hidden = false;
                  preview.disabled = false;
                  if (confirm) confirm.disabled = true;
                } finally {
                  this.applying = false;
                  if (!this.opened) await this.discard();
                }
              },
            );
            if (confirm) {
              apply.disabled = true;
              confirm.oninput = () => { apply.disabled = confirm.value.trim() !== source.sourceId; };
              preview.hidden = true;
            }
          }
        } catch (e) {
          status.textContent = e.message;
        } finally {
          this.reading = false;
          if (!this.opened || !this.pending) await this.discard();
          preview.disabled = false;
        }
      });
      this.opened = true;
      if (mode === "remove") preview.click();
    }
    async discard() {
      if (this.applying || this.reading) return;
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        await worker(p.root, {
          token: p.token,
          approve: p.approve,
          discard: true,
        });
      }
      if (this.temp) {
        const pdf = path.join(this.temp, "source.pdf");
        if (fs.existsSync(pdf)) fs.unlinkSync(pdf);
        fs.rmdirSync(this.temp);
        this.temp = null;
      }
    }
    onClose() {
      this.opened = false;
      this.contentEl.replaceChildren();
      this.discard().catch((e) => new Notice(e.message));
    }
  })(settings.app).open();
}
module.exports = { openBook };
