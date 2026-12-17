'use strict';
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'chat.cjs'),'utf8');
new (require('node:vm').Script)(source);
fs.writeFileSync(path.join(__dirname,'../../.obsidian/plugins/vault-research/main.js'),source);
