const fs = require("node:fs");
const path = require("node:path");
const out = path.resolve(process.argv[2] || path.join(__dirname, "dist"));
const source = fs.readFileSync(path.join(__dirname, "plugin.cjs"), "utf8");
const card = JSON.parse(fs.readFileSync(path.join(__dirname, "fireball.json"), "utf8"));
fs.mkdirSync(out, {recursive: true});
fs.writeFileSync(path.join(out, "main.js"), source.replace('require("./fireball.json")', () => JSON.stringify(card)));
fs.copyFileSync(path.join(__dirname, "manifest.json"), path.join(out, "manifest.json"));
