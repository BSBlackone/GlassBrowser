// Fülek: a belső oldalak (glass://) API-ja és a YouTube letöltés gomb
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const TOP = window.top === window; // a preload most az iframe-ekben is fut – ezek a részek csak a fő keretben

if (TOP && location.protocol === 'glass:') {
  contextBridge.exposeInMainWorld('glass', {
    invoke: (name, a) => ipcRenderer.invoke('page:invoke', name, a),
    on: (ch, fn) => ipcRenderer.on('page:' + ch, (_, d) => fn(d)),
    theme: (() => { try { return ipcRenderer.sendSync('gb-theme'); } catch { return null; } })(),
  });
}

/* ---------- Google bejelentkezés: a lap az Electron eredeti azonosítójával jelentkezik (ugyanaz, mint a fejléc, lásd main.js loginHeaders) ---------- */
if (TOP && /^accounts\.(google|youtube)\.com$/.test(location.hostname)) {
  let ua = '';
  try { ua = ipcRenderer.sendSync('gb-login-ua') || ''; } catch {}
  if (ua && ua !== navigator.userAgent) {
    try {
      contextBridge.executeInMainWorld({
        func: (ua) => {
          // a natív gettert Proxy-val csomagoljuk, így a toString() továbbra is „[native code]”
          const wrap = (k, val) => {
            try {
              const d = Object.getOwnPropertyDescriptor(Navigator.prototype, k); if (!d || !d.get) return;
              d.get = new Proxy(d.get, { apply: () => val });
              Object.defineProperty(Navigator.prototype, k, d);
            } catch {}
          };
          wrap('userAgent', ua); wrap('appVersion', ua.replace(/^Mozilla\//, ''));
        },
        args: [ua],
      });
    } catch {}
  }
}

/* ---------- YouTube: GlassHub letöltés gomb ---------- */
if (/(^|\.)youtube\.com$/.test(location.hostname) && window.top === window) {
  const ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';
  const OPTS = [
    { h: 'Videó (MP4)' },
    { q: 'best', l: 'Legjobb minőség', s: 'akár 4K / 8K' },
    { q: '2160', l: '4K', s: '2160p' },
    { q: '1440', l: '2K', s: '1440p' },
    { q: '1080', l: 'Full HD', s: '1080p' },
    { q: '720', l: 'HD', s: '720p' },
    { q: '480', l: 'SD', s: '480p' },
    { h: 'Csak hang' },
    { q: 'mp3', l: 'MP3', s: 'legjobb minőség' },
    { q: 'm4a', l: 'M4A', s: 'AAC, eredeti' },
    { q: 'wav', l: 'WAV', s: 'veszteségmentes' },
  ];
  const CSS = `
  .gbx-btn{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px 0 10px;margin-left:8px;border-radius:18px;border:1px solid rgba(255,255,255,.18);cursor:pointer;
    font:500 14px "Roboto","Segoe UI",Arial,sans-serif;color:#fff;background:linear-gradient(135deg,#7c5cff,#5b8cff 55%,#22d3ee);box-shadow:0 6px 18px -6px rgba(124,92,255,.9),inset 0 1px 0 rgba(255,255,255,.3);
    transition:transform .25s cubic-bezier(.34,1.56,.64,1),box-shadow .25s;white-space:nowrap;flex:none}
  .gbx-btn:hover{transform:translateY(-1px);box-shadow:0 10px 26px -6px rgba(124,92,255,1),inset 0 1px 0 rgba(255,255,255,.3)}
  .gbx-btn:active{transform:scale(.96)}
  .gbx-btn.gbx-float{position:fixed;right:22px;bottom:22px;z-index:2147483000;height:42px;padding:0 18px 0 14px}
  .gbx-menu{position:fixed;z-index:2147483646;min-width:260px;padding:8px;border-radius:18px;color:#f1f2ff;font:13px "Segoe UI",Roboto,Arial,sans-serif;
    background:linear-gradient(135deg,rgba(40,40,80,.82),rgba(16,16,38,.86));backdrop-filter:blur(28px) saturate(170%);-webkit-backdrop-filter:blur(28px) saturate(170%);
    border:1px solid rgba(255,255,255,.14);box-shadow:0 30px 60px -20px rgba(0,0,0,.7),inset 0 1px 0 rgba(255,255,255,.12);animation:gbxin .32s cubic-bezier(.34,1.56,.64,1)}
  @keyframes gbxin{from{opacity:0;transform:translateY(-6px) scale(.97)}}
  .gbx-menu .gbx-t{display:flex;align-items:center;gap:8px;padding:6px 10px 10px;font-weight:600;font-size:14px}
  .gbx-menu .gbx-t b{background:linear-gradient(90deg,#22d3ee,#7c5cff);-webkit-background-clip:text;background-clip:text;color:transparent}
  .gbx-menu .gbx-h{padding:8px 10px 4px;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:rgba(225,228,255,.45)}
  .gbx-menu button{display:flex;width:100%;align-items:center;justify-content:space-between;gap:16px;padding:9px 12px;border:0;border-radius:11px;background:none;color:inherit;font:inherit;cursor:pointer;text-align:left}
  .gbx-menu button small{color:rgba(225,228,255,.5);font-size:12px}
  .gbx-menu button:hover{background:rgba(255,255,255,.09)}
  .gbx-menu button.on{background:linear-gradient(135deg,rgba(124,92,255,.55),rgba(34,211,238,.32))}
  .gbx-menu button.on small{color:rgba(255,255,255,.8)}
  .gbx-toast{position:fixed;left:50%;bottom:34px;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:10px;padding:12px 18px;border-radius:14px;
    font:14px "Segoe UI",Roboto,Arial,sans-serif;color:#f1f2ff;background:rgba(22,22,48,.82);backdrop-filter:blur(24px);border:1px solid rgba(255,255,255,.14);box-shadow:0 20px 40px -12px rgba(0,0,0,.6);animation:gbxin .4s cubic-bezier(.34,1.56,.64,1)}
  .gbx-toast i{width:8px;height:8px;border-radius:50%;background:#34d399;box-shadow:0 0 10px #34d399}
  .gbx-toast.bad i{background:#fb7185;box-shadow:0 0 10px #fb7185}
  .gbx-toast a{color:#22d3ee;cursor:pointer;text-decoration:underline;margin-left:6px}`;
  let pref = { q: '1080', hub: true };
  ipcRenderer.invoke('yt:prefs').then(p => { pref = p || pref; }).catch(() => {});
  const isVideo = () => /^\/(watch|shorts\/)/.test(location.pathname);
  const videoUrl = () => {
    const u = new URL(location.href);
    if (u.pathname.startsWith('/shorts/')) return 'https://www.youtube.com' + u.pathname.split('?')[0];
    const v = u.searchParams.get('v');
    return v ? 'https://www.youtube.com/watch?v=' + v : location.href;
  };
  const title = () => (document.querySelector('ytd-watch-metadata h1, h1.ytd-watch-metadata, #title h1') || {}).textContent?.trim() || document.title.replace(/ - YouTube$/, '');
  function style() { if (!document.getElementById('gbx-css')) { const s = document.createElement('style'); s.id = 'gbx-css'; s.textContent = CSS; (document.head || document.documentElement).appendChild(s); } }
  function toast(text, bad, link) {
    document.querySelectorAll('.gbx-toast').forEach(t => t.remove());
    const t = document.createElement('div'); t.className = 'gbx-toast' + (bad ? ' bad' : '');
    t.innerHTML = '<i></i><span></span>'; t.querySelector('span').textContent = text;
    if (link) { const a = document.createElement('a'); a.textContent = link.text; a.onclick = link.click; t.appendChild(a); }
    document.body.appendChild(t); setTimeout(() => t.remove(), link ? 9000 : 4000);
  }
  function closeMenu() { document.querySelectorAll('.gbx-menu').forEach(m => m.remove()); }
  function openMenu(anchor) {
    closeMenu(); style();
    const m = document.createElement('div'); m.className = 'gbx-menu';
    m.innerHTML = `<div class="gbx-t">${ICON}<span>Letöltés: Glass<b>Download</b></span></div>`;
    for (const o of OPTS) {
      if (o.h) { const h = document.createElement('div'); h.className = 'gbx-h'; h.textContent = o.h; m.appendChild(h); continue; }
      const b = document.createElement('button'); if (o.q === pref.q) b.className = 'on';
      b.innerHTML = '<span></span><small></small>'; b.firstChild.textContent = o.l; b.lastChild.textContent = o.s;
      b.onclick = async (e) => {
        e.stopPropagation(); closeMenu(); pref.q = o.q;
        const r = await ipcRenderer.invoke('yt:download', { url: videoUrl(), q: o.q, title: title() }).catch(err => ({ ok: false, error: String(err) }));
        if (r && r.ok) toast(`Elküldve a GlassDownloadnak (${o.l}) – a letöltés a GlassHubban fut`);
        else if (r && r.error === 'nohub') toast('A letöltéshez a GlassHub kell.', true, { text: 'GlassHub letöltése', click: () => window.open('https://github.com/BSBlackone/GlassHub/releases/latest', '_blank') });
        else toast('Nem sikerült: ' + (r && r.error || 'ismeretlen hiba'), true);
      };
      m.appendChild(b);
    }
    document.body.appendChild(m);
    const r = anchor ? anchor.getBoundingClientRect() : { left: innerWidth / 2 - 130, bottom: 120, top: 120 };
    const mh = m.offsetHeight, mw = m.offsetWidth;
    let x = Math.min(Math.max(8, r.left), innerWidth - mw - 8), y = r.bottom + 8;
    if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 8);
    m.style.left = x + 'px'; m.style.top = y + 'px';
    setTimeout(() => addEventListener('click', function off(ev) { if (!m.contains(ev.target)) { closeMenu(); removeEventListener('click', off, true); } }, true), 0);
  }
  function makeBtn(cls) {
    const b = document.createElement('button'); b.className = 'gbx-btn ' + (cls || ''); b.id = 'gbx-dl'; b.title = 'Letöltés a GlassHub GlassDownloaddal';
    b.innerHTML = ICON + '<span>Letöltés</span>';
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); document.querySelector('.gbx-menu') ? closeMenu() : openMenu(b); }, true);
    return b;
  }
  function place() {
    if (!document.body) return;
    const ex = document.getElementById('gbx-dl');
    if (!isVideo()) { if (ex) ex.remove(); closeMenu(); unwatch(); return; }
    style();
    // a videó alatti gombsor (Tetszik / Megosztás …) – több változat, mert a YouTube gyakran átrendezi
    const bar = document.querySelector('ytd-watch-metadata #top-level-buttons-computed') || document.querySelector('ytd-watch-metadata #actions-inner #menu') || document.querySelector('#actions #top-level-buttons-computed');
    if (bar && location.pathname === '/watch') {
      unwatch(); // a helyén van: nem kell tovább figyelni az egész oldalt
      if (ex && ex.parentElement === bar) return;
      if (ex) ex.remove();
      bar.appendChild(makeBtn());
      return;
    }
    if (!ex) document.body.appendChild(makeBtn('gbx-float'));
    if (location.pathname !== '/watch') unwatch(); // shorts: a lebegő gomb a végleges hely
  }
  // A YouTube folyamatosan módosítja a DOM-ot (lejátszás, chat, kommentek). Korábban egy, az egész
  // oldalt figyelő MutationObserver ~400 ms-onként újra lefuttatta a place()-t a teljes lejátszás alatt.
  // Most csak addig figyelünk, amíg a gomb a helyére nem kerül; utána 2 mp-enként egy olcsó
  // ellenőrzés nézi, hogy a YouTube nem dobta-e ki (pl. újrarajzolt gombsor).
  let t = null, mo = null;
  const sched = () => { if (!t) t = setTimeout(() => { t = null; place(); }, 400); };
  const watch = () => { if (!mo && document.body) { mo = new MutationObserver(sched); mo.observe(document.body, { childList: true, subtree: true }); } };
  function unwatch() { if (mo) { mo.disconnect(); mo = null; } }
  addEventListener('yt-navigate-finish', () => { watch(); sched(); });
  addEventListener('DOMContentLoaded', () => { watch(); sched(); });
  setInterval(() => { if (!document.hidden && isVideo() && !mo && !document.getElementById('gbx-dl')) { watch(); sched(); } }, 2000);
  addEventListener('blur', closeMenu);
  ipcRenderer.on('yt:menu', () => { place(); openMenu(document.getElementById('gbx-dl')); });
}

