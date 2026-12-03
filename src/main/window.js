// Böngészőablak és fülek: a felület (fülsáv, címsor) a BrowserWindow-ban, az oldalak WebContentsView-kban
'use strict';
const path = require('path');
const { app, BrowserWindow, WebContentsView, session, nativeTheme } = require('electron');
const store = require('./store');
const history = require('./history');
const adblock = require('./adblock');
const theme = require('../ui/theme');

const UI_DIR = path.join(__dirname, '..', 'ui');
const PRELOAD = path.join(__dirname, '..', 'preload');
const IS_MAC = process.platform === 'darwin';
const NEWTAB = 'glass://newtab/';
const INSET = 6; // az oldal körüli üvegkeret
const RADIUS = 12;

let hooks = {}; // main.js tölti ki: setupWebContents, extensions, sessionFor
const windows = new Set();
let tabSeq = 0;
const probes = new Map(); // altatás előtti lekérdezések: nonce -> válasz-függvény

function isInternal(u) { return /^glass:/i.test(u || ''); }
function displayUrl(u) {
  if (!u || u === NEWTAB || u.startsWith('glass://newtab')) return '';
  if (u.startsWith('glass://error/')) { try { return new URL(u).searchParams.get('url') || u; } catch { return u; } }
  return u;
}

