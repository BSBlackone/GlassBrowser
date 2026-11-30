// Build: előre elkészített Brave szűrőmotor a telepítőbe, hogy az első indításkor is azonnal blokkoljon
'use strict';
const fs = require('fs');
const path = require('path');
const { build } = require('../src/main/engine-build');
(async () => {
  const out = path.join(__dirname, '..', 'resources', 'adblock');
  fs.mkdirSync(out, { recursive: true });
  for (const [name, cookies] of [['full', true], ['standard', false]]) {
    const r = await build(fetch, { cookies });
    fs.writeFileSync(path.join(out, `engine-${name}.dat`), r.data);
    console.log(name, `${r.lists}/${r.total} lista,`, (r.data.length / 1048576).toFixed(1) + ' MB');
    if (r.resources) fs.writeFileSync(path.join(out, 'resources.json'), r.resources);
  }
})().catch(e => { console.error(e); process.exit(1); });