/* ---------- jelszókezelő: automatikus kitöltés és mentés felajánlása ---------- */
if (TOP && /^https?:$/.test(location.protocol)) (() => {
  let creds = null, asked = false, menu = null;
  const visible = el => { if (!el || el.disabled || el.readOnly) return false; const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const pwFields = () => [...document.querySelectorAll('input[type=password]')].filter(visible);
  const USERISH = /user|mail|login|account|name|identifier|ident|phone|tel|azonos|felhaszn/i;
  function userFieldFor(pw) {
    const scope = pw.form || document;
    const inputs = [...scope.querySelectorAll('input')].filter(i => /^(text|email|tel|)$/i.test(i.type) && visible(i));
    const before = inputs.filter(i => i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING);
    const tagged = before.filter(i => /username|email/.test(i.autocomplete || '') || USERISH.test((i.name || '') + ' ' + (i.id || '') + ' ' + (i.placeholder || '')));
    return tagged.pop() || before.pop() || null;
  }
  // React/Vue mezők: a natív setterrel írunk és eseményt küldünk, hogy az oldal is lássa
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  function put(el, v) {
    if (!el) return;
    el.focus({ preventScroll: true });
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.style.setProperty('background-color', 'rgba(124,92,255,.14)', 'important');
  }
  function fill(c) {
    const pws = pwFields(); if (!pws.length) return;
    const pw = pws[0], u = userFieldFor(pw);
    if (u && c.user) put(u, c.user);
    put(pw, c.pass); pw.blur();
    ipcRenderer.send('pw:used', c.id);
  }
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function showMenu(anchor) {
    closeMenu();
    if (!creds || !creds.length) return;
    const r = anchor.getBoundingClientRect();
    menu = document.createElement('div');
    menu.attachShadow({ mode: 'open' }).innerHTML = `<style>
      .m{position:fixed;z-index:2147483647;min-width:${Math.max(220, r.width)}px;max-width:360px;padding:6px;border-radius:14px;font:13px "Segoe UI",Roboto,Arial,sans-serif;color:#f1f2ff;
        background:linear-gradient(135deg,rgba(40,40,80,.9),rgba(16,16,38,.92));backdrop-filter:blur(24px) saturate(170%);border:1px solid rgba(255,255,255,.14);box-shadow:0 20px 40px -14px rgba(0,0,0,.7);animation:in .25s cubic-bezier(.34,1.56,.64,1)}
      @keyframes in{from{opacity:0;transform:translateY(-4px)}}
      .h{padding:4px 8px 6px;color:#a9abd6;font-size:11.5px}
      button{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:0;border-radius:10px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
      button:hover{background:rgba(255,255,255,.1)}
      i{width:26px;height:26px;border-radius:8px;display:grid;place-items:center;background:linear-gradient(135deg,#7c5cff,#22d3ee);font-style:normal;font-weight:600;flex:none}
      small{display:block;color:#a9abd6;font-size:11.5px}</style>
      <div class="m" style="left:${Math.round(r.left)}px;top:${Math.round(r.bottom + 6)}px"><div class="h">GlassBrowser jelszavak</div>${creds.map((c, k) => `<button data-k="${k}"><i>${(c.user || '?').slice(0, 1).toUpperCase()}</i><span>${(c.user || '(felhasználónév nélkül)').replace(/[<>&]/g, '')}<small>••••••••</small></span></button>`).join('')}</div>`;
    menu.shadowRoot.querySelectorAll('button').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); fill(creds[+b.dataset.k]); closeMenu(); }));
    document.documentElement.appendChild(menu);
  }
  let mo = null;
  async function scan() {
    if (asked) return;
    const pws = pwFields(); if (!pws.length) return;
    if (!asked) {
      asked = true;
      if (mo) { mo.disconnect(); mo = null; } // a mentett fiókok már megvannak: nem kell tovább figyelni az oldalt
      try { creds = await ipcRenderer.invoke('pw:get'); } catch { creds = []; }
      // egyetlen, PONTOSAN erre az oldalra mentett találat: azonnal kitöltjük (ha a mezők még üresek).
      // Más aldomainre / http-s változatra mentett fiókot nem adunk oda kérés nélkül (biztonság) –
      // azt a mezőre kattintva felugró listából lehet kiválasztani.
      if (creds.length === 1 && creds[0].exact && !pws[0].value) fill(creds[0]);
    }
  }
  let t = null;
  const later = () => { if (!t) t = setTimeout(() => { t = null; scan(); }, 250); };
  addEventListener('DOMContentLoaded', () => { scan(); if (!asked) { mo = new MutationObserver(later); mo.observe(document.documentElement, { childList: true, subtree: true }); } });
  addEventListener('load', later);
  // fókuszkor a mentett fiókok listája
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || !creds || !creds.length) return;
    if (el.type === 'password' || pwFields().some(p => userFieldFor(p) === el)) showMenu(el);
  }, true);
  document.addEventListener('focusout', () => setTimeout(closeMenu, 120), true);
  addEventListener('scroll', closeMenu, true);

  // elküldéskor: a beírt adatok felajánlása mentésre (a fő folyamat a sikeres navigáció után kérdez)
  const LAST = 'gb-pw-last-user';
  function capture(form) {
    const pws = pwFields().filter(p => !form || form.contains(p)).filter(p => p.value);
    if (!pws.length) {
      // azonosító-első bejelentkezés (pl. Google): a felhasználónév egy külön oldalon
      const u = (form || document).querySelector('input[type=email],input[autocomplete~=username],input[name*=user i],input[name*=mail i],input[id*=identifier i]');
      if (u && u.value && visible(u)) try { sessionStorage.setItem(LAST, u.value); } catch {}
      return;
    }
    const pw = pws[pws.length - 1], uf = userFieldFor(pws[0]);
    let user = uf && uf.value ? uf.value : '';
    if (!user) try { user = sessionStorage.getItem(LAST) || ''; } catch {}
    ipcRenderer.send('pw:offer', { user, pass: pw.value });
  }
  document.addEventListener('submit', e => capture(e.target), true);
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) capture(e.target.form); }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button,input[type=submit],input[type=button],[role=button]');
    if (b) capture(b.form || b.closest('form'));
  }, true);
})();