class Tab {
  constructor(bw, { url, incognito, sleeping, title, favicon, pinned, opener }) {
    this.bw = bw;
    this.id = ++tabSeq;
    this.url = url || NEWTAB;
    this.title = title || '';
    this.favicon = favicon || null;
    this.loading = false;
    this.progress = 0;
    this.audible = false;
    this.muted = false;
    this.pinned = !!pinned;
    this.incognito = !!incognito;
    this.lastActive = Date.now();
    this.blocked = 0;
    this.zoom = 1;
    this.secure = null;
    this.opener = opener || null;
    this.view = null;
    this.wc = null;
    this.nav = null; // alvó fül előzményei
    this.scroll = null; // altatáskor elmentett görgetési helyzet { x, y, url }
    this.playing = false; // szól/megy-e média (némítva is) – ilyenkor nem altatjuk
    this.subEdited = false; // egy beágyazott keretben (iframe) félbehagyott bevitel van
    this.probing = null;
    this.sleeping = !!sleeping;
    if (!this.sleeping) this.create(this.url);
  }
  create(url, navState) {
    const view = new WebContentsView({
      webPreferences: {
        session: this.bw.ses,
        preload: path.join(PRELOAD, 'tab.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // a preloadok (a Brave-féle elrejtő szabályok, scriptletek, fingerprint-védelem) az
        // iframe-ekben is fussanak – a Node továbbra sincs bekapcsolva (sandbox), csak a preload fut
        nodeIntegrationInSubFrames: true,
        plugins: true, // PDF megjelenítő
        scrollBounce: true,
        spellcheck: false,
        backgroundThrottling: true,
        safeDialogs: true,
        autoplayPolicy: 'document-user-activation-required',
      },
    });
    view.setBackgroundColor('#ffffff');
    if (view.setBorderRadius) view.setBorderRadius(RADIUS);
    this.view = view;
    this.wc = view.webContents;
    this.sleeping = false;
    this.playing = false; this.subEdited = false;
    this.bind();
    hooks.setupWebContents(this.wc, this);
    if (hooks.extensions && !this.incognito) hooks.extensions.addTab(this.wc, this.bw.win);
    if (navState && navState.entries && navState.entries.length && this.wc.navigationHistory.restore) {
      const wc = this.wc;
      wc.navigationHistory.restore(navState).catch(() => { if (!wc.isDestroyed()) wc.loadURL(url).catch(() => {}); });
    } else if (url) this.load(url);
  }
  load(url) {
    this.url = url;
    if (!this.wc) return this.wake();
    this.wc.loadURL(url).catch(() => {});
  }
  bind() {
    const wc = this.wc, upd = () => this.bw.sendTab(this);
    wc.on('page-title-updated', (_, t) => { this.title = t; history.setTitle(this.url, t, this.incognito); upd(); });
    wc.on('page-favicon-updated', (_, f) => { this.favicon = f && f[0] || null; history.setFavicon(this.url, this.favicon, this.incognito); upd(); });
    wc.on('did-start-loading', () => { this.loading = true; upd(); });
    wc.on('did-stop-loading', () => { this.loading = false; upd(); });
    wc.on('did-start-navigation', (e) => {
      if (e.isMainFrame && !e.isSameDocument) { this.blocked = 0; adblock.resetCount(wc.id); }
    });
    wc.on('did-navigate', (_, url, code) => {
      this.subEdited = false; this.playing = false;
      this.url = url; this.favicon = isInternal(url) ? null : this.favicon;
      this.secure = url.startsWith('https:') ? true : url.startsWith('http:') ? false : null;
      if (code < 400) history.visit(url, wc.getTitle(), this.incognito);
      upd(); this.bw.saveSoon();
    });
    wc.on('did-navigate-in-page', (_, url, isMain) => { if (!isMain) return; if (url !== this.url) wc.send('tab:reset'); this.url = url; history.visit(url, wc.getTitle(), this.incognito); upd(); this.bw.saveSoon(); });
    wc.on('audio-state-changed', e => { this.audible = e.audible; upd(); });
    wc.on('media-started-playing', () => { this.playing = true; });
    wc.on('media-paused', () => { this.playing = false; });
    // ébredés után: ha az oldal maga nem állította vissza, a mentett görgetési helyzetre ugrunk
    wc.on('did-finish-load', () => {
      const sc = this.scroll; if (!sc) return;
      this.scroll = null;
      if (sc.url === wc.getURL() && (sc.x || sc.y)) wc.send('tab:scroll', { x: sc.x, y: sc.y });
    });
    wc.on('zoom-changed', (_, dir) => { this.setZoom(this.zoom + (dir === 'in' ? .1 : -.1)); });
    wc.on('did-fail-load', (_, code, desc, url, isMain) => {
      if (!isMain || code === -3 || code === -27) return; // megszakítva / blokkolva
      wc.loadURL(`glass://error/?code=${code}&desc=${encodeURIComponent(desc)}&url=${encodeURIComponent(url)}`).catch(() => {});
    });
    wc.on('render-process-gone', (_, d) => {
      if (d.reason === 'clean-exit') return;
      const u = this.url;
      setTimeout(() => { if (this.wc && !this.wc.isDestroyed()) this.wc.loadURL(`glass://error/?code=crash&desc=${encodeURIComponent(d.reason)}&url=${encodeURIComponent(u)}`).catch(() => {}); }, 50);
    });
    wc.on('enter-html-full-screen', () => this.bw.setHtmlFullscreen(true));
    wc.on('leave-html-full-screen', () => this.bw.setHtmlFullscreen(false));
    wc.on('found-in-page', (_, r) => this.bw.ui('find-result', { id: this.id, active: r.activeMatchOrdinal, total: r.matches }));
    wc.on('focus', () => this.bw.closePopup('focus'));
    wc.on('destroyed', () => { if (this.wc === wc) { this.wc = null; this.view = null; } });
  }
  setZoom(z) {
    this.zoom = Math.max(.25, Math.min(5, Math.round(z * 100) / 100));
    if (this.wc) this.wc.setZoomFactor(this.zoom);
    this.bw.sendTab(this);
  }
  // Altatás előtt megkérdezzük az oldalt (preload): van-e félbehagyott, beírt szöveg, megy-e
  // videó/hang, és hol tart a görgetés. Ha az oldal nem válaszol (lefagyott / nincs preload),
  // 1,5 mp után úgy vesszük, hogy nincs akadály.
  probe() {
    const wc = this.wc;
    if (!wc || wc.isDestroyed()) return Promise.resolve(null);
    if (this.probing) return this.probing;
    const nonce = Math.random().toString(36).slice(2);
    this.probing = new Promise(res => {
      const done = r => { clearTimeout(tm); probes.delete(nonce); this.probing = null; res(r); };
      const tm = setTimeout(() => done({ timeout: true }), 1500);
      probes.set(nonce, done);
      try { wc.send('tab:probe', nonce); } catch { done({ timeout: true }); }
    });
    return this.probing;
  }
  // automatikus altatás: csak ha semmi nem szól ellene
  async trySleep() {
    if (!this.wc || this.sleeping || this === this.bw.active) return false;
    if (this.pinned || this.audible || this.playing || this.subEdited) return false;
    const wc = this.wc;
    if (wc.isDestroyed() || wc.isDevToolsOpened() || (wc.isCurrentlyAudible && wc.isCurrentlyAudible())) return false;
    const r = await this.probe();
    if (!r || this.wc !== wc || this === this.bw.active || this.sleeping) return false;
    if (r.dirty || r.media) return false;
    if (!r.timeout) this.scroll = { x: r.x || 0, y: r.y || 0, url: wc.getURL() };
    this.sleep();
    return true;
  }
  // kézi altatás (jobb klikk menü): az akadályokat figyelmen kívül hagyjuk, de a görgetést megjegyezzük
  async sleepNow() {
    if (!this.wc || this.sleeping || this === this.bw.active) return;
    const wc = this.wc;
    const r = await this.probe();
    if (this.wc !== wc || this === this.bw.active) return;
    if (r && !r.timeout) this.scroll = { x: r.x || 0, y: r.y || 0, url: wc.getURL() };
    this.sleep();
  }
  sleep() {
    if (!this.wc || this.sleeping) return;
    try { this.nav = { entries: this.wc.navigationHistory.getAllEntries(), index: this.wc.navigationHistory.getActiveIndex() }; } catch { this.nav = null; }
    const v = this.view;
    this.bw.detach(this);
    this.view = null; this.wc = null; this.sleeping = true; this.loading = false; this.audible = false; this.playing = false;
    try { v.webContents.close(); } catch {}
    this.bw.sendTab(this);
  }
  wake() {
    if (!this.sleeping && this.wc) return;
    this.create(this.url, this.nav);
    this.nav = null;
    if (this.zoom !== 1) this.wc.setZoomFactor(this.zoom);
    if (this.muted) this.wc.setAudioMuted(true);
  }
  destroy() {
    const v = this.view;
    this.bw.detach(this);
    this.view = null; this.wc = null;
    if (v) try { v.webContents.close(); } catch {}
  }
  state() {
    const nh = this.wc && this.wc.navigationHistory;
    return {
      id: this.id, url: displayUrl(this.url), rawUrl: this.url, title: this.title || (this.url === NEWTAB ? 'Új lap' : this.url),
      favicon: this.favicon, loading: this.loading, audible: this.audible, muted: this.muted, pinned: this.pinned,
      sleeping: this.sleeping, canBack: nh ? nh.canGoBack() : !!(this.nav && this.nav.index > 0),
      canForward: nh ? nh.canGoForward() : false, zoom: this.zoom, blocked: this.blocked, secure: this.secure,
      internal: isInternal(this.url) && !this.url.startsWith('glass://error/'), bookmarked: history.isBookmarked(this.url),
      adblock: !adblock.allowed(adblock.host(this.url)) && store.get().settings.data.adblock,
    };
  }
}

class BrowserWin {
  constructor({ incognito = false, tabs = null, activeIndex = 0, bounds = null, maximized = false } = {}) {
    this.incognito = incognito;
    this.ses = hooks.sessionFor(incognito);
    this.tabs = [];
    this.active = null;
    this.chromeH = 86;
    this.htmlFs = false;
    this.popup = null;
    this.closed = [];
    const b = bounds || {};
    this.win = new BrowserWindow({
      width: b.width || 1360, height: b.height || 860, x: b.x, y: b.y,
      minWidth: 520, minHeight: 360,
      show: false,
      frame: IS_MAC,
      titleBarStyle: IS_MAC ? 'hiddenInset' : 'hidden',
      trafficLightPosition: { x: 14, y: 13 },
      backgroundColor: incognito ? '#0b0614' : theme.normalize(store.get().settings.data.theme).bg,
      title: 'GlassBrowser',
      icon: path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
      webPreferences: {
        preload: path.join(PRELOAD, 'ui.js'),
        contextIsolation: true,
        sandbox: false,
        nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: false,
        additionalArguments: [`--gb-incognito=${incognito ? 1 : 0}`, `--gb-platform=${process.platform}`],
      },
    });
    this.win.loadFile(path.join(UI_DIR, 'index.html'));
    hooks.setupWebContents(this.win.webContents, null, this);
    if (maximized) this.win.maximize();
    this.win.once('ready-to-show', () => this.win.show());
    this.win.on('resize', () => this.layout());
    this.win.on('maximize', () => this.ui('win-state', this.winState()));
    this.win.on('unmaximize', () => this.ui('win-state', this.winState()));
    this.win.on('enter-full-screen', () => { this.ui('win-state', this.winState()); this.layout(); });
    this.win.on('leave-full-screen', () => { this.ui('win-state', this.winState()); this.layout(); });
    this.win.on('blur', () => { if (this.popup && !['perm', 'pwsave'].includes(this.popup.kind)) this.closePopup('blur'); });
    this.win.on('focus', () => { BrowserWin.lastFocused = this; });
    this.win.on('close', () => { hooks.saveSession && hooks.saveSession(true, this); });
    this.win.on('closed', () => {
      for (const t of this.tabs) t.destroy();
      this.tabs = [];
      windows.delete(this);
      if (BrowserWin.lastFocused === this) BrowserWin.lastFocused = [...windows].pop() || null;
      hooks.saveSession && hooks.saveSession();
    });
    // felugró felület (menük, javaslatok, letöltések, pajzs) – az oldal fölött, átlátszó háttérrel
    this.overlay = new WebContentsView({ webPreferences: { preload: path.join(PRELOAD, 'ui.js'), contextIsolation: true, sandbox: false, spellcheck: false, additionalArguments: ['--gb-overlay=1', `--gb-incognito=${incognito ? 1 : 0}`, `--gb-platform=${process.platform}`] } });
    this.overlay.setBackgroundColor('#00000000');
    this.overlay.webContents.loadFile(path.join(UI_DIR, 'overlay.html'));
    hooks.setupWebContents(this.overlay.webContents, null, this);
    windows.add(this);
    BrowserWin.lastFocused = this;
    if (tabs && tabs.length) {
      tabs.forEach((t, i) => this.tabs.push(new Tab(this, { url: t.url, title: t.title, favicon: t.favicon, pinned: t.pinned, incognito, sleeping: i !== activeIndex })));
      this.select(this.tabs[Math.min(activeIndex, this.tabs.length - 1)].id);
    } else this.newTab({});
  }
  winState() { return { maximized: this.win.isMaximized(), fullscreen: this.win.isFullScreen(), htmlFs: this.htmlFs, mac: IS_MAC }; }
  ui(ch, data) { const w = this.win; if (!w.isDestroyed()) w.webContents.send(ch, data); }
  ov(ch, data) { if (this.overlay && !this.overlay.webContents.isDestroyed()) this.overlay.webContents.send(ch, data); }
  get(id) { return this.tabs.find(t => t.id === id); }

