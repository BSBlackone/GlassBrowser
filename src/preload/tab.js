// Fülek: a belső oldalak (glass://) API-ja és a YouTube letöltés gomb
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'glass:') {
  contextBridge.exposeInMainWorld('glass', {
    invoke: (name, a) => ipcRenderer.invoke('page:invoke', name, a),
    on: (ch, fn) => ipcRenderer.on('page:' + ch, (_, d) => fn(d)),
  });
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
    if (!isVideo()) { if (ex) ex.remove(); closeMenu(); return; }
    style();
    // a videó alatti gombsor (Tetszik / Megosztás …) – több változat, mert a YouTube gyakran átrendezi
    const bar = document.querySelector('ytd-watch-metadata #top-level-buttons-computed') || document.querySelector('ytd-watch-metadata #actions-inner #menu') || document.querySelector('#actions #top-level-buttons-computed');
    if (bar && location.pathname === '/watch') {
      if (ex && ex.parentElement === bar) return;
      if (ex) ex.remove();
      bar.appendChild(makeBtn());
      return;
    }
    if (!ex) document.body.appendChild(makeBtn('gbx-float'));
  }
  let t = null;
  const sched = () => { if (!t) t = setTimeout(() => { t = null; place(); }, 400); };
  addEventListener('yt-navigate-finish', sched);
  addEventListener('DOMContentLoaded', () => { sched(); new MutationObserver(sched).observe(document.body, { childList: true, subtree: true }); });
  addEventListener('blur', closeMenu);
  ipcRenderer.on('yt:menu', () => { place(); openMenu(document.getElementById('gbx-dl')); });
}
