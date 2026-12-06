// Előzmények és könyvjelzők
'use strict';
const store = require('./store');

const MAX = 15000;
let map = null;
let topCache = null; // a „gyakran látogatott” lista (új lap) – csak változáskor számoljuk újra
function m() {
  if (map) return map;
  map = new Map();
  for (const h of store.get().history.data) if (h && h.url) map.set(h.url, h);
  // a tömböt csak mentéskor állítjuk elő (korábban minden látogatás / cím / ikon változásnál
  // lemásoltuk a teljes, akár 15 000 elemes előzménylistát)
  store.get().history.prepare = () => {
    let arr = [...map.values()];
    if (arr.length > MAX) {
      arr.sort((a, b) => b.t - a.t); arr = arr.slice(0, MAX);
      map = new Map(arr.map(h => [h.url, h]));
    }
    store.get().history.data = arr;
  };
  return map;
}
function persist() { topCache = null; store.get().history.save(2000); }
const skip = u => !/^https?:/i.test(u);

function visit(url, title, incognito) {
  if (incognito || skip(url)) return;
  const h = m().get(url);
  if (h) { h.t = Date.now(); h.n = (h.n || 1) + 1; if (title) h.title = title; }
  else m().set(url, { url, title: title || '', t: Date.now(), n: 1 });
  persist();
}
function setTitle(url, title, incognito) {
  if (incognito || skip(url) || !title) return;
  const h = m().get(url); if (h && h.title !== title) { h.title = title; persist(); }
}
function setFavicon(url, fav, incognito) {
  if (incognito || skip(url) || !fav || fav.length > 2048) return;
  const h = m().get(url); if (h && h.fav !== fav) { h.fav = fav; persist(); }
}
function score(h, now) { return (h.n || 1) * 2 + Math.max(0, 30 - (now - h.t) / 864e5); }

// címsor-javaslatok a helyi előzményekből és könyvjelzőkből
// a kereséshez előkészített (kisbetűs, séma nélküli) cím – elemenként egyszer számoljuk
const bareCache = new WeakMap();
const bare = u => u.replace(/^https?:\/\/(www\.)?/i, '');
function bareLower(h) { let v = bareCache.get(h); if (v === undefined) { v = bare(h.url).toLowerCase(); bareCache.set(h, v); } return v; }
function suggest(q, limit = 6) {
  q = q.trim().toLowerCase(); if (!q) return [];
  const now = Date.now(), out = [], seen = new Set();
  for (const b of store.get().bookmarks.data) {
    if ((b.title || '').toLowerCase().includes(q) || bare(b.url).toLowerCase().includes(q)) { out.push({ type: 'bookmark', url: b.url, title: b.title, s: 1000 + (bare(b.url).toLowerCase().startsWith(q) ? 500 : 0) }); seen.add(b.url); }
  }
  for (const h of m().values()) {
    if (seen.has(h.url)) continue;
    const u = bareLower(h);
    let s = 0;
    if (u.startsWith(q)) s = 300; else if (u.includes(q)) s = 100; else if (h.title && h.title.toLowerCase().includes(q)) s = 60; else continue;
    out.push({ type: 'history', url: h.url, title: h.title, s: s + score(h, now) });
  }
  out.sort((a, b) => b.s - a.s);
  return out.slice(0, limit);
}
// a leggyakrabban látogatott oldalak (új lap)
function top(n = 8) {
  if (topCache && topCache.n >= n) return topCache.list.slice(0, n);
  const byHost = new Map();
  for (const h of m().values()) {
    let host; try { host = new URL(h.url).hostname; } catch { continue; }
    const e = byHost.get(host);
    if (!e || e.n < h.n) byHost.set(host, { ...h, n: (h.n || 1) + (e ? e.n : 0) });
    else e.n += h.n || 1;
  }
  const list = [...byHost.values()].sort((a, b) => b.n - a.n).slice(0, n).map(h => ({ url: h.url, title: h.title, fav: h.fav }));
  topCache = { n, list };
  return list.slice();
}
function list({ q = '', offset = 0, limit = 200 } = {}) {
  q = q.toLowerCase();
  let arr = [...m().values()];
  if (q) arr = arr.filter(h => h.url.toLowerCase().includes(q) || (h.title || '').toLowerCase().includes(q));
  arr.sort((a, b) => b.t - a.t);
  return { total: arr.length, items: arr.slice(offset, offset + limit) };
}
// átvett előzmények (más böngészőből): az újabb időpont és a nagyobb látogatásszám marad
function importMany(items) {
  let n = 0;
  for (const it of items) {
    if (!it || skip(it.url || '') || !it.t) continue;
    const h = m().get(it.url);
    if (h) { if (it.t > h.t) h.t = it.t; h.n = Math.max(h.n || 1, it.n || 1); if (!h.title && it.title) h.title = it.title; }
    else { m().set(it.url, { url: it.url, title: it.title || '', t: it.t, n: it.n || 1 }); n++; }
  }
  persist(); return n;
}
function remove(urls) { for (const u of urls) m().delete(u); persist(); }
function clear(sinceMs) {
  if (!sinceMs) m().clear();
  else { const lim = Date.now() - sinceMs; for (const [u, h] of m()) if (h.t >= lim) m().delete(u); }
  persist();
}

/* ---------- könyvjelzők ---------- */
const bm = () => store.get().bookmarks;
// a fülek állapotához (minden frissítésnél, minden fülre) – Set-ben, nem lineáris kereséssel.
// A könyvjelzők tömbje cserélődik vagy a hossza változik, amikor módosul → ebből tudjuk, hogy elavult.
let bmSet = null, bmRef = null, bmLen = -1;
function isBookmarked(url) {
  const d = bm().data;
  if (d !== bmRef || d.length !== bmLen) { bmSet = new Set(d.map(b => b.url)); bmRef = d; bmLen = d.length; }
  return bmSet.has(url);
}
function toggleBookmark(url, title) {
  const s = bm(), i = s.data.findIndex(b => b.url === url);
  if (i >= 0) s.data.splice(i, 1); else s.data.push({ id: Date.now().toString(36), url, title: title || url });
  s.save(); return i < 0;
}
function setBookmarks(arr) { const s = bm(); s.data = arr.filter(b => b && b.url).map(b => ({ id: b.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 5), url: b.url, title: b.title || b.url, folder: b.folder || '', bar: b.bar !== false })); s.save(); }

module.exports = { importMany, visit, setTitle, setFavicon, suggest, top, list, remove, clear, isBookmarked, toggleBookmark, setBookmarks, bookmarks: () => bm().data };