  newTab({ url, active = true, index, opener, pinned } = {}) {
    const t = new Tab(this, { url: url || NEWTAB, incognito: this.incognito, opener, pinned });
    let i = index;
    if (i == null) {
      if (opener) { // a megnyitott linkek a szülő fül mellé kerülnek
        const oi = this.tabs.findIndex(x => x.id === opener);
        i = oi >= 0 ? oi + 1 : this.tabs.length;
        while (i < this.tabs.length && this.tabs[i].opener === opener) i++;
      } else i = this.tabs.length;
    }
    this.tabs.splice(i, 0, t);
    if (active) this.select(t.id); else this.sendState();
    if (active && (!url || url === NEWTAB)) setTimeout(() => { if (!this.win.isDestroyed()) { this.win.webContents.focus(); this.ui('focus-address', {}); } }, 30);
    this.saveSoon();
    return t;
  }
  select(id) {
    const t = this.get(id); if (!t) return;
    const prev = this.active;
    if (prev && prev !== t) { prev.lastActive = Date.now(); if (prev.view) this.win.contentView.removeChildView(prev.view); }
    this.active = t;
    t.lastActive = Date.now();
    if (t.sleeping || !t.wc) t.wake();
    this.win.contentView.addChildView(t.view);
    if (this.popup) this.win.contentView.addChildView(this.overlay); // a felugró maradjon felül
    this.layout();
    if (hooks.extensions && !this.incognito && t.wc) hooks.extensions.selectTab(t.wc);
    this.closePopup('select');
    this.sendState();
    if (t.url === NEWTAB) setTimeout(() => { if (this.active === t && !this.win.isDestroyed()) { this.win.webContents.focus(); this.ui('focus-address', {}); } }, 0);
    else setTimeout(() => { if (this.active === t && t.wc && !this.win.webContents.isFocused()) t.wc.focus(); }, 0);
    this.saveSoon();
  }
  detach(t) {
    if (t.view && !this.win.isDestroyed()) try { this.win.contentView.removeChildView(t.view); } catch {}
  }
  close(id) {
    const i = this.tabs.findIndex(t => t.id === id); if (i < 0) return;
    const t = this.tabs[i];
    if (!this.incognito && t.url) this.closed.push({ url: t.url, title: t.title, index: i });
    if (this.closed.length > 25) this.closed.shift();
    this.tabs.splice(i, 1);
    if (this.active === t) {
      this.active = null;
      // a megnyitó fülre, különben a jobb oldali szomszédra lépünk
      const next = (t.opener && this.get(t.opener)) || this.tabs[i] || this.tabs[i - 1];
      if (next) this.select(next.id);
    }
    t.destroy();
    if (!this.tabs.length) { this.win.close(); return; }
    this.sendState(); this.saveSoon();
  }
  reopenClosed() {
    const c = this.closed.pop(); if (!c) return;
    this.newTab({ url: c.url, index: Math.min(c.index, this.tabs.length) });
  }
  move(id, to) {
    const i = this.tabs.findIndex(t => t.id === id); if (i < 0) return;
    const [t] = this.tabs.splice(i, 1);
    this.tabs.splice(Math.max(0, Math.min(to, this.tabs.length)), 0, t);
    this.sendState(); this.saveSoon();
  }
  setChromeHeight(h) { if (h > 0 && h !== this.chromeH) { this.chromeH = h; this.layout(); } }
  setHtmlFullscreen(on) {
    if (this.htmlFs === on) { this.layout(); return; }
    this.htmlFs = on;
    if (on) {
      // emlékezzünk, hogy a lap teljes képernyője előtt már natív teljes képernyőben voltunk-e
      this.wasFs = this.win.isFullScreen();
      if (!this.wasFs) setImmediate(() => { if (!this.win.isDestroyed() && this.htmlFs && !this.win.isFullScreen()) this.win.setFullScreen(true); });
    } else {
      const restore = this.wasFs === true; // csak akkor maradjunk natív teljes képernyőben, ha előtte is abban voltunk
      this.wasFs = undefined;
      if (!restore) setImmediate(() => { if (!this.win.isDestroyed() && !this.htmlFs && this.win.isFullScreen()) this.win.setFullScreen(false); });
    }
    this.ui('win-state', this.winState());
    this.layout();
  }
  // F11 / Esc: biztos kilépés mindkét teljes-képernyő rétegből (lap + ablak)
  exitFullscreen() {
    const wc = this.active && this.active.wc;
    this.wasFs = undefined;
    if (this.htmlFs && wc && !wc.isDestroyed()) { try { wc.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {}); } catch {} }
    this.htmlFs = false;
    if (this.win.isFullScreen()) this.win.setFullScreen(false);
    this.ui('win-state', this.winState());
    this.layout();
  }
  toggleFullscreen() {
    if (this.htmlFs || this.win.isFullScreen()) this.exitFullscreen();
    else this.win.setFullScreen(true);
  }
  layout() {
    const t = this.active; if (!t || !t.view || this.win.isDestroyed()) return;
    const [w, h] = this.win.getContentSize();
    const full = this.htmlFs;
    const inset = full || this.win.isFullScreen() ? 0 : INSET;
    const top = full ? 0 : this.chromeH;
    t.view.setBounds({ x: inset, y: top, width: Math.max(0, w - inset * 2), height: Math.max(0, h - top - inset) });
    if (t.view.setBorderRadius) t.view.setBorderRadius(inset ? RADIUS : 0);
    if (this.popup) this.overlay.setBounds({ x: 0, y: 0, width: w, height: h });
  }
  // felugró megnyitása: a felület küldi a gomb helyét és a tartalmat
  openPopup(kind, data = {}) {
    const [w, h] = this.win.getContentSize();
    this.popup = { kind, data };
    this.overlay.setBounds({ x: 0, y: 0, width: w, height: h });
    this.win.contentView.addChildView(this.overlay);
    this.ov('popup', { kind, data, w, h });
    if (kind !== 'suggest') this.overlay.webContents.focus();
  }
  updatePopup(kind, data) { if (this.popup && this.popup.kind === kind) { this.popup.data = data; this.ov('popup-update', { kind, data }); } else this.openPopup(kind, data); }
  closePopup(why) {
    if (!this.popup) return;
    const k = this.popup.kind;
    if (why === 'focus' && (k === 'perm' || k === 'pwsave')) return;
    this.popup = null;
    try { this.win.contentView.removeChildView(this.overlay); } catch {}
    this.ov('popup-close', {});
    this.ui('popup-closed', { kind: k });
    if (k === 'perm' && this.permResolve) { this.permResolve(null); this.permResolve = null; }
    if (k === 'pwsave' && this.pwResolve) { this.pwResolve(null); this.pwResolve = null; }
  }

