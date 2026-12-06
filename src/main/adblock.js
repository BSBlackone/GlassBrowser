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
const privacy = require('./privacy');
const { farbleScript } = require('./farble');

let engine = null;
let kind = null;
const sessions = new Set();
const counts = new Map(); // webContentsId -> { n, hosts }
let onCount = () => {};
const resDir = () => app.isPackaged ? path.join(process.resourcesPath, 'adblock') : path.join(__dirname, '..', '..', 'resources', 'adblock');
// A gyorsítótár a programverzióhoz kötött: frissítés után a telepítőbe épített (friss, az új
// formátumú) motor indul, nem egy régebbi verzió által mentett – különben pl. a 1.1.29-ben bekerült
// uBO scriptletek és listajogosultságok a frissítést követő akár 6 óráig nem működtek.
const VER = app.getVersion();
const cacheFile = k => path.join(app.getPath('userData'), `adblock-${VER}-${k}.dat`);
const resCacheFile = () => path.join(app.getPath('userData'), `adblock-${VER}-resources.json`);
// a régi verziók gyorsítótárait töröljük (helyfoglalás)
setTimeout(() => {
  try {
    const dir = app.getPath('userData');
    for (const f of fs.readdirSync(dir)) {
      if (/^adblock-(full|standard)\.dat$|^adblock-resources\.json$/.test(f) || (/^adblock-\d[\w.-]*-(full\.dat|standard\.dat|resources\.json)$/.test(f) && !f.startsWith(`adblock-${VER}-`))) fs.unlink(path.join(dir, f), () => {});
    }
  } catch {}
}, 15000);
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
// Google bejelentkezés: ide semmit nem injektálunk és semmit nem szűrünk – a Google a módosított lapot
// „nem biztonságos böngészőként” utasítja el (lásd main.js loginHeaders)
const isGoogleLogin = h => h === 'accounts.google.com' || h === 'accounts.youtube.com';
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
// ha a motor fájlja hiányzik / sérült, NEM próbáljuk újra minden egyes kérésnél (az több MB-os fájl
// szinkron olvasása lett volna kérésenként) – csak a következő listafrissítés után
let failedKind = null;
function ensureEngine() {
  const k = useKind();
  if (engine && kind === k) return engine;
  if (failedKind === k) return engine;
  const e = load(k);
  if (e) { engine = e; kind = k; failedKind = null; } else failedKind = k;
  return engine;
}
// 6 óránként frissítjük a listákat + scriptlet-könyvtárat + debounce szabályokat a háttérben
// (a Brave a komponenseit szintén napközben többször frissíti)
let refreshing = false;
async function refresh(force) {
  const k = useKind(), f = cacheFile(k);
  if (refreshing) return;
  try { if (!force && Date.now() - fs.statSync(f).mtimeMs < 6 * 3600e3) return; } catch {}
  refreshing = true;
  privacy.refreshRules(u => net.fetch(u)).catch(() => {});
  try {
    const r = await build(u => net.fetch(u), { cookies: k === 'full' });
    fs.writeFileSync(f, r.data);
    // a frissített scriptlet-könyvtárat is elmentjük, hogy újraindítás után is meglegyen
    if (r.resources) { try { fs.writeFileSync(resCacheFile(), r.resources); resCache = JSON.parse(r.resources); } catch {} }
    if (useKind() === k) { engine = r.engine; kind = k; }
    failedKind = null;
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

// fő keret: követő átirányítók átugrása + követő paraméterek levágása (Brave debounce / query filter)
function onNavigation(d, cb) {
  if (!S().adblock || S().trackingLinks === false || d.method !== 'GET' || !/^https?:/.test(d.url) || allowed(host(d.url))) return cb({});
  let to = null;
  try { to = privacy.navigation(d.url, d.referrer); } catch {}
  if (to && to !== d.url) { bump(d.webContentsId, d.url); return cb({ redirectURL: to }); }
  cb({});
}

// CNAME-felfedés: csak első féltől származó (a lappal azonos eTLD+1) kéréseknél, ott rejtőzködnek
// az álcázott követők. Csak ha a sima ellenőrzés nem blokkolt.
const CNAME_TYPES = new Set(['script', 'xmlhttprequest', 'image', 'ping', 'sub_frame', 'other', 'websocket']);
function cnameCheck(e, d, u, src, type) {
  if (S().cname === false || !CNAME_TYPES.has(type)) return null;
  const h = u.hostname;
  if (h === host(src) || privacy.base(h) !== privacy.base(privacy.hostOf(src))) return null;
  const test = names => {
    for (const n of names || []) {
      if (privacy.base(n) === privacy.base(h)) continue; // ugyanaz az oldal – nem álcázás
      const v = new URL(u.href); v.hostname = n;
      try { const r = e.check(v.href, src, type, d.method || 'GET', true); if (r.should_block && !r.exception) return true; } catch {}
    }
    return false;
  };
  const c = privacy.cnameOf(h);
  return c instanceof Promise ? c.then(test) : test(c);
}

function onBeforeRequest(d, cb) {
  if (STREAM_HOSTS.test(d.url)) return cb({});
  if (d.resourceType === 'mainFrame') return onNavigation(d, cb);
  const e = S().adblock && ensureEngine();
  if (!e || !/^(https?|wss?):/.test(d.url)) return cb({});
  const wc = wcOf(d);
  let top = wc ? wc.getURL() : '';
  // Service worker / háttér kérések: nincs hozzájuk lap (webContents), korábban ezért minden
  // átment. Most a hivatkozó (a worker szkriptje / az oldal) alapján szűrjük őket is.
  const sw = !wc;
  if (sw) {
    const ref = d.referrer || '';
    if (/^(chrome-extension|devtools|glass):/.test(ref)) return cb({});
    top = /^https?:/.test(ref) ? ref : d.url;
  }
  if (!top || /^(glass|chrome-extension|devtools):/.test(top)) return cb({});
  const th = host(top);
  if (allowed(th) || isGoogleLogin(th)) return cb({});
  let src = top;
  try { if (d.frame && d.frame.url && /^https?:/.test(d.frame.url)) src = d.frame.url; } catch {}
  const type = TYPES[d.resourceType] || 'other';
  let r;
  try { r = e.check(d.url, src, type, d.method || 'GET', true); } catch { return cb({}); }
  if (r.redirect && /^data:/.test(r.redirect)) { if (!sw) bump(d.webContentsId, d.url); return cb({ redirectURL: r.redirect }); }
  if (r.should_block) { if (!sw) bump(d.webContentsId, d.url); return cb({ cancel: true }); }
  if (r.rewritten_url && r.rewritten_url !== d.url) return cb({ redirectURL: r.rewritten_url });
  if (r.exception) return cb({});
  let u; try { u = new URL(d.url); } catch { return cb({}); }
  const c = cnameCheck(e, d, u, src, type);
  const fin = block => { if (block) { if (!sw) bump(d.webContentsId, d.url); cb({ cancel: true }); } else cb({}); };
  if (c instanceof Promise) c.then(fin, () => cb({})); else fin(c);
}

let ipcReady = false;
const lastSkip = new Map(); // YouTube „Reklám átugrása” kattintások ritkítása, fülenként
function setupIpc() {
  if (ipcReady) return; ipcReady = true;
  // a keret első betöltésekor: elrejtő szabályok + scriptletek az adott oldalhoz (szinkron, hogy a scriptletek az oldal kódja előtt fussanak)
  ipcMain.on('gb-cosmetic', (ev, url, isMain) => {
    // a returnValue csak egyszer állítható (az azonnal válaszol)
    let out = null;
    try {
      const top = ev.sender && !ev.sender.isDestroyed() ? ev.sender.getURL() : url;
      if (isGoogleLogin(host(top)) || isGoogleLogin(host(url))) { ev.returnValue = null; return; }
      const shieldsOff = allowed(host(top)) || allowed(host(url));
      const on = S().adblock && /^https?:/.test(url) && !shieldsOff;
      const e = on && S().cosmetic && ensureEngine();
      const empty = () => ({ hide: [], script: '', exceptions: [], generichide: false, procedural: [] });
      if (e) {
        const r = e.urlCosmeticResources(url);
        // YouTube kompatibilis mód: YouTube-on NEM futnak a uBO scriptletek (a lejátszó-válasz
        // átírása egyes fiókoknál / YouTube-kísérleteknél fekete lejátszót okozhat)
        const ytc = S().ytCompat && (isYouTube(host(url)) || isYouTube(host(top)));
        // a uBO scriptletek közös állapota (scriptletGlobals) – saját hatókörben, hogy a lap ne lássa
        const inj = r.injected_script && !ytc ? `(function(){const scriptletGlobals={};\n${r.injected_script}\n})();` : '';
        out = { hide: r.hide_selectors || [], script: inj, exceptions: r.exceptions || [], generichide: !!r.generichide, procedural: (r.procedural_actions || []).slice(0, 300) };
      }
      // célzott YouTube-hirdetésblokkoló (a motor ezt nem tudja, lásd yt-adblock.js) – csak a fő kereten
      if (on && isMain !== false && isYouTube(host(url))) {
        if (!out) out = empty();
        out.script = YT_SCRIPT + '\n' + (out.script || '');
        // A YouTube erősen dinamikus (SPA): a lap folyton épít/cserél DOM-ot. Az általános
        // osztály/azonosító alapú kozmetikai figyelés (MutationObserver + IPC minden mutációnál)
        // itt rengeteg CPU-t eszik betöltéskor, videóváltáskor, teljes képernyőre váltáskor,
        // miközben a YT-hirdetéseket a fenti saját script + a domain-specifikus hide szabályok
        // már kezelik. Ezért a YouTube-on kikapcsoljuk az általános figyelést (de a hide marad).
        out.generichide = true;
        out.yt = true;
      }
      // fingerprinting elleni védelem (Brave farbling) – a pajzs kikapcsolásával együtt kikapcsol
      if (S().fingerprint !== false && /^https?:/.test(url) && !shieldsOff && !(S().ytCompat && (isYouTube(host(url)) || isYouTube(host(top))))) {
        const seed = privacy.fpSeed(/^https?:/.test(top) ? top : url);
        if (seed) { if (!out) out = empty(); out.script = farbleScript(seed) + '\n' + (out.script || ''); }
      }
    } catch {}
    ev.returnValue = out;
  });
  // YouTube „Reklám átugrása": a YouTube a JS-ből szimulált (nem valódi) kattintást figyelmen kívül
  // hagyja (event.isTrusted), ezért a gombot a fő folyamatból, valódi egéreseménnyel nyomjuk meg
  ipcMain.on('gb-yt-skip', (ev, x, y) => {
    try {
      const wc = ev.sender;
      if (!wc || wc.isDestroyed() || !isYouTube(host(wc.getURL())) || !S().adblock || allowed(host(wc.getURL()))) return;
      if (!(x >= 0 && y >= 0 && x < 10000 && y < 10000)) return;
      const now = Date.now();
      if (now - (lastSkip.get(wc.id) || 0) < 700) return;
      lastSkip.set(wc.id, now);
      x = Math.round(x); y = Math.round(y);
      wc.sendInputEvent({ type: 'mouseMove', x, y });
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    } catch {}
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
  resetCount(wcId) { counts.delete(wcId); lastSkip.delete(wcId); },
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
