// A Brave blokkoló motorja (adblock-rust) a Brave saját listakatalógusával
// Lista forrás: github.com/brave/adblock-resources filter_lists/list_catalog.json (ugyanaz, amit a Brave használ)
'use strict';
const { FilterSet, Engine } = require('adblock-rs');
const { uboScriptlets, merge } = require('./ubo-scriptlets');

const CATALOG = 'https://raw.githubusercontent.com/brave/adblock-resources/master/filter_lists/list_catalog.json';
const RESOURCES = 'https://raw.githubusercontent.com/brave/adblock-resources/master/dist/resources.json';
// A Brave alapból bekapcsolt listái közül a mobilra szántakat kihagyjuk; a magyar regionális lista is bekerül
const SKIP = /ios-specific|android-specific|mobile-notifications/i;
const COOKIE = /cookie notice/i;
const TRUSTED = /githubusercontent\.com\/(uBlockOrigin\/uAssets|brave\/adblock-lists)\//;
const FALLBACK = [
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/badware.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/privacy.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/unbreak.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/quick-fixes.txt',
  'https://easylist.to/easylist/easylist.txt',
  'https://easylist.to/easylist/easyprivacy.txt',
  'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-unbreak.txt',
  'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/brave-specific.txt',
  'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/brave-firstparty.txt',
];

// tartalék tükrök, ha az eredeti oldal nem érhető el
const MIRROR = [
  [/^https:\/\/easylist\.to\/easylist\/(.+)$/, 'https://raw.githubusercontent.com/easylist/easylist/gh-pages/$1'],
  [/^https:\/\/cdn\.jsdelivr\.net\/gh\/hufilter\/hufilter@gh-pages\/(.+)$/, 'https://raw.githubusercontent.com/hufilter/hufilter/gh-pages/$1'],
  [/^https:\/\/malware-filter\.gitlab\.io\/malware-filter\/(.+)$/, 'https://curbengh.github.io/malware-filter/$1'],
];
async function text(fetchFn, url) {
  const r = await text1(fetchFn, url);
  if (r != null) return r;
  for (const [re, rep] of MIRROR) if (re.test(url)) return text1(fetchFn, url.replace(re, rep));
  return null;
}
async function text1(fetchFn, url) {
  for (let i = 0; i < 2; i++) {
    try { const r = await fetchFn(url); if (r.ok) { const t = await r.text(); if (t.length > 100 && !/^\s*</.test(t)) return t; } } catch {}
    await new Promise(r => setTimeout(r, 700));
  }
  return null;
}
async function listUrls(fetchFn, { cookies = true, langs = ['hu'] } = {}) {
  let cat = null;
  try { cat = JSON.parse(await text(fetchFn, CATALOG)); } catch {}
  if (!Array.isArray(cat)) return FALLBACK.map(url => ({ url, perm: TRUSTED.test(url) ? 1 : 0 }));
  const urls = [];
  for (const l of cat) {
    const regional = (l.langs || []).some(x => langs.includes(x));
    if (!(l.default_enabled || regional)) continue;
    if (/ios|android|mobile/i.test(l.title || '')) continue;
    if (!cookies && COOKIE.test(l.title || '')) continue;
    // a Brave katalógusa listánként megadja a jogosultságot (permission_mask): a megbízható listák
    // (uBO, Brave) használhatják a „trusted-” scriptleteket – ezek kellenek a YouTube-hirdetésekhez
    const perm = l.permission_mask || 0;
    for (const s of l.sources || []) if (s.url && !SKIP.test(s.url) && !urls.some(x => x.url === s.url)) urls.push({ url: s.url, perm });
  }
  return urls.length > 5 ? urls : FALLBACK.map(url => ({ url, perm: TRUSTED.test(url) ? 1 : 0 }));
}
async function build(fetchFn, opts = {}) {
  const urls = await listUrls(fetchFn, opts);
  const lists = await Promise.all(urls.map(u => text(fetchFn, u.url)));
  const ok = lists.filter(Boolean).length;
  if (ok < Math.max(4, urls.length * 0.7)) throw new Error(`csak ${ok}/${urls.length} lista jött le`);
  const fs = new FilterSet(false);
  lists.forEach((l, i) => { if (l) fs.addFilters(l, { permissions: urls[i].perm }); });
  const engine = new Engine(fs);
  // scriptlet-könyvtár: a Brave saját erőforrásai + a uBO scriptletek (mint a Brave böngészőben)
  let braveRes = null, uboRes = [];
  try { braveRes = JSON.parse(await text(fetchFn, RESOURCES)); } catch {}
  try { uboRes = await uboScriptlets(u => text(fetchFn, u)); } catch (e) { console.warn('uBO scriptletek:', e.message); }
  const all = merge(braveRes, uboRes);
  let res = null;
  if (all.length) { try { engine.useResources(all); res = JSON.stringify(all); } catch (e) { console.warn('erőforrások:', e.message); } }
  return { engine, data: Buffer.from(engine.serialize()), resources: res, lists: ok, total: urls.length, scriptlets: uboRes.length };
}
module.exports = { build, listUrls };
