// Build: előre elkészített Brave szűrőmotor a telepítőbe, hogy az első indításkor is azonnal blokkoljon
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { build } = require('../src/main/engine-build');
const DEBOUNCE_URL = 'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/debounce.json';

// egyszerű https letöltő (a Node beépített fetch-e Windowson sok párhuzamos kérésnél összeomlik: undici assert(!this.paused))
function get(url, hops = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'GlassBrowser-build', 'Accept-Encoding': 'identity' }, timeout: 60000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops > 0) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), hops - 1));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: async () => body });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
// legfeljebb 4 kérés egyszerre
let active = 0; const waiting = [];
async function limited(url) {
  if (active >= 4) await new Promise(r => waiting.push(r));
  active++;
  try { return await get(url); } finally { active--; const n = waiting.shift(); if (n) n(); }
}
(async () => {
  const out = path.join(__dirname, '..', 'resources', 'adblock');
  fs.mkdirSync(out, { recursive: true });
  for (const [name, cookies] of [['full', true], ['standard', false]]) {
    const r = await build(limited, { cookies });
    if (!r.lists) throw new Error('egyetlen szűrőlistát sem sikerült letölteni');
    fs.writeFileSync(path.join(out, `engine-${name}.dat`), r.data);
    console.log(name, `${r.lists}/${r.total} lista, ${r.scriptlets} uBO scriptlet,`, (r.data.length / 1048576).toFixed(1) + ' MB');
    if (r.resources) fs.writeFileSync(path.join(out, 'resources.json'), r.resources);
  }
  // a Brave követő-átirányító listája (debounce) – az első indításkor is legyen
  try {
    const d = await limited(DEBOUNCE_URL);
    const t = await d.text();
    if (d.ok && Array.isArray(JSON.parse(t))) { fs.writeFileSync(path.join(out, 'debounce.json'), t); console.log('debounce.json', t.length, 'B'); }
  } catch (e) { console.warn('debounce.json kimaradt:', e.message); }
})().catch(e => { console.error(e); process.exit(1); });