/* ---------- alvó lapok: mit írt be a felhasználó, megy-e média, hol tart a görgetés ---------- */
(() => {
  // csak a valódi (isTrusted) gépelést figyeljük – az oldal saját scriptjei vagy a jelszó-kitöltés
  // által beírt értékek nem számítanak „félbehagyott” bevitelnek
  const SKIP = /^(hidden|submit|button|reset|image|file|range|color|checkbox|radio)$/i;
  let edited = new Set();
  let reported = false;
  const fieldOf = el => {
    if (!el || el.nodeType !== 1) return null;
    if (el instanceof HTMLTextAreaElement) return el;
    if (el instanceof HTMLInputElement) return SKIP.test(el.type) ? null : el;
    const ce = el.closest && el.closest('[contenteditable=""],[contenteditable=true],[contenteditable=plaintext-only]');
    return ce || null;
  };
  const pending = el => {
    if (!el.isConnected) return false;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return !!el.value && el.value !== el.defaultValue && !el.disabled;
    return !!(el.textContent || '').trim();
  };
  const isDirty = () => { for (const el of edited) { if (pending(el)) return true; edited.delete(el); } return false; };
  document.addEventListener('input', e => {
    if (!e.isTrusted) return;
    const f = fieldOf(e.composedPath ? e.composedPath()[0] : e.target); if (!f) return;
    edited.add(f);
    if (!TOP && !reported && pending(f)) { reported = true; ipcRenderer.send('tab:sub-edited'); }
  }, true);
  // elküldés (űrlap vagy Enter egy egysoros mezőben): onnantól nem félbehagyott
  document.addEventListener('submit', e => { for (const el of [...edited]) if (e.target.contains(el)) edited.delete(el); }, true);
  document.addEventListener('keydown', e => { if (e.isTrusted && e.key === 'Enter' && e.target instanceof HTMLInputElement) edited.delete(e.target); }, true);
  if (!TOP) return;
  ipcRenderer.on('tab:reset', () => { edited = new Set(); });
  ipcRenderer.on('tab:probe', (_, nonce) => {
    let media = false;
    try {
      for (const m of document.querySelectorAll('video,audio')) if (!m.paused && !m.ended && m.readyState > 2) { media = true; break; }
      if (document.pictureInPictureElement) media = true;
    } catch {}
    ipcRenderer.send('tab:probe-r', nonce, { dirty: isDirty(), media, x: Math.round(scrollX), y: Math.round(scrollY) });
  });
  // ébredés után vissza a régi helyre – a tartalom fokozatosan töltődik, ezért pár másodpercig
  // újrapróbáljuk; ha a felhasználó közben maga görget, abbahagyjuk
  ipcRenderer.on('tab:scroll', (_, p) => {
    if (!p) return;
    let n = 0, stop = false;
    const quit = () => { stop = true; };
    ['wheel', 'keydown', 'mousedown', 'touchstart'].forEach(ev => addEventListener(ev, quit, { capture: true, once: true, passive: true }));
    const step = () => {
      if (stop) return;
      if (Math.abs(scrollY - p.y) > 4 || Math.abs(scrollX - p.x) > 4) scrollTo(p.x, p.y);
      if (++n < 12 && (Math.abs(scrollY - p.y) > 4 || n < 4)) setTimeout(step, 250);
    };
    step();
  });
})();
