// A Brave blokkoló motorja (adblock-rust) a Brave saját listakatalógusával
// Lista forrás: github.com/brave/adblock-resources filter_lists/list_catalog.json (ugyanaz, amit a Brave használ)
'use strict';
const { FilterSet, Engine } = require('adblock-rs');

const CATALOG = 'https://raw.githubusercontent.com/brave/adblock-resources/master/filter_lists/list_catalog.json';
const RESOURCES = 'https://raw.githubusercontent.com/brave/adblock-resources/master/dist/resources.json';
// A Brave alapból bekapcsolt listái közül a mobilra szántakat kihagyjuk; a magyar regionális lista is bekerül
const SKIP = /ios-specific|android-specific|mobile-notifications/i;
const COOKIE = /cookie notice/i;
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
  if (!Array.isArray(cat)) return FALLBACK;
  const urls = [];
  for (const l of cat) {
    const regional = (l.langs || []).some(x => langs.includes(x));
    if (!(l.default_enabled || regional)) continue;
    if (/ios|android|mobile/i.test(l.title || '')) continue;
    if (!cookies && COOKIE.test(l.title || '')) continue;
    for (const s of l.sources || []) if (s.url && !SKIP.test(s.url)) urls.push(s.url);
  }
  return urls.length > 5 ? [...new Set(urls)] : FALLBACK;
}
async function build(fetchFn, opts = {}) {
  const urls = await listUrls(fetchFn, opts);
  const lists = await Promise.all(urls.map(u => text(fetchFn, u)));
  const ok = lists.filter(Boolean);
  if (ok.length < Math.max(4, urls.length * 0.7)) throw new Error(`csak ${ok.length}/${urls.length} lista jött le`);
  const fs = new FilterSet(false);
  for (const l of ok) fs.addFilters(l);
  const engine = new Engine(fs);
  const res = await text(fetchFn, RESOURCES);
  try { engine.useResources(JSON.parse(res)); } catch {}
  return { engine, data: Buffer.from(engine.serialize()), resources: res, lists: ok.length, total: urls.length };
}
module.exports = { build, listUrls };
