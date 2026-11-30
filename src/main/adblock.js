// Beépített hirdetés- és követésblokkoló: a Brave motorja (adblock-rust) a Brave listáival,
// hálózati blokkolás + elrejtő (kozmetikai) szabályok + scriptletek (pl. YouTube hirdetések), oldalankénti kikapcsolással
'use strict';
const fs = require('fs');
const path = require('path');
const { app, ipcMain, net, webContents } = require('electron');
const { Engine, FilterSet } = require('adblock-rs');
const store = require('./store');
const { build } = require('./engine-build');
const { YT_SCRIPT, isYouTube } = require('./yt-adblock');

let engine = null;
let kind = null;
const sessions = new Set();
const counts = new Map(); // webContentsId -> { n, hosts }
let onCount = () => {};
const resDir = () => app.isPackaged ? path.join(process.resourcesPath, 'adblock') : path.join(__dirname, '..', '..', 'resources', 'adblock');
const cacheFile = k => path.join(app.getPath('userData'), `adblock-${k}.dat`);
const resCacheFile = () => path.join(app.getPath('userData'), 'adblock-resources.json');
const S = () => store.get().settings.data;

// A scriptletek könyvtára (uBO/Brave resources.json). FONTOS: az Engine.serialize() NEM menti
// a resources-t, így deserialize után ÚJRA be kell tölteni – különben a scriptletek (pl. a
// YouTube-hirdetéseket semlegesítő +js(...) szabályok) nem futnak le.
let resCache;
function loadResources() {
  if (resCache !== undefined) return resCache;
  for (const f of [resCacheFile(), path.join(resDir(), 'resources.json')]) {
    try { resCache = JSON.parse(fs.readFileSync(f, 'utf8')); return resCache; } catch {}
  }
  resCache = null; return resCache;
}

function host(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }
function allowed(h) { if (!h) return false; return S().allow.some(d => h === d || h.endsWith('.' + d)); }
function useKind() { return S().annoyances ? 'full' : 'standard'; }