  sendTab(t) {
    if (!this.tabs.includes(t)) return;
    this.ui('tab', t.state());
    if (t === this.active && !this.win.isDestroyed()) this.win.setTitle(`${t.title || 'Új lap'} – GlassBrowser`);
  }
  sendState() {
    if (this._st) return;
    this._st = setImmediate(() => {
      this._st = null;
      this.ui('state', { tabs: this.tabs.map(t => t.state()), active: this.active && this.active.id, incognito: this.incognito });
      if (this.active && !this.win.isDestroyed()) this.win.setTitle(`${this.active.title || 'Új lap'} – GlassBrowser`);
    });
  }
  saveSoon() { if (!this.incognito && hooks.saveSession) hooks.saveSession(); }
  serialize() {
    const b = this.win.isMaximized() || this.win.isFullScreen() ? (this.lastBounds || this.win.getNormalBounds()) : this.win.getBounds();
    return {
      bounds: b, maximized: this.win.isMaximized(),
      activeIndex: Math.max(0, this.tabs.indexOf(this.active)),
      tabs: this.tabs.filter(t => t.url && !t.url.startsWith('glass://error')).map(t => ({ url: t.url, title: t.title, favicon: t.favicon && t.favicon.length < 2048 ? t.favicon : null, pinned: t.pinned })),
    };
  }
}
BrowserWin.lastFocused = null;

function fromWebContents(wc) {
  for (const w of windows) {
    if (w.win.webContents === wc || w.overlay.webContents === wc) return { bw: w, tab: null };
    const t = w.tabs.find(t => t.wc === wc);
    if (t) return { bw: w, tab: t };
  }
  return { bw: null, tab: null };
}
function fromBrowserWindow(win) { for (const w of windows) if (w.win === win) return w; return null; }

function probeResult(nonce, r) { const f = probes.get(nonce); if (f) f(r && typeof r === 'object' ? r : null); }

module.exports = { probeResult, BrowserWin, Tab, windows, fromWebContents, fromBrowserWindow, NEWTAB, setHooks(h) { hooks = h; }, isInternal };
