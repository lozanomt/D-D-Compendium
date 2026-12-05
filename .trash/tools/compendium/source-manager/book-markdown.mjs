import path from "node:path";
const plain = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/([\\\x60[\]|*~=])/g, "\\$1");
const key = (s) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const row = (cells) => "| " + cells.join(" | ") + " |";
function joinLine(left, right, compounds) {
    if (!left)
        return right;
    if (/[-\u00ad]$/.test(left) && /^\p{Ll}/u.test(right)) {
        const compound = left.match(/[\p{L}\d]+-$/u)?.[0] + right.match(/^\p{L}+/u)[0];
        return (compounds?.has(compound.toLowerCase()) ? left : left.slice(0, -1)) + right;
    }
    return left + (left.endsWith("/") ? "" : " ") + right;
}
function abilityRows(rows) {
    if (!/^MOD SAVE(?: MOD SAVE)*$/i.test(rows[0]?.t ?? ""))
        return;
    const pieces = rows.slice(1, 3).flatMap(r => Array.from(r.t.matchAll(/\b(Str|Dex|Con|Int|Wis|Cha)\s+(\d+)\s+([+−–-]?\d+)\s+([+−–-]?\d+)/gi), m => m.slice(1)));
    if (pieces.length === 6)
        return [row(["Ability", "Score", "Mod", "Save"]), row(Array(4).fill("---")), ...pieces.map(row)];
}
export function formatBook(layout, src, manifest, records) {
    const sections = layout.sections ?? [], chapters = sections.filter(s => s.depth === 1);
    const compounds = new Set();
    for (const page of layout.pages)
        for (const line of page.bookLines ?? page.lines)
            for (const word of line.t.match(/[\p{L}\d]+-[\p{L}\d]+/gu) ?? [])
                compounds.add(word.toLowerCase());
    const title = manifest.book || src.name;
    const footerKey = t => key(t.replace(/^\s*\d+\s*|\s+\d+\s*$/g, ""));
    const footerPages = new Map();
    for (const page of layout.pages)
        for (const text of new Set((page.footer ?? []).map(footerKey)))
            footerPages.set(text, (footerPages.get(text) ?? 0) + 1);
    const out = ["---", "cssclasses: [dnd-book, dnd-source]", "source_id: " + JSON.stringify(src.sourceId), "source_book: " + JSON.stringify(title)];
    if (manifest.version)
        out.push("version: " + JSON.stringify(manifest.version));
    out.push("---", "", "# " + plain(title), "");
    if (chapters.length)
        out.push(chapters.map(s => /[[\]|#\r\n]/.test(s.title) ? plain(s.title) : "[[#" + s.title + "|" + s.title + "]]").join(" · "), "");
    const refs = new Map();
    for (const r of records) {
        if (!r.section || !r.source_heading)
            continue;
        for (const n of r.source_pages ?? []) {
            const k = n + "|" + key(r.source_heading), link = "[[" + r.entity.replace(/\.md$/i, "") + "|" + r.source_heading + "]]";
            refs.set(k, refs.has(k) && refs.get(k) !== link ? null : link);
        }
    }
    const contents = [], destinations = new Map(), pendingPages = [];
    const speakers = new Set();
    let paragraph = "", previous, previousHeading = "", pageNumber = 0;
    const flush = () => {
        if (paragraph) out.push(paragraph, "");
        paragraph = ""; previous = undefined;
        for(const n of pendingPages) out.push("[["+src.pdfPath+"#page="+n+"|PDF p. "+n+"]]","");
        pendingPages.length=0;
    };
    const heading = (depth, t) => {
        flush();
        out.push("#".repeat(depth) + " " + plain(t), "");
        previousHeading = t;
        const name = key(t);
        if (!destinations.has(name)) destinations.set(name, []);
        destinations.get(name).push({ title: t, page: pageNumber });
    };
    for (const page of layout.pages) {
        const n = page.page, native = page.bookLines ?? page.lines;
        pageNumber = n;
        const here = sections.filter(s => s.page === n), chapter = here.find(s => s.depth === 1);
        const start = chapter ? native.findIndex(r => key(r.t) === key(chapter.title)) : -1;
        // The SRD paints inset boxes before the chapter title in its content stream.
        // Keep a preceding inset intact and read the chapter introduction first.
        const insetFirst = start > 0 && native.slice(0, start).every(r => r.y > native[start].y && /GillSans/.test(r.font));
        const rows = insetFirst ? [...native.slice(start), ...native.slice(0, start)] : native;
        const endPage = () => {
            for (const t of page.footer ?? []) {
                const k = footerKey(t);
                if (k && footerPages.get(k) === 1 && k !== key(title)) {
                    flush();
                    out.push(plain(t), "");
                }
            }
            for (const name of page.images ?? []) {
                flush();
                out.push("![[" + path.posix.dirname(src.documentPath) + "/Artwork/" + name + "]]", "");
            }
            pendingPages.push(n);
        };
        if (chapter) {
            heading(2, chapter.title);
        }
        // Printed contents can span columns and pages. Keep each entry navigable,
        // including titles wrapped onto the next printed line.
        if (rows.filter(r => /\.{2,}\s*\d+$/.test(r.t)).length > rows.length / 2) {
            flush();
            let prefix = "";
            for (const r of rows) {
                if (r.t === "Contents") {
                    continue;
                }
                const match = r.t.match(/^(.*?)(?:\s*\.{2,}\s*|\s+)(\d+)$/);
                if (match) {
                    const label = joinLine(prefix, match[1].trim());
                    contents.push({label, page:Number(match[2])});
                    prefix = "";
                }
                else if (r.t === "Blocks" && prefix === "Index of Stat") {
                    contents.push({label:"Index of Stat Blocks"});
                    prefix = "";
                }
                else
                    prefix = joinLine(prefix, r.t);
            }
            if (prefix)
                contents.push({label:prefix});
            out.push("");
            endPage();
            continue;
        }
        let table = null, lastCells = null;
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i], t = r.t.trim(), cells = r.cells ?? [t], font = r.font ?? "";
            if (!t)
                continue;
            if (chapter && i < 2 && /^Chapter \d+: /i.test(chapter.title) &&
                chapter.title.split(": ").some(part => key(part) === key(t)))
                continue;
            const abilities = abilityRows(rows.slice(i, i + 3));
            if (abilities) {
                flush();
                out.push(...abilities, "");
                i += 2;
                table = null;
                continue;
            }
            if (r.tableStart || (cells.length >= 2 && /SemiBold|Bold/.test(font) && !/Optima/.test(font) && (rows[i + 1]?.s ?? 0) <= r.s + 1 && !/SC700/.test(font))) {
                flush();
                out.push(row(cells.map(plain)), row(cells.map(() => "---")));
                table = r;
                lastCells = null;
                continue;
            }
            if (table) {
                if (r.tableRow) { out.push(row(cells.map(plain))); continue; }
                if (r.x && r.s <= table.s + .6 && /GillSans/.test(font) && !/Bold/.test(font) && (cells.length > 1 || /Italic/.test(font) || Math.abs(r.x[0] - table.x[0]) < 30 || table.x.some(x => Math.abs(x - r.x[0]) < 8))) {
                    const fields = table.cells.map(() => "");
                    cells.forEach((v, j) => {
                        const distances = table.x.map(x => Math.abs(x - r.x[j]));
                        const col = distances.indexOf(Math.min(...distances));
                        fields[col] = joinLine(fields[col], plain(v));
                    });
                    if (!fields[0] && lastCells && /^(Name|Item|Weapon|Armor)$/i.test(table.cells[0])) {
                        fields.forEach((v, j) => { if (v)
                            lastCells[j] = joinLine(lastCells[j], v); });
                        out[out.length - 1] = row(lastCells);
                    }
                    else {
                        out.push(row(fields));
                        lastCells = fields;
                    }
                    continue;
                }
                out.push("");
                table = null;
            }
            const bookmark = here.find(b => key(b.title) === key(t));
            if (chapter && key(t) === key(chapter.title))
                continue;
            if (bookmark || r.s >= 14 || (r.s >= 11 && /GillSans/.test(font))) {
                if (previousHeading !== t || previous) {
                    heading(bookmark ? Math.min(6, bookmark.depth + 1) : r.s >= 24 ? 2 : r.s >= 17 ? 3 : 4, bookmark?.title ?? t);
                }
                continue;
            }
            previousHeading = "";
            if (r.audited) {
                flush();
                let formatted = plain(t);
                if (/^(?:Tiny|Small|Medium|Large|Huge|Gargantuan)\b/.test(t))
                    formatted = "*" + formatted + "*";
                else
                    formatted = formatted.replace(/^(AC|HP|Speed|Senses|Languages|CR|[^.]{2,36}\.)(?= )/u, "**$1**");
                out.push(formatted, "");
                continue;
            }
            const bullet = t.match(/^[•●]\s*(.+)$/), step = t.match(/^(\d+):\s+(.+)$/);
            const spellField = /^(Casting Time|Range|Components|Duration):\s/.test(t);
            const field = /^Optima-Bold|Cambria-BoldItalic/.test(font) || spellField;
            const speaker = font === "OCRBody" && t.match(/^(\p{Lu}[\p{L}'’-]+)(?: \(([^)]*)\))?:\s/u);
            if (speaker && /^as /i.test(speaker[2] ?? "")) speakers.add(speaker[1]);
            const dialogue = speaker && speakers.has(speaker[1]);
            const newParagraph = previous && (r.y - previous.y > 16 ||
                (/Italic$/.test(previous.font) && !/Italic$/.test(font) && /^[A-Z]/.test(t) && !/BoldItalic/.test(previous.font)) ||
                (r.x?.[0] > previous.x?.[0] + 5 && r.y > previous.y && /[.!?”:]$/.test(previous.t)));
            if (bullet || step || field || dialogue || newParagraph)
                flush();
            let text = plain(bullet ? bullet[1] : step ? step[2] : t);
            if (dialogue) text = "**" + plain(speaker[0].trimEnd()) + "** " + plain(t.slice(speaker[0].length));
            if (field)
                text = text.replace(/^(.{2,75}?\.(?= )|Casting Time:|Range:|Components:|Duration:|AC|HP|Speed|Skills|Senses|Languages|CR)(?=\s)/u, "**$1**");
            paragraph = joinLine(paragraph, (bullet ? "- " : step ? step[1] + ". " : "") + text, compounds);
            previous = r;
        }
        if (table)
            out.push("");
        endPage();
    }
    flush();
    if (contents.length) {
        out.push("## Contents", "");
        for (const {label,page} of contents) {
            if (!page) { out.push("", "### "+plain(label), ""); continue; }
            const matches = destinations.get(key(label)) ?? [];
            const safe = t => !/[[\]|#\r\n]/.test(t);
            const local = matches.length === 1 && safe(matches[0].title) && safe(label);
            const chapter = chapters.findLast(s => s.page <= page);
            const link = local ? "[[#"+matches[0].title+"|"+label+"]]" :
                refs.get(page+"|"+key(label)) ??
                (chapter && safe(chapter.title) ? plain(label)+" — [[#"+chapter.title+"|"+chapter.title+"]]" : plain(label));
            out.push("- "+link+" (p. "+page+")");
        }
        out.push("");
    }
    out.push("[["+src.pdfPath+"|Source PDF]]","");
    return Buffer.from(out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n");
}