function load(k) {
  for (const f of [cacheFile(k), path.join(resDir(), `engine-${k}.dat`)]) {
    try {
      const buf = fs.readFileSync(f);
      const e = new Engine(new FilterSet(false));
      e.deserialize(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
      const res = loadResources();
      if (res) try { e.useResources(res); } catch {}
      return e;
    } catch {}
  }
  return null;
}
function ensureEngine() {
  const k = useKind();
  if (engine && kind === k) return engine;
  const e = load(k);
  if (e) { engine = e; kind = k; }
  return engine;
}
// naponta egyszer frissítjük a listákat a háttérben (a Brave is így csinálja)
let refreshing = false;
async function refresh(force) {
  const k = useKind(), f = cacheFile(k);
  if (refreshing) return;
  try { if (!force && Date.now() - fs.statSync(f).mtimeMs < 24 * 3600e3) return; } catch {}
  refreshing = true;
  try {
    const r = await build(u => net.fetch(u), { cookies: k === 'full' });
    fs.writeFileSync(f, r.data);
    // a frissített scriptlet-könyvtárat is elmentjük, hogy újraindítás után is meglegyen
    if (r.resources) { try { fs.writeFileSync(resCacheFile(), r.resources); resCache = JSON.parse(r.resources); } catch {} }
    if (useKind() === k) { engine = r.engine; kind = k; }
  } catch (err) { console.warn('szűrőlista frissítés:', err.message); }
  refreshing = false;
}

function bump(wcId, url) {
  let c = counts.get(wcId);
  if (!c) counts.set(wcId, c = { n: 0, hosts: new Map() });
  c.n++;
  const h = host(url); c.hosts.set(h, (c.hosts.get(h) || 0) + 1);
  const st = store.get().settings; st.data.blockedTotal++; st.save(5000);
  onCount(wcId, c.n);
}
function wcOf(d) { const wc = d.webContents || (d.webContentsId && webContents.fromId(d.webContentsId)); return wc && !wc.isDestroyed() ? wc : null; }
const TYPES = { subFrame: 'sub_frame', stylesheet: 'stylesheet', script: 'script', image: 'image', font: 'font', object: 'object', xhr: 'xmlhttprequest', ping: 'ping', cspReport: 'csp_report', media: 'media', webSocket: 'websocket', other: 'other' };

// Tartalom-folyam CDN-ek (videó/hang szegmensek): ezeket SOHA nem blokkoljuk, és ki is hagyjuk a
// szűrőmotorból. Lejátszáskor másodpercenként sok szegmens-kérés jön; ha mindegyiket a motoron
// (JS↔natív, fő folyamat) átengednénk, az megakasztja a videót ("Megállásokat tapasztalsz") és
// lelassítja a felületet (mozi mód, teljes képernyő, élő chat). Ezek tartalmat visznek, nem reklámot.
const STREAM_HOSTS = /^https?:\/\/[^/?#]*(googlevideo\.com|\.c\.youtube\.com|ytimg\.l\.google\.com)[/:?#]/i;

function onBeforeRequest(d, cb) {
  if (STREAM_HOSTS.test(d.url)) return cb({});
  const e = S().adblock && d.resourceType !== 'mainFrame' && ensureEngine();
  if (!e || !/^(https?|wss?):/.test(d.url)) return cb({});
  const wc = wcOf(d);
  const top = wc ? wc.getURL() : '';
  if (!top || allowed(host(top)) || /^(glass|chrome-extension|devtools):/.test(top)) return cb({});
  let src = top;
  try { if (d.frame && d.frame.url && /^https?:/.test(d.frame.url)) src = d.frame.url; } catch {}
  let r;
  try { r = e.check(d.url, src, TYPES[d.resourceType] || 'other', d.method || 'GET', true); } catch { return cb({}); }
  if (r.redirect && /^data:/.test(r.redirect)) { bump(d.webContentsId, d.url); return cb({ redirectURL: r.redirect }); }
  if (r.should_block) { bump(d.webContentsId, d.url); return cb({ cancel: true }); }
  if (r.rewritten_url && r.rewritten_url !== d.url) return cb({ redirectURL: r.rewritten_url });
  cb({});
}

let ipcReady = false;
function setupIpc() {
  if (ipcReady) return; ipcReady = true;
  // a keret első betöltésekor: elrejtő szabályok + scriptletek az adott oldalhoz (szinkron, hogy a scriptletek az oldal kódja előtt fussanak)
  ipcMain.on('gb-cosmetic', (ev, url) => {
    // a returnValue csak egyszer állítható (az azonnal válaszol)
    let out = null;
    try {
      const top = ev.sender && !ev.sender.isDestroyed() ? ev.sender.getURL() : url;
      const on = S().adblock && /^https?:/.test(url) && !allowed(host(top)) && !allowed(host(url));
      const e = on && S().cosmetic && ensureEngine();
      if (e) {
        const r = e.urlCosmeticResources(url);
        out = { hide: r.hide_selectors || [], script: r.injected_script || '', exceptions: r.exceptions || [], generichide: !!r.generichide, procedural: (r.procedural_actions || []).slice(0, 300) };
      }
      // célzott YouTube-hirdetésblokkoló (a motor ezt nem tudja, lásd yt-adblock.js)
      if (on && isYouTube(host(url))) {
        if (!out) out = { hide: [], script: '', exceptions: [], generichide: false, procedural: [] };
        out.script = YT_SCRIPT + '\n' + (out.script || '');
        // A YouTube erősen dinamikus (SPA): a lap folyton épít/cserél DOM-ot. Az általános
        // osztály/azonosító alapú kozmetikai figyelés (MutationObserver + IPC minden mutációnál)
        // itt rengeteg CPU-t eszik betöltéskor, videóváltáskor, teljes képernyőre váltáskor,
        // miközben a YT-hirdetéseket a fenti saját script + a domain-specifikus hide szabályok
        // már kezelik. Ezért a YouTube-on kikapcsoljuk az általános figyelést (de a hide marad).
        out.generichide = true;
      }
    } catch {}
    ev.returnValue = out;
  });
  // az oldalon megjelenő osztályok/azonosítók alapján az általános elrejtő szabályok
  ipcMain.handle('gb-cosmetic-ids', (ev, classes, ids, exceptions) => {
    try {
      const e = S().adblock && S().cosmetic && ensureEngine();
      if (!e) return [];
      return e.hiddenClassIdSelectors((classes || []).slice(0, 2000), (ids || []).slice(0, 2000), exceptions || []);
    } catch { return []; }
  });
}
function enable(ses) {
  if (sessions.has(ses)) return;
  sessions.add(ses);
  ensureEngine();
  setupIpc();
  ses.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, '..', 'preload', 'cosmetic.js') });
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, onBeforeRequest);
}

module.exports = {
  enable, refresh, allowed, host,
  setOnCount(f) { onCount = f; },
  resetCount(wcId) { counts.delete(wcId); },
  count(wcId) { const c = counts.get(wcId); return c ? c.n : 0; },
  details(wcId) { const c = counts.get(wcId); return c ? [...c.hosts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12) : []; },
  toggleSite(h) {
    const st = store.get().settings, al = st.data.allow, i = al.indexOf(h);
    if (i >= 0) al.splice(i, 1); else al.push(h);
    st.save(); return i >= 0; // true = a blokkolás újra be van kapcsolva
  },
  settingsChanged() { ensureEngine(); refresh(false); },
  ready: () => !!ensureEngine(),
};
