// GlassBrowser – fő folyamat: indítás, munkamenetek, bővítmények, blokkoló, letöltések, parancsok
'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, session, ipcMain, protocol, net, Menu, clipboard, shell, dialog, webContents, nativeTheme, desktopCapturer } = require('electron');

const IS_MAC = process.platform === 'darwin';
const PART = 'persist:glass';

/* ---------- gyorsítás: Chromium kapcsolók (indulás előtt) ---------- */
const sw = (k, v) => app.commandLine.appendSwitch(k, v);
// Grafikus gyorsítás mód (Beállítások → Teljesítmény), indítás ELŐTT kell tudni, ezért közvetlenül
// a settings.json-ból olvassuk: 'auto' (alap) | 'safe' (hardveres videódekódolás nélkül) | 'off'.
// JAVÍTÁS (1.1.39): korábban mindig kényszerítettük a GPU-t (ignore-gpu-blocklist, zero-copy,
// gpu-rasterization). A Chromium tiltólistája épp a hibás videókártya-meghajtókat védi: ezeken a
// kényszerítés miatt a YouTube lejátszó fekete maradt, hang nélkül (a dekóder nem adott képet, így a
// lejátszás el sem indult). Most a Chromium dönt (a jó gépeken ugyanúgy GPU-val megy), és ha a
// lejátszó mégis elakad, a böngésző magától biztonságos módra vált (lásd media-guard.js).
const GPU_MODE = (() => {
  try { const g = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')).gpu; if (g === 'safe' || g === 'off') return g; } catch {}
  return 'auto';
})();
if (GPU_MODE === 'off') app.disableHardwareAcceleration();
else if (GPU_MODE === 'safe') { sw('disable-accelerated-video-decode'); sw('disable-gpu-rasterization'); sw('disable-zero-copy'); }
sw('enable-quic');
sw('enable-smooth-scrolling');
// PrefetchUseContentRefactor:start_spare_renderer/false – JAVÍTÁS (1.1.35): ha egy oldal előtölt
// egy linket (pl. WordPress webshopok „speculation rules” előtöltése egérrel rámutatáskor), a Chromium
// indít egy tartalék renderer folyamatot. Electron 39-ben ezt egy bővítmény háttérszkriptje (service
// worker) is megkaphatja, amit a Chromium tilt („Unsuitable process reused for site chrome-extension://…”),
// és azonnal leállítja az EGÉSZ böngészőt – ez zárta be a GlassBrowsert termékre kattintáskor.
// Az előtöltés megmarad, csak a tartalék folyamat nem indul el. (Electron 44 már magától kezeli.)
sw('enable-features', 'ParallelDownloading,BackForwardCache,CanvasOopRasterization,PlatformHEVCDecoderSupport,ThrottleDisplayNoneAndVisibilityHiddenCrossOriginIframes,WebAssemblyLazyCompilation,LazyFrameLoading,LazyImageLoading,PrefetchUseContentRefactor:start_spare_renderer/false');
sw('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');
// MEGJEGYZÉS: a --process-per-site kapcsoló (1.1.19) a WebContentsView-knél fehér/üres lapot
// okozott újranyitáskor (csak frissítésre töltött be), ezért eltávolítva. A memóriát a tétlen
// fülek altatása szabadítja fel, ami ennél sokkal nagyobb megtakarítás és nem érinti a renderelést.
sw('autoplay-policy', 'document-user-activation-required');
app.setAppUserModelId('app.glassbrowser');

protocol.registerSchemesAsPrivileged([
  { scheme: 'glass', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
]);

// hibanapló: a fő folyamat váratlan hibái ne zárják be a böngészőt, csak kerüljenek a naplóba
function crashLog(kind, err) {
  try {
    const f = require('path').join(app.getPath('userData'), 'hibanaplo.txt');
    const line = `[${new Date().toISOString()}] ${kind}: ${err && err.stack || err}\n`;
    const fsx = require('fs'); try { if (fsx.statSync(f).size > 512 * 1024) fsx.unlinkSync(f); } catch {}
    fsx.appendFileSync(f, line);
  } catch {}
  console.error(kind, err);
}
process.on('uncaughtException', e => crashLog('uncaughtException', e));
process.on('unhandledRejection', e => crashLog('unhandledRejection', e));
app.on('child-process-gone', (_, d) => { if (d.reason !== 'clean-exit') crashLog('child-process-gone', `${d.type} ${d.reason} ${d.exitCode}`); });
app.on('render-process-gone', (_, wc, d) => { if (d.reason !== 'clean-exit') crashLog('render-process-gone', `${d.reason} ${d.exitCode} ${wc && !wc.isDestroyed() ? wc.getURL().slice(0, 120) : ''}`); });
try { require('electron').crashReporter.start({ uploadToServer: false }); } catch {}

// egy példány: a második indítás (pl. link megnyitása) a meglévő ablakba nyit lapot
if (!app.requestSingleInstanceLock()) { app.quit(); return; }

const store = require('./store');
const history = require('./history');
const adblock = require('./adblock');
const hub = require('./hub');
const updater = require('./updater');
const passwords = require('./passwords');
const importer = require('./importer');
const cdpcookies = require('./cdpcookies');
const W = require('./window');
const theme = require('../ui/theme');
const { BrowserWin, windows, fromWebContents, fromBrowserWindow, NEWTAB } = W;

const S = () => store.get().settings.data;
require('./media-guard').init({ store, crashLog, fromWebContents, gpuMode: GPU_MODE, isYouTube: require('./yt-adblock').isYouTube, host: adblock.host });
let extensions = null;
let quitting = false;

/* ---------- segédek ---------- */
function searchUrl(q) { const e = store.SEARCH[S().search] || store.SEARCH.google; return e.url.replace('%s', encodeURIComponent(q)); }
function resolveInput(s) {
  s = String(s || '').trim(); if (!s) return null;
  if (/^(https?|file|glass|chrome|chrome-extension|about|data|view-source|blob):/i.test(s)) return s;
  if (/^localhost(:\d+)?(\/|$)/i.test(s) || /^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/|$)/.test(s) || /^\[[0-9a-f:]+\](:\d+)?/i.test(s)) return 'http://' + s;
  if (!/\s/.test(s) && /^[^\s/?#]+\.[a-z¡-￿]{2,}\.?(:\d+)?([/?#].*)?$/i.test(s)) return 'https://' + s;
  return searchUrl(s);
}
const cleanUA = ua => ua.replace(/\s(Electron|glassbrowser|GlassBrowser)\/\S+/gi, '');
function lastWin() { return BrowserWin.lastFocused && !BrowserWin.lastFocused.win.isDestroyed() ? BrowserWin.lastFocused : [...windows].pop() || null; }
function normalWin() {
  const l = lastWin(); if (l && !l.incognito) return l;
  return [...windows].find(w => !w.incognito) || null;
}
function broadcastUI(ch, data) { for (const w of windows) { w.ui(ch, data); w.ov(ch, data); } }
function openUrlsFromArgv(argv) {
  const urls = argv.slice(1).filter(a => /^(https?|file):\/\//i.test(a) || (/\.(html?|pdf|svg|xhtml)$/i.test(a) && !a.startsWith('-') && fs.existsSync(a)))
    .map(a => /^[a-z]+:\/\//i.test(a) ? a : pathToFileURL(path.resolve(a)).href);
  return urls;
}

/* ---------- munkamenet (oldalak) ---------- */

/* ---------- Google bejelentkezés ----------
   A Google letiltja a bejelentkezést („Lehetséges, hogy ez a böngésző nem biztonságos”), ha a böngésző
   azonosítója ellentmond annak, amit a motor valójában mutat: pl. Firefox fejléc Chromium JS-sel, vagy
   „Chrome” azonosító a Google Chrome többi jele nélkül. A működő megoldás (Orca, Freedom, t3code mérései
   szerint is) az ŐSZINTE azonosító: a bejelentkező oldalakon az Electron eredeti, módosítatlan UA-ja megy
   fejlécben és a navigator.userAgent-ben is, a Chromium Client Hints érintetlen, és ott semmilyen
   oldalba injektált szkript (fingerprint-védelem, scriptletek) nem fut. Minden más oldal a tisztított UA-t kapja. */
const GOOGLE_LOGIN = /^https:\/\/accounts\.(google|youtube)\.com(?:[/:?#]|$)/i;
let electronUA = '';
function loginHeaders(ses) {
  ses.webRequest.onBeforeSendHeaders({ urls: ['https://accounts.google.com/*', 'https://accounts.youtube.com/*'] }, (d, cb) => {
    const h = d.requestHeaders;
    if (electronUA) for (const k of Object.keys(h)) if (k.toLowerCase() === 'user-agent') h[k] = electronUA;
    cb({ requestHeaders: h });
  });
}
ipcMain.on('gb-login-ua', ev => { ev.returnValue = electronUA; });
// A webContents.setUserAgent navigáció közben összeomlaszthatja a böngészőt, ezért a lap azonosítóját
// (navigator.userAgent) a tab preload állítja vissza az eredetire az accounts.google.com oldalon. Itt csak a sütiket mentjük
// azonnal lemezre a bejelentkezés után, hogy egy váratlan bezárás se vigye el őket.
function loginUA(wc) {
  let wasLogin = false, t = null;
  wc.on('did-navigate', (e, url) => {
    const isLogin = GOOGLE_LOGIN.test(url || '');
    if (wasLogin && !isLogin) { clearTimeout(t); t = setTimeout(() => { if (!wc.isDestroyed()) wc.session.cookies.flushStore().catch(() => {}); }, 1500); }
    wasLogin = isLogin;
  });
}
const sessions = new Map();
// Inkognitó: az összes nyitott inkognitó ablak EGY közös, csak memóriában élő munkamenetet használ
// (mint a Chrome-ban – a bejelentkezés látszik a másik inkognitó ablakban is, és a fül átvihető
// inkognitó ablakok között). Ha az utolsó inkognitó ablak is bezárul, a munkamenetet eldobjuk és
// letöröljük; a következő inkognitó ablak már tiszta lappal indul.
let incogSes = null;
function sessionFor(incognito) {
  if (!incognito) return setupSession(session.fromPartition(PART), false);
  if (!incogSes) incogSes = setupSession(session.fromPartition('incognito-' + Date.now().toString(36)), true);
  return incogSes;
}
function incognitoClosed() {
  if (!incogSes || [...windows].some(w => w.incognito && !w.win.isDestroyed())) return;
  const ses = incogSes; incogSes = null; sessions.delete(ses);
  ses.clearStorageData().catch(() => {}); ses.clearCache().catch(() => {});
  // az inkognitó letöltések listája is felejtődjön el
  for (const [id, d] of [...incogDls]) if (d.state !== 'progressing') incogDls.delete(id);
}
function setupSession(ses, incognito) {
  if (sessions.has(ses)) return ses;
  sessions.set(ses, { incognito });
  ses.setUserAgent(cleanUA(ses.getUserAgent()));
  ses.setSpellCheckerEnabled(false);
  adblock.enable(ses);
  loginHeaders(ses);
  // belső oldalak: glass://newtab, glass://settings …
  ses.protocol.handle('glass', req => glassProtocol(req));
  ses.on('will-download', (e, item, wc) => onDownload(item, wc, incognito));
  ses.setPermissionRequestHandler((wc, perm, cb, details) => onPermission(wc, perm, cb, details));
  ses.setPermissionCheckHandler((wc, perm, origin) => permCheck(perm, origin));
  ses.setDisplayMediaRequestHandler((req, cb) => {
    desktopCapturer.getSources({ types: ['screen', 'window'] }).then(src => cb(src.length ? { video: src[0] } : {})).catch(() => cb({}));
  }, { useSystemPicker: true });
  return ses;
}
const PAGES = { newtab: 'newtab.html', settings: 'app.html', history: 'app.html', bookmarks: 'app.html', downloads: 'app.html', extensions: 'app.html', about: 'app.html', passwords: 'app.html', import: 'app.html', error: 'error.html' };
function glassProtocol(req) {
  const u = new URL(req.url);
  // webes oldalak nem tölthetik be / ágyazhatják be a belső oldalakat
  const ref = req.headers.get('referer') || '';
  if (ref && !ref.startsWith('glass:')) return new Response('Tiltott', { status: 403 });
  if (u.host === 'ext-icon') {
    const f = extIconFile(decodeURIComponent(u.pathname.slice(1)));
    if (!f) return new Response('', { status: 404 });
    return net.fetch(pathToFileURL(f).href).catch(() => new Response('', { status: 404 }));
  }
  const root = path.join(__dirname, '..');
  let file;
  if (u.pathname === '/' || u.pathname === '') file = path.join(root, 'pages', PAGES[u.host] || 'newtab.html');
  else if (u.pathname.startsWith('/ui/')) file = path.join(root, 'ui', decodeURIComponent(u.pathname.slice(4)));
  else file = path.join(root, 'pages', decodeURIComponent(u.pathname.slice(1)));
  if (!file.startsWith(root + path.sep)) return new Response('Nem található', { status: 404 });
  return net.fetch(pathToFileURL(file).href).then(r => {
    // frissítés után se maradjon régi változat a gyorsítótárban
    const h = new Headers(r.headers); h.set('Cache-Control', 'no-store');
    return new Response(r.body, { status: r.status, headers: h });
  }).catch(() => new Response('Nem található', { status: 404 }));
}

/* ---------- engedélyek (kamera, mikrofon, hely, értesítés…) ---------- */
const SAFE = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'keyboardLock', 'speaker-selection', 'storage-access', 'top-level-storage-access', 'idle-detection', 'window-management', 'background-sync']);
const ASK = { media: 'kamera / mikrofon', geolocation: 'tartózkodási hely', notifications: 'értesítések', midi: 'MIDI eszközök', midiSysex: 'MIDI eszközök', 'clipboard-read': 'vágólap olvasása', openExternal: 'külső alkalmazás megnyitása', 'display-capture': 'képernyő megosztása', hid: 'HID eszközök', serial: 'soros port', usb: 'USB eszközök' };
function originOf(u) { try { return new URL(u).origin; } catch { return ''; } }
function permCheck(perm, origin) {
  if (SAFE.has(perm)) return true;
  if (/^(chrome-extension|glass):/.test(origin || '')) return true;
  const p = S().perms[originOf(origin)];
  if (p && perm in p) return !!p[perm];
  return perm === 'media' ? false : false;
}
function onPermission(wc, perm, cb, details) {
  const url = details.requestingUrl || (wc && wc.getURL()) || '';
  if (SAFE.has(perm) || /^(chrome-extension|glass):/.test(url)) return cb(true);
  if (!ASK[perm]) return cb(false);
  const origin = originOf(url);
  const saved = S().perms[origin];
  if (saved && perm in saved) return cb(!!saved[perm]);
  const { bw, tab } = fromWebContents(wc);
  if (!bw || !tab || bw.active !== tab) return cb(false);
  let what = ASK[perm];
  if (perm === 'media' && details.mediaTypes) what = details.mediaTypes.map(t => t === 'video' ? 'kamera' : 'mikrofon').join(' és ');
  if (perm === 'openExternal' && details.externalURL) what = 'megnyitás: ' + details.externalURL.split(':')[0] + ' alkalmazás';
  if (bw.permResolve) bw.permResolve(null);
  bw.permResolve = (ans) => {
    bw.permResolve = null;
    if (ans && ans.remember && perm !== 'openExternal') { const st = store.get().settings; (st.data.perms[origin] = st.data.perms[origin] || {})[perm] = !!ans.allow; st.save(); }
    cb(!!(ans && ans.allow));
  };
  bw.openPopup('perm', { origin, host: adblock.host(url), what, perm });
}

/* ---------- letöltések ---------- */
const dls = new Map(); // id -> { item, info }
// az inkognitó letöltések csak memóriában (korábban a közös listába kerültek, és a következő normál
// letöltés mentésekor a downloads.json-ba is kiíródtak)
const incogDls = new Map(); // id -> info
let dlSeq = Date.now();
function dlList() {
  const saved = store.get().downloads.data.slice(-200).reverse();
  if (!incogDls.size) return saved;
  return [...incogDls.values(), ...saved].sort((a, b) => (b.start || 0) - (a.start || 0));
}
function dlSave(info) {
  const s = store.get().downloads;
  const i = s.data.findIndex(d => d.id === info.id);
  if (i >= 0) s.data[i] = info; else s.data.push(info);
  if (s.data.length > 300) s.data.splice(0, s.data.length - 300);
  s.save(1500);
}
let dlTimer = null;
function dlBroadcast() {
  if (dlTimer) return;
  dlTimer = setTimeout(() => {
    dlTimer = null;
    const list = dlList(), active = list.filter(d => d.state === 'progressing');
    const recv = active.reduce((a, d) => a + d.received, 0), tot = active.reduce((a, d) => a + (d.total || 0), 0);
    const sum = { active: active.length, percent: tot ? recv / tot : -1, list: list.slice(0, 40) };
    broadcastUI('downloads', sum); broadcastPages('downloads', list);
    for (const w of windows) if (!w.win.isDestroyed()) w.win.setProgressBar(active.length ? (tot ? recv / tot : 2) : -1);
  }, 200);
}
function uniquePath(dir, name) {
  name = name.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 180) || 'letoltes';
  let p = path.join(dir, name), n = 1;
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  while (fs.existsSync(p) || [...dls.values()].some(d => d.info.path === p)) p = path.join(dir, `${base} (${n++})${ext}`);
  return p;
}
function onDownload(item, wc, incognito) {
  const id = String(++dlSeq);
  const dir = S().downloadDir && fs.existsSync(S().downloadDir) ? S().downloadDir : app.getPath('downloads');
  if (!S().askDownload) item.setSavePath(uniquePath(dir, item.getFilename()));
  const info = { id, url: item.getURL(), name: item.getFilename(), path: item.getSavePath(), total: item.getTotalBytes(), received: 0, state: 'progressing', paused: false, start: Date.now(), speed: 0, incognito };
  dls.set(id, { item, info });
  let lastB = 0, lastT = Date.now();
  item.on('updated', (_, state) => {
    const now = Date.now(), r = item.getReceivedBytes();
    if (now - lastT > 400) { info.speed = Math.round((r - lastB) * 1000 / (now - lastT)); lastB = r; lastT = now; }
    info.received = r; info.total = item.getTotalBytes(); info.paused = item.isPaused();
    info.path = item.getSavePath() || info.path; info.name = path.basename(info.path || info.name);
    info.state = state === 'interrupted' ? 'interrupted' : 'progressing';
    dlBroadcast();
  });
  item.once('done', (_, state) => {
    info.state = state; info.received = item.getReceivedBytes(); info.speed = 0; info.end = Date.now();
    info.path = item.getSavePath() || info.path; info.name = path.basename(info.path || info.name);
    if (!incognito) dlSave(info);
    dls.delete(id);
    dlBroadcast();
    if (state === 'completed' && IS_MAC) app.dock && app.dock.downloadFinished(info.path);
  });
  if (!incognito) dlSave(info);
  else incogDls.set(id, info);
  const { bw, tab } = fromWebContents(wc);
  (bw || lastWin()) && (bw || lastWin()).ui('download-started', { name: info.name });
  // ha a lap csak a letöltés miatt nyílt meg (nincs előzménye), bezárjuk, különben visszaáll az előző címre
  if (bw && tab) setTimeout(() => {
    if (!tab.wc || tab.wc.isDestroyed()) return;
    const cur = tab.wc.getURL();
    if (tab.wc.navigationHistory.length() <= 1 && (!cur || cur === 'about:blank') && bw.tabs.length > 1) bw.close(tab.id);
    else if (tab.url !== cur) { tab.url = cur || NEWTAB; tab.loading = false; bw.sendTab(tab); }
  }, 300);
  dlBroadcast();
}
function dlAction(id, act) {
  const d = dls.get(id), info = d ? d.info : incogDls.get(id) || store.get().downloads.data.find(x => x.id === id);
  if (!info) return;
  if (act === 'pause' && d) d.item.pause();
  else if (act === 'resume' && d) d.item.canResume() && d.item.resume();
  else if (act === 'cancel' && d) d.item.cancel();
  else if (act === 'open') shell.openPath(info.path);
  else if (act === 'show') shell.showItemInFolder(info.path);
  else if (act === 'retry') { const w = lastWin(); if (w && w.active && w.active.wc) w.active.wc.downloadURL(info.url); }
  else if (act === 'remove') { incogDls.delete(id); const s = store.get().downloads; s.data = s.data.filter(x => x.id !== id); s.save(); }
  dlBroadcast();
}

/* ---------- bővítmények (Chrome Web Store) ---------- */
function setupExtensions() {
  try {
    const { ElectronChromeExtensions } = require('electron-chrome-extensions');
    const ses = sessionFor(false);
    extensions = new ElectronChromeExtensions({
      session: ses,
      createTab: async (details) => {
        let bw = (details.windowId && [...windows].find(w => w.win.id === details.windowId)) || normalWin();
        if (!bw) bw = new BrowserWin({});
        const t = bw.newTab({ url: details.url || NEWTAB, active: details.active !== false });
        return [t.wc, bw.win];
      },
      selectTab: (wc, win) => { const bw = fromBrowserWindow(win); const { tab } = fromWebContents(wc); if (bw && tab) bw.select(tab.id); },
      removeTab: (wc, win) => { const bw = fromBrowserWindow(win); const { tab } = fromWebContents(wc); if (bw && tab) bw.close(tab.id); },
      createWindow: async (details) => {
        const urls = [].concat(details.url || []);
        const bw = new BrowserWin({ tabs: urls.length ? urls.map(u => ({ url: u })) : null });
        return bw.win;
      },
      removeWindow: (win) => { if (win && !win.isDestroyed()) win.close(); },
    });
    ElectronChromeExtensions.handleCRXProtocol(session.defaultSession);
    const { installChromeWebStore } = require('electron-chrome-web-store');
    installChromeWebStore({ session: ses, allowUnpackedExtensions: true, loadExtensions: false }).then(() => loadExtensions(ses)).then(() => broadcastUI('extensions-changed', {})).catch(e => console.warn('web store', e.message));
  } catch (e) { console.error('bővítmények:', e); }
}
const EXT_DIR = () => path.join(app.getPath('userData'), 'Extensions');
const extDisabled = () => { const st = store.get().settings; if (!st.data.extDisabled || typeof st.data.extDisabled !== 'object') st.data.extDisabled = {}; return st.data.extDisabled; };
// a telepített bővítmények betöltése (Extensions/<id>/<verzió> vagy Extensions/<mappa>), a kikapcsoltak kihagyásával
async function loadExtensions(ses) {
  const se = ses.extensions || ses, root = EXT_DIR(), found = [];
  const hasManifest = d => fs.existsSync(path.join(d, 'manifest.json'));
  let top = []; try { top = fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()); } catch { return; }
  for (const e of top) {
    const d = path.join(root, e.name);
    if (hasManifest(d)) { found.push(d); continue; }
    // több verzió: a legújabb
    let vers = []; try { vers = fs.readdirSync(d, { withFileTypes: true }).filter(x => x.isDirectory() && hasManifest(path.join(d, x.name))).map(x => x.name); } catch {}
    vers.sort((a, b) => { const pa = a.split(/[._]/).map(Number), pb = b.split(/[._]/).map(Number); for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = (pa[i] || 0) - (pb[i] || 0); if (x) return x; } return 0; });
    if (vers.length) found.push(path.join(d, vers[vers.length - 1]));
  }
  const off = extDisabled();
  for (const d of found) {
    try {
      const x = await se.loadExtension(d, { allowFileAccess: true });
      if (off[x.id]) { se.removeExtension(x.id); off[x.id] = extInfo(x); continue; }
      if (x.manifest.manifest_version === 3 && x.manifest.background && x.manifest.background.service_worker) {
        await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${x.id}`).catch(() => {});
      }
    } catch (e) { console.warn('bővítmény betöltése', d, e.message); }
  }
}
function extInfo(x) { return { id: x.id, name: x.name, version: x.version, path: x.path, description: (x.manifest && x.manifest.description) || '' }; }
function extList() {
  const ses = sessionFor(false), se = ses.extensions || ses, off = extDisabled();
  const on = se.getAllExtensions().filter(x => !off[x.id]).map(x => ({ ...extInfo(x), enabled: true }));
  const dis = Object.values(off).filter(x => x && x.id && !on.some(o => o.id === x.id)).map(x => ({ ...x, enabled: false }));
  return [...on, ...dis].map(x => ({ ...x, icon: `glass://ext-icon/${x.id}` })).sort((a, b) => a.name.localeCompare(b.name, 'hu'));
}
// a bővítmény saját ikonja a manifestből (a legnagyobb), ha nincs, a gomb ikonja
function extIconFile(id) {
  const ses = sessionFor(false), se = ses.extensions || ses;
  const x = se.getExtension(id) || extDisabled()[id]; if (!x || !x.path) return null;
  let m = x.manifest; if (!m) { try { m = JSON.parse(fs.readFileSync(path.join(x.path, 'manifest.json'), 'utf8')); } catch { return null; } }
  const act = m.action || m.browser_action || {};
  const sets = [m.icons, typeof act.default_icon === 'object' ? act.default_icon : null].filter(Boolean);
  for (const set of sets) {
    const k = Object.keys(set).sort((a, b) => b - a)[0];
    if (k) { const f = path.resolve(x.path, String(set[k]).replace(/^\//, '')); if (f.startsWith(path.resolve(x.path)) && fs.existsSync(f)) return f; }
  }
  if (typeof act.default_icon === 'string') { const f = path.resolve(x.path, act.default_icon.replace(/^\//, '')); if (f.startsWith(path.resolve(x.path)) && fs.existsSync(f)) return f; }
  return null;
}
async function extToggle(id, on) {
  const ses = sessionFor(false), se = ses.extensions || ses, off = extDisabled(), st = store.get().settings;
  if (on) {
    const info = off[id]; delete off[id]; st.save();
    if (info && info.path && !se.getExtension(id)) {
      const x = await se.loadExtension(info.path, { allowFileAccess: true });
      if (x.manifest.manifest_version === 3 && x.manifest.background && x.manifest.background.service_worker) await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${x.id}`).catch(() => {});
    }
  } else {
    const x = se.getExtension(id); if (x) { off[id] = extInfo(x); se.removeExtension(id); } st.save();
  }
  broadcastUI('extensions-changed', {});
  return extList();
}

/* ---------- jobb klikkes menü ---------- */
function contextMenu(wc, tab, bw, p) {
  const T = [];
  const add = (label, click, extra = {}) => T.push(Object.assign({ label, click }, extra));
  const sep = () => T.length && T[T.length - 1].type !== 'separator' && T.push({ type: 'separator' });
  const isYt = u => /^https:\/\/(www\.|m\.|music\.)?(youtube\.com\/(watch|shorts\/)|youtu\.be\/)/i.test(u || '');
  if (p.linkURL) {
    add('Megnyitás új lapon', () => bw.newTab({ url: p.linkURL, active: false, opener: tab && tab.id }));
    add('Megnyitás új ablakban', () => new BrowserWin({ tabs: [{ url: p.linkURL }] }));
    add('Megnyitás inkognitó ablakban', () => new BrowserWin({ incognito: true, tabs: [{ url: p.linkURL }] }));
    sep();
    add('Link mentése másként…', () => wc.downloadURL(p.linkURL));
    add('Link címének másolása', () => clipboard.writeText(p.linkURL));
    if (isYt(p.linkURL)) { sep(); add(`Letöltés a GlassDownloaddal (${S().ytQuality === 'mp3' ? 'MP3' : S().ytQuality + 'p'})`, () => ytDownload(bw, { url: p.linkURL, q: S().ytQuality })); }
    sep();
  }
  if (p.mediaType === 'image' && p.srcURL) {
    add('Kép megnyitása új lapon', () => bw.newTab({ url: p.srcURL, active: false, opener: tab && tab.id }));
    add('Kép mentése másként…', () => wc.downloadURL(p.srcURL));
    add('Kép másolása', () => wc.copyImageAt(p.x, p.y));
    add('Kép címének másolása', () => clipboard.writeText(p.srcURL));
    sep();
  } else if ((p.mediaType === 'video' || p.mediaType === 'audio') && p.srcURL && !p.srcURL.startsWith('blob:')) {
    add(p.mediaType === 'video' ? 'Videó mentése másként…' : 'Hang mentése másként…', () => wc.downloadURL(p.srcURL));
    add('Cím másolása', () => clipboard.writeText(p.srcURL));
    sep();
  }
  if (p.isEditable) {
    for (const s of (p.dictionarySuggestions || []).slice(0, 4)) add(s, () => wc.replaceMisspelling(s));
    if (p.dictionarySuggestions && p.dictionarySuggestions.length) sep();
    T.push({ label: 'Visszavonás', role: 'undo', enabled: p.editFlags.canUndo }, { label: 'Mégis', role: 'redo', enabled: p.editFlags.canRedo });
    sep();
    T.push({ label: 'Kivágás', role: 'cut', enabled: p.editFlags.canCut }, { label: 'Másolás', role: 'copy', enabled: p.editFlags.canCopy },
      { label: 'Beillesztés', role: 'paste', enabled: p.editFlags.canPaste }, { label: 'Beillesztés formázás nélkül', role: 'pasteAndMatchStyle', enabled: p.editFlags.canPaste },
      { label: 'Az összes kijelölése', role: 'selectAll' });
    sep();
  } else if (p.selectionText && p.selectionText.trim()) {
    const sel = p.selectionText.trim();
    T.push({ label: 'Másolás', role: 'copy' });
    const e = store.SEARCH[S().search] || store.SEARCH.google;
    const short = sel.length > 28 ? sel.slice(0, 26) + '…' : sel;
    if (/^\S+\.\S{2,}$/.test(sel) && !/\s/.test(sel)) add(`Ugrás ide: ${short}`, () => bw.newTab({ url: resolveInput(sel), opener: tab && tab.id }));
    add(`Keresés (${e.name}): „${short}”`, () => bw.newTab({ url: searchUrl(sel), opener: tab && tab.id }));
    sep();
  }
  if (!p.linkURL && !p.isEditable && !p.selectionText && p.mediaType === 'none' && tab) {
    const nh = wc.navigationHistory;
    add('Vissza', () => nh.goBack(), { enabled: nh.canGoBack() });
    add('Előre', () => nh.goForward(), { enabled: nh.canGoForward() });
    add('Újratöltés', () => wc.reload());
    sep();
    add('Mentés másként…', () => savePage(wc));
    add('Nyomtatás…', () => wc.print());
    if (/^https?:/.test(tab.url)) add('Lefordítás magyarra', () => bw.newTab({ url: 'https://translate.google.com/translate?sl=auto&tl=hu&u=' + encodeURIComponent(tab.url), opener: tab.id }));
    if (isYt(tab.url)) { sep(); add('Videó letöltése a GlassDownloaddal…', () => wc.send('yt:menu', {})); }
    sep();
  }
  if (extensions && tab && !tab.incognito) {
    try { const items = extensions.getContextMenuItems(wc, p); if (items.length) { sep(); T.push(...items); } } catch {}
  }
  sep();
  add('Vizsgálat', () => { wc.inspectElement(p.x, p.y); if (wc.isDevToolsOpened()) wc.devToolsWebContents && wc.devToolsWebContents.focus(); });
  Menu.buildFromTemplate(T).popup({ window: bw.win });
}
async function savePage(wc) {
  const r = await dialog.showSaveDialog({ defaultPath: path.join(app.getPath('downloads'), (wc.getTitle() || 'oldal').replace(/[\\/:*?"<>|]+/g, '_') + '.html'), filters: [{ name: 'Weboldal', extensions: ['html'] }] });
  if (!r.canceled && r.filePath) wc.savePage(r.filePath, 'HTMLComplete').catch(() => {});
}

/* ---------- YouTube → GlassHub / GlassDownload ---------- */
async function ytDownload(bw, a, silent) {
  const r = await hub.download(a);
  if (!silent && bw && !r.ok && r.error === 'nohub') bw.openPopup('notice', { kind: 'nohub', text: 'A letöltéshez a GlassHub kell (GlassDownload). Telepítsd vagy frissítsd a GlassHubot!' });
  return r;
}

/* ---------- billentyűparancsok (az oldalakon és a felületen is) ---------- */
function shortcut(bw, input) {
  if (input.type !== 'keyDown') return false;
  const c = IS_MAC ? input.meta : input.control, sh = input.shift, alt = input.alt, k = input.key, code = input.code;
  const t = bw.active;
  const go = (name, a) => { cmd(bw, name, a); return true; };
  // Esc: kilépés a teljes képernyőből (lap vagy ablak), bármelyik rétegben is ragadt be
  if (k === 'Escape' && !c && !sh && !alt && (bw.htmlFs || bw.win.isFullScreen())) return go('fullscreen');
  if (c && !alt) {
    if (code === 'KeyT') return sh ? go('reopen') : go('new-tab');
    if (code === 'KeyN') return go(sh ? 'new-incognito' : 'new-window');
    if (code === 'KeyW' || k === 'F4') return go('close-tab', t && t.id);
    if (k === 'Tab' || k === 'PageDown' || k === 'PageUp') return go('cycle', (k === 'PageUp' || (k === 'Tab' && sh)) ? -1 : 1);
    if (/^Digit[1-9]$/.test(code) && !sh) return go('select-index', +code.slice(5));
    if (code === 'KeyL') return go('focus-address');
    if (code === 'KeyR') return go('reload', sh);
    if (code === 'KeyF') return go('find');
    if (code === 'KeyG') return go('find-next', !sh);
    if (code === 'KeyD' && !sh) return go('bookmark');
    if (code === 'KeyB' && sh) return go('toggle-bookmarks-bar');
    if (code === 'KeyH' && !IS_MAC) return go('open-page', 'history');
    if (code === 'KeyY' && IS_MAC) return go('open-page', 'history');
    if (code === 'KeyJ' && !sh) return go('open-page', 'downloads'); // Ctrl+Shift+J: fejlesztői eszközök (lent)
    if (code === 'Equal' || code === 'NumpadAdd' || k === '+') return go('zoom', 1);
    if (code === 'Minus' || code === 'NumpadSubtract') return go('zoom', -1);
    if (code === 'Digit0' || code === 'Numpad0') return go('zoom', 0);
    if (code === 'KeyP' && !sh) return go('print');
    if (code === 'KeyU') return go('view-source');
    if (code === 'KeyI' && sh) return go('devtools');
    if (code === 'KeyJ' && sh) return go('devtools');
    if (code === 'Delete' && sh) return go('open-page', 'settings#privacy');
    if (code === 'Comma' && IS_MAC) return go('open-page', 'settings');
    if (code === 'BracketLeft' && IS_MAC) return go('back');
    if (code === 'BracketRight' && IS_MAC) return go('forward');
    if (k === 'F5') return go('reload', true);
  }
  if (!c && !sh && alt) {
    if (k === 'ArrowLeft') return go('back');
    if (k === 'ArrowRight') return go('forward');
    if (code === 'KeyD') return go('focus-address');
    if (code === 'Home') return go('home');
  }
  if (!c && !alt) {
    if (k === 'F5') return go('reload', sh);
    if (k === 'F6') return go('focus-address');
    if (k === 'F3') return go('find-next', !sh);
    if (k === 'F11') return go('fullscreen');
    if (k === 'F12') return go('devtools');
    if (k === 'BrowserBack') return go('back');
    if (k === 'BrowserForward') return go('forward');
  }
  return false;
}

/* ---------- webContents beállítása (fülek, felület) ---------- */
function setupWebContents(wc, tab, bwHint) {
  wc.on('before-input-event', (e, input) => {
    const { bw } = fromWebContents(wc);
    const w = bw || bwHint;
    if (w && shortcut(w, input)) e.preventDefault();
  });
  if (!tab) {
    // a felület nem navigálhat el
    wc.on('will-navigate', e => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    return;
  }
  // weboldal nem navigálhat belső (glass://) oldalra – közvetlenül sem, és szerveroldali átirányítással sem
  const noGlass = (e, url) => { if (/^glass:/i.test(url) && !/^glass:/i.test(wc.getURL())) e.preventDefault(); };
  wc.on('will-navigate', noGlass);
  wc.on('will-redirect', noGlass);
  loginUA(wc);
  wc.on('did-navigate', () => pwNavigated(wc));
  wc.on('did-navigate-in-page', (_, __, main) => { if (main) pwNavigated(wc); });
  wc.setWindowOpenHandler(({ url, disposition, features }) => {
    const { bw, tab: t } = fromWebContents(wc);
    if (!bw) return { action: 'deny' };
    if (/^glass:/i.test(url) && !/^glass:/i.test(wc.getURL())) return { action: 'deny' };
    // valódi felugró ablak (pl. Google/Facebook bejelentkezés) – megtartjuk az opener kapcsolatot
    if (disposition === 'new-window' && /width|height|popup/i.test(features || '')) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#ffffff', webPreferences: { sandbox: true, contextIsolation: true } } };
    }
    if (disposition === 'new-window') { new BrowserWin({ incognito: bw.incognito, tabs: [{ url }] }); return { action: 'deny' }; }
    bw.newTab({ url, active: disposition !== 'background-tab', opener: t && t.id });
    return { action: 'deny' };
  });
  wc.on('did-create-window', (win) => {
    win.setMenu(null);
    loginUA(win.webContents);
    win.webContents.setWindowOpenHandler(({ url }) => { const bw = lastWin(); if (bw) bw.newTab({ url }); return { action: 'deny' }; });
  });
  wc.on('context-menu', (_, p) => { const { bw, tab: t } = fromWebContents(wc); if (bw) contextMenu(wc, t, bw, p); });
  wc.on('will-prevent-unload', e => {
    const r = dialog.showMessageBoxSync(BrowserWindow.fromWebContents(wc) || undefined, { type: 'question', buttons: ['Elhagyás', 'Maradok'], defaultId: 1, cancelId: 1, title: 'Elhagyod az oldalt?', message: 'Az oldalon lehetnek mentetlen módosítások.' });
    if (r === 0) e.preventDefault();
  });
  // HTTP hitelesítés (pl. routerek, NAS-ok admin felülete): az Electronban nincs beépített ablak, eddig
  // ezért ezek az oldalak egyszerűen nem nyíltak meg – most saját bejelentkező panelt kérünk
  wc.on('login', (e, details, info, cb) => {
    const { bw, tab: t } = fromWebContents(wc);
    if (!bw || !t) return;
    e.preventDefault();
    if (bw.authResolve) bw.authResolve(null);
    if (bw.active !== t) bw.select(t.id);
    bw.authResolve = (ans) => { bw.authResolve = null; if (ans && typeof ans.user === 'string') cb(ans.user, String(ans.pass || '')); else cb(); };
    bw.openPopup('auth', { host: info.host + (info.port && ![80, 443].includes(info.port) ? ':' + info.port : ''), realm: String(info.realm || '').slice(0, 200), proxy: !!info.isProxy, secure: /^https:/.test(details.url || '') });
  });
}

/* ---------- parancsok ---------- */
function cmd(bw, name, a) {
  if (!bw) bw = lastWin();
  if (!bw && !['new-window', 'new-incognito'].includes(name)) return;
  const t = bw && bw.active, wc = t && t.wc;
  switch (name) {
    case 'new-tab': return bw.newTab({ url: a && a.url, active: !(a && a.background) });
    case 'new-window': return new BrowserWin({ tabs: a && a.url ? [{ url: a.url }] : null });
    case 'new-incognito': return new BrowserWin({ incognito: true, tabs: a && a.url ? [{ url: a.url }] : null });
    case 'close-tab': return bw.close(a || (t && t.id));
    case 'select': return bw.select(a);
    case 'select-index': { const tb = a === 9 ? bw.tabs[bw.tabs.length - 1] : bw.tabs[a - 1]; if (tb) bw.select(tb.id); return; }
    case 'cycle': { if (!t) return; const i = bw.tabs.indexOf(t), n = bw.tabs.length; bw.select(bw.tabs[(i + a + n) % n].id); return; }
    case 'move': return bw.move(a.id, a.to);
    case 'tab-drag-start': return W.dragStart(bw, a);
    case 'tab-drag-end': W.dragEnd(bw, a).catch(e => console.error('tab-drag', e)); return;
    case 'tab-drag-cancel': W.dragCancel(); return;
    case 'tab-to-window': { const tb = bw.get(a); if (tb) W.toNewWindow(bw, tb); return; }
    case 'reopen': return bw.reopenClosed();
    case 'navigate': {
      const tb = (a.id && bw.get(a.id)) || t;
      const url = resolveInput(a.input); if (!url || !tb) return;
      if (a.newTab) return bw.newTab({ url, opener: tb.id });
      tb.load(url); if (tb.wc) tb.wc.focus(); return;
    }
    case 'back': if (wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); return;
    case 'forward': if (wc && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); return;
    case 'reload': if (wc) a ? wc.reloadIgnoringCache() : wc.reload(); return;
    case 'stop': if (wc) wc.stop(); return;
    case 'home': if (t) t.load(NEWTAB); return;
    case 'zoom': if (t) t.setZoom(a === 0 ? 1 : t.zoom + a * 0.1); return;
    case 'focus-address': bw.win.webContents.focus(); return bw.ui('focus-address', {});
    case 'find': bw.win.webContents.focus(); return bw.ui('find-open', {});
    case 'find-text': if (!wc) return; if (!a.text) { wc.stopFindInPage('clearSelection'); return bw.ui('find-result', { active: 0, total: 0 }); } wc.findInPage(a.text, { forward: a.forward !== false, findNext: !a.next, matchCase: !!a.matchCase }); return;
    case 'find-next': return bw.ui('find-next', { forward: a !== false });
    case 'find-stop': if (wc) wc.stopFindInPage(a === 'activate' ? 'activateSelection' : 'keepSelection'); return;
    case 'bookmark': if (t && !t.internal) { history.toggleBookmark(t.url, t.title); bw.sendTab(t); broadcastUI('bookmarks', history.bookmarks()); } return;
    case 'ext-pins': { const st = store.get().settings; st.data.extPinned = Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(0, 200) : null; st.save(); broadcastUI('settings', publicSettings()); return; }
    case 'ext-activate': return bw.ui('ext-activate', a);
    case 'toggle-bookmarks-bar': { const st = store.get().settings; st.data.bookmarksBar = !st.data.bookmarksBar; st.save(); broadcastUI('settings', publicSettings()); return; }
    case 'open-page': { const url = 'glass://' + a.replace(/#/, '/#'); const ex = bw.tabs.find(x => x.url.startsWith('glass://' + a.split('#')[0])); if (ex) { bw.select(ex.id); if (a.includes('#')) ex.load(url); return; } return bw.newTab({ url }); }
    case 'print': if (wc) wc.print(); return;
    case 'view-source': if (t && /^https?:/.test(t.url)) bw.newTab({ url: 'view-source:' + t.url, opener: t.id }); return;
    case 'devtools': if (wc) wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'right' }); return;
    case 'fullscreen': return bw.toggleFullscreen();
    case 'mute': { const tb = bw.get(a) || t; if (tb && tb.wc) { tb.muted = !tb.muted; tb.wc.setAudioMuted(tb.muted); bw.sendTab(tb); } return; }
    case 'pin': { const tb = bw.get(a); if (tb) { tb.pinned = !tb.pinned; const pins = bw.tabs.filter(x => x.pinned && x !== tb).length; bw.move(tb.id, tb.pinned ? pins : pins); bw.sendState(); } return; }
    case 'duplicate': { const tb = bw.get(a); if (tb) bw.newTab({ url: tb.url, index: bw.tabs.indexOf(tb) + 1 }); return; }
    case 'close-others': for (const x of bw.tabs.filter(x => x.id !== a && !x.pinned)) bw.close(x.id); return;
    case 'close-right': { const i = bw.tabs.findIndex(x => x.id === a); for (const x of bw.tabs.slice(i + 1)) bw.close(x.id); return; }
    case 'sleep-tab': { const tb = bw.get(a); if (tb && tb !== bw.active) tb.sleepNow(); return; }
    case 'chrome-height': return bw.setChromeHeight(a);
    case 'win': ({ min: () => bw.win.minimize(), max: () => bw.win.isMaximized() ? bw.win.unmaximize() : bw.win.maximize(), close: () => bw.win.close() })[a]?.(); return;
    case 'popup': return bw.openPopup(a.kind, a.data);
    case 'popup-update': return bw.updatePopup(a.kind, a.data);
    case 'popup-close': return bw.closePopup(a || 'ui');
    case 'perm-answer': if (bw.permResolve) bw.permResolve(a); bw.closePopup('done'); return;
    case 'pw-answer': if (bw.pwResolve) bw.pwResolve(a); bw.closePopup('done'); return;
    case 'auth-answer': if (bw.authResolve) bw.authResolve(a); bw.closePopup('done'); return;
    case 'shield-toggle': { if (!t) return; const h = adblock.host(t.url); if (!h) return; adblock.toggleSite(h); bw.sendTab(t); if (wc) wc.reload(); return; }
    case 'download': return dlAction(a.id, a.act);
    case 'update-install': return updater.install();
    case 'update-check': return updater.check(true);
    case 'relaunch': app.relaunch(); app.quit(); return;
    case 'hub-get': return shell.openExternal('https://github.com/BSBlackone/GlassHub/releases/latest');
    case 'hub-open': if (hub.hubInstalled()) shell.openExternal('glasshub://open'); else bw.openPopup('notice', { kind: 'nohub', text: 'A GlassHub nincs telepítve ezen a gépen.' }); return;
    case 'yt-menu': if (wc) wc.send('yt:menu', {}); return;
    case 'tab-menu': return tabMenu(bw, a);
    case 'open-url': return bw.newTab({ url: a.url, active: !a.background });
  }
}
function tabMenu(bw, id) {
  const t = bw.get(id); if (!t) return;
  Menu.buildFromTemplate([
    { label: 'Új lap jobbra', click: () => bw.newTab({ index: bw.tabs.indexOf(t) + 1 }) },
    { type: 'separator' },
    { label: 'Újratöltés', click: () => t.wc ? t.wc.reload() : bw.select(t.id) },
    { label: 'Megkettőzés', click: () => cmd(bw, 'duplicate', id) },
    { label: t.pinned ? 'Rögzítés feloldása' : 'Rögzítés', click: () => cmd(bw, 'pin', id) },
    { label: t.muted ? 'Hang visszakapcsolása' : 'Webhely némítása', click: () => cmd(bw, 'mute', id), enabled: !!t.wc },
    { label: 'Áthelyezés új ablakba', click: () => cmd(bw, 'tab-to-window', id), enabled: bw.tabs.length > 1 },
    { label: 'Alvó állapotba (memória felszabadítása)', click: () => cmd(bw, 'sleep-tab', id), enabled: t !== bw.active && !t.sleeping },
    { type: 'separator' },
    { label: 'Bezárás', click: () => bw.close(id) },
    { label: 'Többi lap bezárása', click: () => cmd(bw, 'close-others', id), enabled: bw.tabs.length > 1 },
    { label: 'Jobbra lévők bezárása', click: () => cmd(bw, 'close-right', id), enabled: bw.tabs.indexOf(t) < bw.tabs.length - 1 },
    { type: 'separator' },
    { label: 'Bezárt lap visszanyitása', click: () => bw.reopenClosed(), enabled: bw.closed.length > 0 },
  ]).popup({ window: bw.win });
}

function publicSettings() {
  const s = S();
  return { ...s, gpuActive: GPU_MODE, engines: Object.fromEntries(Object.entries(store.SEARCH).map(([k, v]) => [k, v.name])), version: app.getVersion() };
}

/* ---------- javaslatok a címsorhoz ---------- */
let suggestCtl = null;
function suggestLocal(q) {
  const local = history.suggest(String(q || ''), 5);
  // a legjobb találatot előre felkészítjük (DNS + TLS), így a megnyitás azonnali
  if (S().preconnect && local[0] && /^https?:/.test(local[0].url)) try { sessionFor(false).preconnect({ url: local[0].url, numSockets: 1 }); } catch {}
  const e = store.SEARCH[S().search] || store.SEARCH.google;
  return { q, local, remote: [], engine: e.name };
}
async function suggestRemote(q) {
  q = String(q || '');
  const e = store.SEARCH[S().search] || store.SEARCH.google;
  if (!e.suggest || !q.trim() || /^[a-z]+:\/\//i.test(q)) return [];
  try {
    if (suggestCtl) suggestCtl.abort();
    const ctl = suggestCtl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 1500);
    const r = await net.fetch(e.suggest.replace('%s', encodeURIComponent(q)), { signal: ctl.signal });
    const j = await r.json();
    clearTimeout(to);
    const list = (Array.isArray(j) ? j[1] : []) || [];
    return list.map(x => typeof x === 'string' ? x : x && (x.phrase || x.q)).filter(Boolean).slice(0, 6);
  } catch { return []; }
}

// első indításkor (még nincs saját könyvjelző és jelszó) felajánljuk a régi böngésző adatainak átvételét
let detected = null;
function offerImport() {
  if (S().importOffered || passwords.count() > 0 || store.get().bookmarks.data.length > 0) return null;
  if (!detected) { try { detected = importer.detect().map(b => b.name); } catch { detected = []; } }
  return detected.length ? detected : null;
}

/* ---------- belső oldalak API-ja (glass://…) ---------- */
const pageApi = {
  settings: () => publicSettings(),
  setSettings: (patch, e) => {
    const st = store.get().settings;
    const prevAnn = st.data.annoyances;
    for (const k of Object.keys(patch || {})) if (k in st.data && !['blockedTotal', 'perms'].includes(k)) st.data[k] = patch[k];
    if (patch && 'theme' in patch) {
      const t = theme.normalize(patch.theme);
      st.data.theme = { preset: t.preset, a1: t.a1, a2: t.a2, a3: t.a3, bg: t.bg, tint: t.tint, glass: t.glass, blur: t.blur };
      broadcastPages('theme', st.data.theme, e && e.sender); // a küldő lap már alkalmazta (ne ugráljon vissza húzás közben)
      for (const w of windows) if (!w.incognito) try { w.win.setBackgroundColor(t.bg); } catch {}
    }
    st.save();
    if (prevAnn !== st.data.annoyances || 'adblock' in patch) adblock.settingsChanged();
    broadcastUI('settings', publicSettings());
    return publicSettings();
  },
  newtab: () => ({ offerImport: offerImport(), top: history.top(8), shortcuts: S().shortcuts, hidden: S().hiddenTop || [], blocked: S().blockedTotal, engine: (store.SEARCH[S().search] || store.SEARCH.google).name, effects: S().effects, theme: S().theme }),
  search: (q) => searchUrl(q),
  relaunch: () => { app.relaunch(); app.quit(); },
  history: (o) => history.list(o),
  historyRemove: (urls) => history.remove(urls),
  historyClear: (ms) => history.clear(ms),
  bookmarks: () => history.bookmarks(),
  setBookmarks: (arr) => { history.setBookmarks(arr); broadcastUI('bookmarks', history.bookmarks()); return history.bookmarks(); },
  downloads: () => dlList(),
  download: ({ id, act }) => dlAction(id, act),
  downloadsClear: () => { const s = store.get().downloads; s.data = s.data.filter(d => d.state === 'progressing'); s.save(); for (const [k, v] of [...incogDls]) if (v.state !== 'progressing') incogDls.delete(k); dlBroadcast(); },
  pickDir: async () => { const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; },
  extensions: () => extList(),
  extRemove: async (id) => {
    const ses = sessionFor(false), se = ses.extensions || ses, off = extDisabled();
    const x = se.getExtension(id) || off[id], p = x && x.path;
    const { uninstallExtension } = require('electron-chrome-web-store');
    try { await uninstallExtension(id, { session: ses }); } catch { try { se.removeExtension(id); } catch {} }
    // kicsomagolt bővítmény (Extensions/unpacked-…): a saját mappája
    if (p) { const rel = path.relative(EXT_DIR(), p); if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) { const topDir = path.join(EXT_DIR(), rel.split(path.sep)[0]); if (fs.existsSync(topDir)) fs.rmSync(topDir, { recursive: true, force: true }); } }
    if (off[id]) { delete off[id]; store.get().settings.save(); }
    broadcastUI('extensions-changed', {}); return extList();
  },
  extToggle: ({ id, on }) => extToggle(id, !!on),
  extLoadUnpacked: async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'], title: 'Kicsomagolt bővítmény mappája' });
    if (r.canceled) return extList();
    const ses = sessionFor(false), se = ses.extensions || ses;
    const target = path.join(app.getPath('userData'), 'Extensions', 'unpacked-' + path.basename(r.filePaths[0]));
    fs.cpSync(r.filePaths[0], target, { recursive: true });
    await se.loadExtension(target, { allowFileAccess: true });
    broadcastUI('extensions-changed', {}); return extList();
  },
  extUpdate: async () => { const { updateExtensions } = require('electron-chrome-web-store'); await updateExtensions({ session: sessionFor(false) }).catch(() => {}); return extList(); },
  clearData: async ({ what = [], since = 0 }) => {
    const ses = sessionFor(false);
    if (what.includes('history')) history.clear(since);
    if (what.includes('cookies')) await ses.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage', 'shadercache', 'filesystem'] });
    if (what.includes('cache')) await ses.clearCache();
    if (what.includes('downloads')) pageApi.downloadsClear();
    if (what.includes('perms')) { const st = store.get().settings; st.data.perms = {}; st.save(); }
    return true;
  },
  perms: () => S().perms,
  permRemove: (origin) => { const st = store.get().settings; delete st.data.perms[origin]; st.save(); return st.data.perms; },
  adblockStats: () => ({ total: S().blockedTotal, allow: S().allow, ready: adblock.ready() }),
  adblockUpdate: async () => { await adblock.refresh(true); return true; },
  allowRemove: (h) => { const st = store.get().settings; st.data.allow = st.data.allow.filter(x => x !== h); st.save(); return st.data.allow; },
  update: () => updater.get(),
  updateCheck: () => updater.check(true),
  updateInstall: () => updater.install(),
  about: () => ({ version: app.getVersion(), chrome: process.versions.chrome, electron: process.versions.electron, v8: process.versions.v8, platform: process.platform, arch: process.arch, hub: hub.hubInstalled() }),
  setDefault: () => {
    app.setAsDefaultProtocolClient('http'); app.setAsDefaultProtocolClient('https');
    if (process.platform === 'win32') shell.openExternal('ms-settings:defaultapps?registeredAppUser=GlassBrowser');
    return app.isDefaultProtocolClient('https');
  },
  isDefault: () => app.isDefaultProtocolClient('https'),
  // a kérő lap saját ablakában/fülén (korábban mindig az utoljára fókuszált ablak aktív fülén nyílt meg)
  open: ({ url, newTab }, e) => {
    const own = e && e.sender ? fromWebContents(e.sender) : {};
    const bw = own.bw || lastWin(); if (!bw) return;
    const u = resolveInput(url); if (!u) return;
    const tab = own.tab || bw.active;
    if (newTab || !tab) bw.newTab({ url: u, opener: tab && tab.id }); else { tab.load(u); if (tab.wc) tab.wc.focus(); }
  },
  hubGet: () => shell.openExternal('https://github.com/BSBlackone/GlassHub/releases/latest'),
  /* ---------- jelszavak ---------- */
  passwords: () => ({ list: passwords.all(), encrypted: passwords.encrypted() }),
  pwReveal: (id) => passwords.reveal(id),
  pwRemove: (id) => { passwords.remove(id); return passwords.all(); },
  pwUpdate: ({ id, user, pass }) => { passwords.update(id, { user, pass }); return passwords.all(); },
  pwAdd: ({ origin, user, pass }) => { let o = String(origin || '').trim(); if (o && !/^https?:\/\//i.test(o)) o = 'https://' + o; if (!passwords.add({ origin: o, user, pass })) throw new Error('Érvénytelen cím vagy üres jelszó'); return passwords.all(); },
  pwClearNever: () => passwords.clearNever(),
  pwExport: async () => {
    const r = await dialog.showSaveDialog({ defaultPath: path.join(app.getPath('documents'), 'GlassBrowser-jelszavak.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (r.canceled) return false;
    fs.writeFileSync(r.filePath, passwords.exportCsv()); return true;
  },
  /* ---------- adatok átvétele más böngészőkből ---------- */
  importDetect: () => importer.detect(),
  importRun: async (opts) => {
    const res = await importer.run(opts, importHooks(m => broadcastPages('import-progress', m)));
    broadcastUI('bookmarks', history.bookmarks());
    return res;
  },
  // a védett (Chrome 127+) jelszavakhoz: a forrásböngésző saját CSV exportja, amit magunktól átveszünk
  importPwExport: ({ browser, profile }) => {
    const r = importer.openPasswordExport(browser, profile);
    clipboard.writeText(r.url);
    watchPwCsv();
    return r;
  },
  importPwExportStop: () => stopPwCsv(),
  // a bejelentkezések (sütik) áthozása a forrásböngésző engedélyezett hibakereső felületén át
  importCookiesCdp: async ({ browser, profile }) => {
    const target = importer.cdpTarget(browser, profile);
    if (!target) return { ok: false, error: 'Ez a böngésző nem támogatott vagy nem található a gépen' };
    try {
      const { cookies: list, diag } = await cdpcookies.readCookies(target, m => broadcastPages('cookie-cdp', { state: 'progress', text: m }));
      const r = await importHooks().cookies(list);
      // diagnosztika fájlba, hogy a 0-s eseteket be lehessen határolni (a felhasználó el tudja küldeni)
      try {
        const line = `[${new Date().toISOString()}] ${target.name} profil=${target.profile} root=${target.root}\n` +
          `  valódi profil=${diag.usedRealProfile} cookieDbBytes=${diag.cookieDbBytes}\n` +
          `  CDP raw=${diag.raw} emptyValue=${diag.emptyValue} | beállítva=${r.count} olvasva=${r.found} hibás=${r.failed}\n`;
        fs.appendFileSync(path.join(app.getPath('userData'), 'cookie-import.log'), line);
      } catch {}
      broadcastPages('cookie-cdp', { state: 'done', count: r.count, found: r.found, failed: r.failed, raw: diag.raw, db: diag.cookieDbBytes });
      return { ok: true, count: r.count, found: r.found, failed: r.failed, raw: diag.raw, db: diag.cookieDbBytes };
    } catch (e) {
      broadcastPages('cookie-cdp', { state: 'error', text: e.message });
      return { ok: false, error: e.message };
    }
  },

  importFile: async () => {
    const r = await dialog.showOpenDialog({ properties: ['openFile'], title: 'Exportált jelszavak (CSV) vagy könyvjelzők (HTML)', filters: [{ name: 'CSV vagy HTML', extensions: ['csv', 'html', 'htm'] }] });
    if (r.canceled) return null;
    const f = r.filePaths[0], txt = fs.readFileSync(f, 'utf8');
    if (/\.html?$/i.test(f) || /<!DOCTYPE NETSCAPE-Bookmark/i.test(txt)) {
      const res = { bookmarks: Object.assign({ ok: true }, importHooks().bookmarks(importer.parseBookmarkHtml(txt))) };
      broadcastUI('bookmarks', history.bookmarks()); return res;
    }
    const pr = passwords.importCsv(txt);
    return { passwords: { ok: true, count: pr.added, skipped: pr.skipped } };
  },
};


/* ---------- az exportált jelszó CSV figyelése (Letöltések, Dokumentumok, Asztal) ---------- */
let pwWatch = null;
function stopPwCsv() { if (pwWatch) { clearInterval(pwWatch.timer); pwWatch = null; } }
function watchPwCsv() {
  stopPwCsv();
  const dirs = [...new Set([...['downloads', 'documents', 'desktop'].map(k => { try { return app.getPath(k); } catch { return null; } }), path.join(app.getPath('home'), 'Downloads')].filter(Boolean))];
  const start = Date.now() - 5000, sizes = new Map(), bad = new Set();
  pwWatch = { timer: setInterval(tick, 1500), until: Date.now() + 20 * 60 * 1000 };
  function tick() {
    if (!pwWatch) return;
    if (Date.now() > pwWatch.until) { stopPwCsv(); broadcastPages('pw-export', { state: 'timeout' }); return; }
    for (const d of dirs) {
      let names = []; try { names = fs.readdirSync(d).filter(n => /\.csv$/i.test(n)); } catch { continue; }
      for (const n of names) {
        const f = path.join(d, n); let st; try { st = fs.statSync(f); } catch { continue; }
        if (st.mtimeMs < start || !st.size || bad.has(f + st.mtimeMs)) continue;
        // csak ha a mérete már nem változik (a mentés befejeződött)
        if (sizes.get(f) !== st.size) { sizes.set(f, st.size); continue; }
        let r; try { r = passwords.importCsv(fs.readFileSync(f, 'utf8')); } catch { bad.add(f + st.mtimeMs); continue; }
        stopPwCsv();
        // a CSV titkosítatlanul tartalmazza a jelszavakat: a Lomtárba tesszük
        shell.trashItem(f).catch(() => { try { fs.unlinkSync(f); } catch {} });
        broadcastPages('pw-export', { state: 'done', count: r.added, skipped: r.skipped, file: n });
        const bw = lastWin(); if (bw) { if (bw.win.isMinimized()) bw.win.restore(); bw.win.focus(); }
        return;
      }
    }
  }
}

/* ---------- importálás: az átvett adatok beírása a GlassBrowserbe ---------- */
function importHooks(progress = () => {}) {
  return {
    progress,
    bookmarks: (list) => {
      const s = store.get().bookmarks, have = new Set(s.data.map(b => b.url));
      let added = 0;
      for (const b of list) {
        if (have.has(b.url)) continue; have.add(b.url);
        s.data.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), url: b.url, title: b.title || b.url, folder: b.folder || '', bar: !!b.bar });
        added++;
      }
      s.save(); return { count: added, found: list.length };
    },
    history: (list) => ({ count: history.importMany(list), found: list.length }),
    passwords: (list) => {
      let added = 0;
      for (const l of list) { const before = passwords.count(); passwords.add(l, false); if (passwords.count() > before) added++; }
      passwords.flush();
      return { count: added, found: list.length };
    },
    cookies: async (list) => {
      const ses = sessionFor(false); let ok = 0, bad = 0;
      const now = Date.now() / 1000;
      const one = async c => {
        const host = c.host.replace(/^\./, '');
        if (!host || !c.name) { bad++; return; }
        const d = { url: (c.secure ? 'https://' : 'http://') + host + (c.path || '/'), name: c.name, value: c.value || '', path: c.path || '/', secure: c.secure, httpOnly: c.httpOnly,
          // a munkamenet-sütiket 14 napig megtartjuk, hogy a bejelentkezések megmaradjanak
          expirationDate: c.exp || now + 14 * 86400 };
        if (c.host.startsWith('.') && !c.name.startsWith('__Host-')) d.domain = c.host;
        if (c.sameSite && c.sameSite !== 'unspecified') d.sameSite = c.sameSite === 'no_restriction' && !c.secure ? 'lax' : c.sameSite;
        try { await ses.cookies.set(d); ok++; } catch { bad++; }
      };
      for (let i = 0; i < list.length; i += 50) await Promise.all(list.slice(i, i + 50).map(one));
      await ses.cookies.flushStore().catch(() => {});
      return { count: ok, found: list.length, failed: bad };
    },
    extensions: async (list) => {
      const { installExtension } = require('electron-chrome-web-store');
      const ses = sessionFor(false), se = ses.extensions || ses;
      const have = new Set(se.getAllExtensions().map(x => x.id));
      let ok = 0; const failed = [];
      for (const x of list) {
        if (have.has(x.id)) { ok++; continue; }
        progress('extensions:' + x.name);
        try { await installExtension(x.id, { session: ses }); ok++; } catch (e) { failed.push(x.name); }
      }
      broadcastUI('extensions-changed', {});
      return { count: ok, found: list.length, failed: failed.length, names: failed.slice(0, 8) };
    },
    settings: (o) => {
      const patch = {}; for (const k of ['search', 'startup', 'bookmarksBar']) if (o[k] !== undefined) patch[k] = o[k];
      pageApi.setSettings(patch);
      return { count: Object.keys(patch).length, applied: patch };
    },
  };
}
function broadcastPages(ch, data, except) { for (const wc of webContents.getAllWebContents()) { try { if (!(except && wc.id === except.id) && !wc.isDestroyed() && wc.getURL().startsWith('glass://')) wc.send('page:' + ch, data); } catch {} } }
// a mentett téma szinkronban, hogy a felület már az első kirajzoláskor a saját színeivel jelenjen meg
ipcMain.on('gb-theme', (e) => { e.returnValue = theme.normalize(S().theme); });

/* ---------- jelszavak: kitöltés és mentés felajánlása ---------- */
const pwPending = new Map(); // webContentsId -> { url, user, pass, timer }
function pwTabOf(e) {
  const f = e.senderFrame, wc = e.sender;
  if (!f || !wc || f !== wc.mainFrame) return null;
  const { bw, tab } = fromWebContents(wc);
  if (!bw || !tab) return null;
  return { bw, tab, url: f.url };
}
ipcMain.handle('pw:get', (e) => { const t = pwTabOf(e); if (!t || !/^https?:/.test(t.url)) return []; return passwords.match(t.url).map(l => ({ id: l.id, user: l.user, pass: l.pass, exact: l.exact })); });
ipcMain.on('pw:used', (e, id) => { if (pwTabOf(e)) passwords.touch(String(id)); });
ipcMain.on('pw:offer', (e, d) => {
  const t = pwTabOf(e); if (!t || t.tab.incognito || !d || typeof d.pass !== 'string' || !d.pass || d.pass.length > 512) return;
  const user = String(d.user || '').slice(0, 256), state = passwords.offerState(t.url, user, d.pass);
  if (state === 'skip') return;
  const id = e.sender.id, old = pwPending.get(id); if (old) clearTimeout(old.timer);
  const p = { url: t.url, user, pass: d.pass, state, bw: t.bw };
  // csak a sikeres bejelentkezés után (másik oldalra navigál) kérdezünk; 30 mp után elfelejtjük
  p.timer = setTimeout(() => pwPending.delete(id), 30000);
  pwPending.set(id, p);
});
const noHash = u => String(u || '').split('#')[0];
function pwNavigated(wc) {
  const p = pwPending.get(wc.id); if (!p) return;
  // ugyanarra az oldalra visszadobott űrlap = valószínűleg hibás jelszó
  if (noHash(wc.getURL()) === noHash(p.url)) return;
  clearTimeout(p.timer); p.timer = setTimeout(() => pwAsk(wc.id), 400);
}
function pwAsk(id) {
  const p = pwPending.get(id); pwPending.delete(id);
  if (!p || p.bw.win.isDestroyed()) return;
  const bw = p.bw;
  if (bw.pwResolve) bw.pwResolve(null);
  bw.pwResolve = (ans) => {
    bw.pwResolve = null;
    if (!ans) return;
    if (ans.act === 'save') passwords.add({ origin: p.url, user: p.user, pass: p.pass });
    if (ans.act === 'never') passwords.neverFor(p.url);
  };
  bw.openPopup('pwsave', { host: adblock.host(p.url), user: p.user, update: p.state === 'update' });
}

/* ---------- munkamenet mentése / visszaállítása ---------- */
let saveTimer = null;
function saveSession(immediate, closing) {
  const normal = [...windows].filter(w => !w.incognito);
  let list;
  if (closing) {
    if (closing.incognito) return;
    list = (quitting || normal.length === 1) ? normal : normal.filter(w => w !== closing);
  } else {
    if (!normal.length) return;
    list = normal;
  }
  const doSave = (sync) => {
    const s = store.get().session;
    s.data = { windows: list.filter(w => !w.win.isDestroyed() && w.tabs.length).map(w => w.serialize()), t: Date.now() };
    // menet közben aszinkron (nem akasztja a felületet), bezáráskor/kilépéskor szinkron
    if (sync) s.flush(); else s.flushAsync();
  };
  clearTimeout(saveTimer);
  if (immediate) doSave(true); else saveTimer = setTimeout(() => doSave(false), 1500);
}

/* ---------- IPC ---------- */
function bwOf(sender) { return fromWebContents(sender).bw; }
// altatás előtti lekérdezés válasza – csak a fül saját fő keretétől fogadjuk el
ipcMain.on('tab:probe-r', (e, nonce, r) => { if (e.senderFrame && e.senderFrame.parent) return; if (fromWebContents(e.sender).tab) W.probeResult(String(nonce), r); });
// beágyazott keretben (iframe) beírt, el nem küldött szöveg → a fül ne aludjon el
ipcMain.on('tab:sub-edited', (e) => { const { tab } = fromWebContents(e.sender); if (tab) tab.subEdited = true; });
ipcMain.on('ui:cmd', (e, name, a) => { try { cmd(bwOf(e.sender), name, a); } catch (err) { console.error('cmd', name, err); } });
ipcMain.handle('ui:invoke', async (e, name, a) => {
  const bw = bwOf(e.sender);
  switch (name) {
    case 'suggest': return suggestLocal(a);
    case 'suggest-remote': return suggestRemote(a);
    case 'settings': return publicSettings();
    case 'bookmarks': return history.bookmarks();
    case 'downloads': return dlList();
    case 'shield': { const t = bw && bw.active; return t ? { host: adblock.host(t.url), on: S().adblock && !adblock.allowed(adblock.host(t.url)), count: t.blocked, list: adblock.details(t.wc ? t.wc.id : -1), total: S().blockedTotal, internal: t.internal } : null; }
    case 'update': return updater.get();
    case 'state': return bw ? { tabs: bw.tabs.map(t => t.state()), active: bw.active && bw.active.id, incognito: bw.incognito, win: bw.winState() } : null;
    case 'hub': return { installed: hub.hubInstalled() };
    case 'yt-info': { const t = bw && bw.active; const u = (t && (t.rawUrl || t.url)) || ''; const yt = /^https:\/\/(www\.|m\.)?youtube\.com\/(watch|shorts\/)/i.test(u); return { yt, url: u, title: t && t.title, q: S().ytQuality || '1080', hub: hub.hubInstalled() }; }
    case 'yt-dl': { const t = bw && bw.active; const u = (t && (t.rawUrl || t.url)) || ''; if (a && a.q) { const st = store.get().settings; st.data.ytQuality = a.q; st.save(); } return ytDownload(bw, { url: u, q: a && a.q, title: t && t.title }, true); }
  }
});
ipcMain.handle('page:invoke', async (e, name, a) => {
  const url = (e.senderFrame && e.senderFrame.url) || e.sender.getURL();
  // csak a belső oldal saját fő kerete hívhatja (beágyazott keretből soha)
  if (!url.startsWith('glass:') || (e.senderFrame && e.senderFrame.parent)) throw new Error('tiltott');
  const f = pageApi[name]; if (!f) throw new Error('ismeretlen: ' + name);
  return f(a, e);
});
// YouTube letöltés gomb (a tab preload küldi; csak YouTube oldalról fogadjuk el)
ipcMain.handle('yt:download', async (e, a) => {
  const url = e.sender.getURL();
  if (!/^https:\/\/([a-z]+\.)?youtube\.com\//i.test(url)) return { ok: false, error: 'tiltott' };
  const { bw } = fromWebContents(e.sender);
  if (a && a.q) { const st = store.get().settings; st.data.ytQuality = a.q; st.save(); }
  return ytDownload(bw, { url: a.url || url, q: a.q, title: a.title });
});
ipcMain.handle('yt:prefs', () => ({ q: S().ytQuality, hub: hub.hubInstalled() }));

/* ---------- alkalmazás ---------- */
app.on('second-instance', (_, argv) => {
  const urls = openUrlsFromArgv(argv);
  let bw = normalWin();
  if (argv.includes('--check-update')) updater.check(true);
  if (!bw) { new BrowserWin({ tabs: urls.length ? urls.map(url => ({ url })) : null }); return; }
  for (const url of urls) bw.newTab({ url });
  if (!urls.length && !argv.includes('--check-update')) bw = new BrowserWin({});
  if (bw.win.isMinimized()) bw.win.restore();
  bw.win.show(); bw.win.focus();
});
const pendingOpen = [];
app.on('open-url', (e, url) => { e.preventDefault(); const bw = app.isReady() && normalWin(); if (bw) { bw.newTab({ url }); bw.win.focus(); } else pendingOpen.push(url); });
app.on('open-file', (e, file) => { e.preventDefault(); const url = pathToFileURL(file).href; const bw = app.isReady() && normalWin(); if (bw) bw.newTab({ url }); else pendingOpen.push(url); });

app.on('before-quit', () => { quitting = true; saveSession(true); store.flushAll(); for (const ses of sessions.keys()) { try { ses.cookies.flushStore(); } catch {} } });
app.on('window-all-closed', () => { if (!IS_MAC) app.quit(); });
app.on('activate', () => { if (!windows.size) new BrowserWin({}); });

// Windows: legyen Start menü parancsikon (a Windows keresés ebből találja meg), a helyes AppUserModelID-val
function ensureStartMenuShortcut() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  try {
    const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'GlassBrowser.lnk');
    const want = { target: process.execPath, cwd: path.dirname(process.execPath), icon: process.execPath, iconIndex: 0, appUserModelId: 'app.glassbrowser', description: 'GlassBrowser' };
    let ok = false;
    try { const cur = shell.readShortcutLink(lnk); ok = cur.target.toLowerCase() === want.target.toLowerCase() && cur.appUserModelId === want.appUserModelId; } catch {}
    if (!ok) shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', want);
  } catch (e) { console.error('Start menü parancsikon', e.message); }
}

app.whenReady().then(() => {
  ensureStartMenuShortcut();
  electronUA = app.userAgentFallback;
  app.userAgentFallback = cleanUA(app.userAgentFallback);
  nativeTheme.themeSource = 'dark';
  store.init();
  W.setHooks({ setupWebContents, sessionFor, saveSession, incognitoClosed, get extensions() { return extensions; } });
  if (IS_MAC) Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  else Menu.setApplicationMenu(null);
  setupExtensions();
  adblock.setOnCount((wcId, n) => {
    const wc = webContents.fromId(wcId); if (!wc) return;
    const { bw, tab } = fromWebContents(wc); if (!tab) return;
    tab.blocked = n;
    if (!tab._bt) tab._bt = setTimeout(() => { tab._bt = null; bw.sendTab(tab); }, 300);
  });

  // indulás: az előző munkamenet (csak az aktív fül töltődik be, a többi alszik → gyors indulás)
  const urls = [...openUrlsFromArgv(process.argv), ...pendingOpen];
  const saved = store.get().session.data.windows || [];
  if (S().startup === 'restore' && saved.length && saved.some(w => w.tabs && w.tabs.length)) {
    saved.forEach((w, i) => {
      if (!w.tabs || !w.tabs.length) return;
      const bw = new BrowserWin({ tabs: w.tabs, activeIndex: w.activeIndex, bounds: w.bounds, maximized: w.maximized });
      if (i === saved.length - 1) for (const url of urls) bw.newTab({ url });
    });
  } else if (urls.length) new BrowserWin({ tabs: urls.map(url => ({ url })) });
  else new BrowserWin({});

  hub.writeInfo();
  updater.onChange(s => broadcastUI('update', s));
  setTimeout(() => { adblock.refresh(false); updater.check(process.argv.includes('--check-update')); }, 8000);
  setInterval(() => updater.check(false), 6 * 3600e3);
  setInterval(() => adblock.refresh(false), 3 * 3600e3);

  // alvó fülek: a régóta nem használt fülek felszabadítják a memóriát.
  // 1) idő alapján (sleepMinutes), 2) ha a memóriahasználat így is magas, a legrégebben
  //    használt háttérfüleket soron kívül is elaltatjuk (LRU), amíg a határ alá nem kerül.
  const MEM_LIMIT_KB = 900_000; // ~0,9 GB összes folyamat – efölött agresszív takarítás
  // altatható-e elvileg (a végső döntést a Tab.trySleep hozza: rögzített, hang/videó, félbehagyott űrlap)
  const sleepable = t => t !== t.bw.active && !t.sleeping && t.wc && !t.pinned && !t.audible && !t.playing && !t.wc.isDevToolsOpened();
  const totalMemKB = () => { try { return app.getAppMetrics().reduce((s, m) => s + ((m.memory && m.memory.workingSetSize) || 0), 0); } catch { return 0; } };
  let sweeping = false;
  const sweep = async () => {
    if (!S().sleepTabs || sweeping) return;
    sweeping = true;
    try {
      const lim = Date.now() - (+S().sleepMinutes || 5) * 60e3;
      const due = [];
      for (const w of windows) for (const t of w.tabs) if (sleepable(t) && t.lastActive < lim) due.push(t);
      for (const t of due) await t.trySleep().catch(() => false);
      // memóriahatár: ha így is magas a fogyasztás, a LEGFRISSEBB háttérfülön kívül minden
      // altatható háttérfület elaltatunk (a lemérés az altatás után csak késéssel frissül)
      if (totalMemKB() > MEM_LIMIT_KB) {
        const cands = [];
        for (const w of windows) for (const t of w.tabs) if (sleepable(t)) cands.push(t);
        cands.sort((a, b) => b.lastActive - a.lastActive); // legfrissebb elöl
        for (let i = 1; i < cands.length; i++) await cands[i].trySleep().catch(() => false);
      }
    } finally { sweeping = false; }
  };
  setInterval(sweep, 20e3);
  // amikor az ablak fókuszt veszt, kis idő után takarítunk (háttérben kevesebb RAM)
  app.on('browser-window-blur', () => setTimeout(sweep, 5e3));
});
