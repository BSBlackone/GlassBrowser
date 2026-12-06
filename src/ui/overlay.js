// Felugró panelek: címsor-javaslatok, menü, GlassShield, letöltések, engedélykérés, értesítés
'use strict';
const $ = s => document.querySelector(s);
const pop = $('#pop');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const I = {
  key: '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.7-8.7M16 7l2.5 2.5M14 9l2 2"/></svg>',
  imp: '<svg viewBox="0 0 24 24"><path d="M12 3v11M7.5 9.5 12 14l4.5-4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
  history: '<svg viewBox="0 0 24 24"><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 4v4h4M12 8v4l3 2"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24"><path d="m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.7l-5.1 2.7 1-5.6-4.1-4 5.7-.8Z"/></svg>',
  url: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5Z"/></svg>',
  tab: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 9h18"/></svg>',
  win: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M12 9v6M9 12h6"/></svg>',
  incog: '<svg viewBox="0 0 24 24"><path d="M3 11h18M5 11l2-6h10l2 6"/><circle cx="7.5" cy="16" r="3"/><circle cx="16.5" cy="16" r="3"/><path d="M10.5 16h3"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19h14"/></svg>',
  ext: '<svg viewBox="0 0 24 24"><path d="M9 4h4v3a2 2 0 1 0 4 0V4h3v6h-3a2 2 0 1 0 0 4h3v6h-6v-3a2 2 0 1 0-4 0v3H4v-6h3a2 2 0 1 0 0-4H4V4Z"/></svg>',
  find: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M8.5 11h5"/></svg>',
  print: '<svg viewBox="0 0 24 24"><path d="M7 9V4h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="7" rx="1"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
  upd: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6Z"/><path d="m8.8 12 2.2 2.2 4.4-4.4"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 5v14l11-7Z"/></svg>',
  retry: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  hub: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>',
  exit: '<svg viewBox="0 0 24 24"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/></svg>',
};
const mac = gb.platform === 'darwin';
const K = s => mac ? s.replace(/Ctrl\+/g, '⌘').replace(/Shift\+/g, '⇧') : s;
let cur = null, W = 0, H = 0, timer = null;

function place(rect, width) {
  pop.style.width = width ? width + 'px' : '';
  pop.style.left = pop.style.right = pop.style.top = '';
  const w = width || pop.offsetWidth;
  if (rect.right != null && rect.x == null) pop.style.right = Math.max(8, rect.right) + 'px';
  else if (rect.right != null) pop.style.left = Math.max(8, Math.min(W - w - 8, W - rect.right - w)) + 'px';
  else pop.style.left = Math.max(8, Math.min(W - w - 8, rect.x)) + 'px';
  pop.style.top = rect.y + 'px';
  pop.style.maxHeight = (H - rect.y - 12) + 'px';
  pop.style.overflow = 'auto';
}
function close(why) { gb.send('popup-close', why || 'ov'); }
$('#backdrop').addEventListener('mousedown', () => close('backdrop'));
addEventListener('keydown', e => { if (e.key === 'Escape') close('esc'); });

/* ---------- javaslatok ---------- */
function renderSuggest(d) {
  pop.className = 'pop glass show suggest';
  pop.innerHTML = d.items.map((it, i) => `<button class="sg${i === d.sel ? ' sel' : ''}" data-i="${i}">${I[it.kind] || I.search}<span class="tt">${esc(it.title)}</span>${it.sub ? `<span class="sb">${esc(it.sub)}</span>` : ''}</button>`).join('');
  pop.querySelectorAll('.sg').forEach(b => b.onmousedown = e => { e.preventDefault(); const it = d.items[+b.dataset.i]; gb.send('navigate', { input: it.go, newTab: e.button === 1 || e.ctrlKey }); close('pick'); });
  place(d.rect, d.rect.w);
  if (!d.items.length) close('empty');
}

/* ---------- főmenü ---------- */
async function renderMenu(d) {
  const st = await gb.invoke('state'), up = await gb.invoke('update');
  const t = st && st.tabs.find(x => x.id === st.active);
  const z = t ? Math.round(t.zoom * 100) : 100;
  const mi = (icon, label, act, kbd, cls = '') => `<button class="mi ${cls}" data-act="${act}">${I[icon]}<span>${label}</span>${kbd ? `<kbd>${K(kbd)}</kbd>` : ''}</button>`;
  let upd = '';
  if (up && up.status === 'ready') upd = mi('upd', `Frissítés telepítése (${esc(up.version)})`, 'update-install', '', 'hl') + '<div class="sep"></div>';
  else if (up && up.status === 'manual') upd = mi('upd', `Új verzió letöltése (${esc(up.version)})`, 'update-install', '', 'hl') + '<div class="sep"></div>';
  else if (up && up.status === 'downloading') upd = `<div class="mi">${I.upd}<span>Frissítés letöltése… ${up.percent || 0}%</span></div><div class="sep"></div>`;
  pop.className = 'pop glass show';
  pop.innerHTML = upd +
    mi('tab', 'Új lap', 'new-tab', 'Ctrl+T') + mi('win', 'Új ablak', 'new-window', 'Ctrl+N') + mi('incog', 'Új inkognitó ablak', 'new-incognito', 'Ctrl+Shift+N') +
    '<div class="sep"></div>' +
    mi('history', 'Előzmények', 'page:history', 'Ctrl+H') + mi('dl', 'Letöltések', 'page:downloads', 'Ctrl+J') + mi('bookmark', 'Könyvjelzők', 'page:bookmarks', '') +
    mi('ext', 'Bővítmények', 'page:extensions', '') + mi('ext', 'Chrome Web Store', 'webstore', '') +
    mi('key', 'Jelszavak', 'page:passwords', '') + mi('imp', 'Adatok importálása', 'page:import', '') +
    '<div class="sep"></div>' +
    `<div class="zoom-row"><span>Nagyítás</span><button class="zb" data-act="zoom-">${I.minus}</button><b>${z}%</b><button class="zb" data-act="zoom+">${I.plus}</button><button class="zb" data-act="fullscreen" title="Teljes képernyő (F11)">${I.full}</button></div>` +
    mi('find', 'Keresés az oldalon', 'find', 'Ctrl+F') + mi('print', 'Nyomtatás', 'print', 'Ctrl+P') +
    '<div class="sep"></div>' +
    mi('hub', 'GlassHub megnyitása', 'hub', '') +
    mi('gear', 'Beállítások', 'page:settings', '') + mi('info', 'A GlassBrowserről', 'page:about', '');
  pop.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
    const a = b.dataset.act;
    if (a.startsWith('page:')) gb.send('open-page', a.slice(5));
    else if (a === 'zoom+' || a === 'zoom-') { gb.send('zoom', a === 'zoom+' ? 1 : -1); setTimeout(() => renderMenu(d), 60); return; }
    else if (a === 'webstore') gb.send('open-url', { url: 'https://chromewebstore.google.com/' });
    else if (a === 'hub') gb.send('hub-open');
    else gb.send(a);
    close('act');
  });
  place(d.rect, 300);
}

/* ---------- GlassShield ---------- */
async function renderShield(d) {
  const s = await gb.invoke('shield');
  if (!s) return close();
  pop.className = 'pop glass show';
  if (s.internal || !s.host) {
    pop.innerHTML = `<div class="shield-head"><div class="shield-ico">${I.shield}</div><div><b>GlassShield</b><small>Belső oldal – itt nincs mit blokkolni.</small></div></div>
      <div class="big-num"><div><b>${fmt(s.total)}</b><span>blokkolt hirdetés és követő összesen</span></div></div>`;
  } else {
    pop.innerHTML = `<div class="shield-head"><div class="shield-ico ${s.on ? '' : 'off'}">${I.shield}</div><div><b>GlassShield ${s.on ? 'bekapcsolva' : 'kikapcsolva'}</b><small>${esc(s.host)}</small></div></div>
      <div class="big-num"><div><b>${fmt(s.count)}</b><span>blokkolva ezen az oldalon</span></div><div><b>${fmt(s.total)}</b><span>összesen</span></div></div>
      <label class="switch sh-row"><span class="sw-label">Hirdetések és követők blokkolása itt</span><input type="checkbox" id="shOn" ${s.on ? 'checked' : ''}><span class="track"><span class="knob"></span></span></label>
      ${s.list.length ? `<div class="sep"></div><div class="sh-list">${s.list.map(([h, n]) => `<div><span>${esc(h)}</span><b>${n}</b></div>`).join('')}</div>` : ''}
      <div class="sep"></div><div class="sh-foot"><button class="link" id="shSet">Blokkoló beállításai</button><span style="color:var(--faint);font-size:11.5px;padding:4px">Brave motor · adblock-rust</span></div>`;
    $('#shOn').onchange = () => { gb.send('shield-toggle'); setTimeout(() => renderShield(d), 250); };
    $('#shSet').onclick = () => { gb.send('open-page', 'settings#shield'); close(); };
  }
  place(d.rect, 330);
}
const fmt = n => (n || 0).toLocaleString('hu-HU');

/* ---------- letöltések ---------- */
const size = b => { if (!b) return '0 B'; const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (b >= 1024 && i < 3) { b /= 1024; i++; } return b.toFixed(i ? 1 : 0) + ' ' + u[i]; };
function dlRow(d) {
  const ext = (d.name.split('.').pop() || '').slice(0, 4);
  const pct = d.total ? Math.round(d.received / d.total * 100) : 0;
  let sub, acts = '';
  if (d.state === 'progressing') {
    sub = `${size(d.received)}${d.total ? ' / ' + size(d.total) : ''}${d.paused ? ' · szünetel' : d.speed ? ' · ' + size(d.speed) + '/s' : ''}`;
    acts = `<button class="ib" data-a="${d.paused ? 'resume' : 'pause'}" title="${d.paused ? 'Folytatás' : 'Szünet'}">${d.paused ? I.play : I.pause}</button><button class="ib" data-a="cancel" title="Megszakítás">${I.x}</button>`;
  } else if (d.state === 'completed') { sub = size(d.total || d.received); acts = `<button class="ib" data-a="show" title="Megjelenítés mappában">${I.folder}</button>`; }
  else { sub = d.state === 'cancelled' ? 'Megszakítva' : 'Sikertelen'; acts = `<button class="ib" data-a="retry" title="Újra">${I.retry}</button>`; }
  return `<div class="dl" data-id="${esc(d.id)}" data-state="${d.state}"><div class="dl-ico">${esc(ext)}</div><div class="dl-meta"><b>${esc(d.name)}</b><small>${sub}</small>${d.state === 'progressing' ? `<div class="dl-bar"><i style="width:${d.total ? pct : 30}%"></i></div>` : ''}</div><div class="dl-act">${acts}</div></div>`;
}
function renderDownloads(d, list) {
  pop.className = 'pop glass show';
  const items = (list || []).slice(0, 8);
  pop.innerHTML = `<h4>Letöltések<small></small></h4>${items.length ? items.map(dlRow).join('') : '<div class="empty">Még nincs letöltés</div>'}<div class="sep"></div><div class="sh-foot"><button class="link" id="dlAll">Összes letöltés</button></div>`;
  pop.querySelectorAll('.dl').forEach(r => {
    r.querySelectorAll('[data-a]').forEach(b => b.onclick = e => { e.stopPropagation(); gb.send('download', { id: r.dataset.id, act: b.dataset.a }); });
    r.onclick = () => { if (r.dataset.state === 'completed') { gb.send('download', { id: r.dataset.id, act: 'open' }); close(); } };
  });
  $('#dlAll').onclick = () => { gb.send('open-page', 'downloads'); close(); };
  place(d.rect, 360);
}

/* ---------- engedély ---------- */
function renderPerm(d) {
  pop.className = 'pop glass show';
  pop.innerHTML = `<div class="perm"><p><b>${esc(d.host || d.origin)}</b> szeretné használni: <b>${esc(d.what)}</b></p>
    ${d.perm !== 'openExternal' ? '<label><input type="checkbox" id="pRem" checked> Döntés megjegyzése ennél az oldalnál</label>' : ''}
    <div class="row"><button class="btn ghost" id="pNo">Tiltás</button><button class="btn primary" id="pYes">Engedélyezés</button></div></div>`;
  const rem = () => { const c = $('#pRem'); return c ? c.checked : false; };
  $('#pYes').onclick = () => gb.send('perm-answer', { allow: true, remember: rem() });
  $('#pNo').onclick = () => gb.send('perm-answer', { allow: false, remember: rem() });
  place({ x: 80, y: 92 }, 360);
}

/* ---------- jelszó mentése ---------- */
function renderPwSave(d) {
  pop.className = 'pop glass show';
  pop.innerHTML = `<div class="perm"><p><b>${d.update ? 'Frissíted a mentett jelszót?' : 'Mented a jelszót?'}</b><br><span class="pw-sub">${esc(d.host)}${d.user ? ' · ' + esc(d.user) : ''}</span></p>
    <div class="row"><button class="btn ghost" id="pwNever">${d.update ? 'Nem' : 'Soha ezen az oldalon'}</button><button class="btn primary" id="pwSave">${d.update ? 'Frissítés' : 'Mentés'}</button></div></div>`;
  $('#pwSave').onclick = () => gb.send('pw-answer', { act: 'save' });
  $('#pwNever').onclick = () => gb.send('pw-answer', { act: d.update ? 'no' : 'never' });
  place({ right: 14, y: 92 }, 340);
}

/* ---------- HTTP bejelentkezés (router, NAS …) ---------- */
function renderAuth(d) {
  pop.className = 'pop glass show';
  pop.innerHTML = `<form class="perm auth" id="auForm"><p><b>Bejelentkezés szükséges</b><br><span class="pw-sub">${esc(d.proxy ? 'Proxy: ' : '')}${esc(d.host)}${d.realm ? ' · „' + esc(d.realm) + '”' : ''}</span></p>
    ${d.secure ? '' : '<p class="pw-sub warn">A kapcsolat nem titkosított – a jelszó olvashatóan megy át a hálózaton.</p>'}
    <input class="au-in" id="auUser" autocomplete="username" placeholder="Felhasználónév" spellcheck="false">
    <input class="au-in" id="auPass" type="password" autocomplete="current-password" placeholder="Jelszó">
    <div class="row"><button type="button" class="btn ghost" id="auNo">Mégse</button><button type="submit" class="btn primary">Bejelentkezés</button></div></form>`;
  $('#auForm').onsubmit = e => { e.preventDefault(); gb.send('auth-answer', { user: $('#auUser').value, pass: $('#auPass').value }); };
  $('#auNo').onclick = () => gb.send('auth-answer', null);
  place({ x: 80, y: 92 }, 360);
  setTimeout(() => $('#auUser') && $('#auUser').focus(), 30);
}

/* ---------- értesítés (pl. hiányzó GlassHub) ---------- */
function renderNotice(d) {
  pop.className = 'pop glass show';
  pop.innerHTML = `<div class="perm"><p>${esc(d.text)}</p><div class="row"><button class="btn ghost" id="nClose">Bezárás</button>${d.kind === 'nohub' ? '<button class="btn primary" id="nHub">GlassHub letöltése</button>' : ''}${d.kind === 'gpu' ? '<button class="btn primary" id="nRestart">Újraindítás most</button>' : ''}</div></div>`;
  $('#nClose').onclick = () => close();
  const h = $('#nHub'); if (h) h.onclick = () => { gb.send('hub-get'); close(); };
  const rs = $('#nRestart'); if (rs) rs.onclick = () => { gb.send('relaunch'); close(); };
  place(d.rect || { right: 14, y: 84 }, 340);
  clearTimeout(timer); timer = setTimeout(() => close('timeout'), d.kind === 'gpu' ? 60000 : d.kind === 'info' ? 20000 : 12000);
}

/* ---------- YouTube letöltés (GlassDownload) menü ---------- */
const YT_OPTS = [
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
async function renderYtdl(d) {
  const info = await gb.invoke('yt-info');
  pop.className = 'pop glass show ytdl-pop';
  if (!info || !info.yt) {
    pop.innerHTML = `<div class="ytdl-head">${I.dl}<span>Letöltés: Glass<b>Download</b></span></div><div class="empty">Nyiss meg egy YouTube videót a letöltéshez.</div>`;
    place(d.rect, 300); return;
  }
  const cur = info.q || '1080';
  pop.innerHTML = `<div class="ytdl-head">${I.dl}<span>Letöltés: Glass<b>Download</b></span></div>`
    + YT_OPTS.map(o => o.h ? `<div class="ytdl-h">${esc(o.h)}</div>` : `<button class="ytdl-opt${o.q === cur ? ' on' : ''}" data-q="${esc(o.q)}"><span>${esc(o.l)}</span><small>${esc(o.s)}</small></button>`).join('')
    + `<div class="ytdl-status" id="ytStatus"></div>`;
  const status = (txt, bad) => { const s = $('#ytStatus'); if (!s) return; s.textContent = txt; s.className = 'ytdl-status show' + (bad ? ' bad' : ''); };
  pop.querySelectorAll('.ytdl-opt').forEach(b => b.onclick = async () => {
    pop.querySelectorAll('.ytdl-opt').forEach(x => x.classList.remove('on')); b.classList.add('on');
    status('GlassHub megnyitása…');
    const r = await gb.invoke('yt-dl', { q: b.dataset.q }).catch(e => ({ ok: false, error: String(e) }));
    if (r && r.ok) { status('Elküldve a GlassDownloadnak – a letöltés a GlassHubban fut.'); clearTimeout(timer); timer = setTimeout(() => close('done'), 2200); }
    else if (r && r.error === 'nohub') {
      const s = $('#ytStatus'); if (!s) return;
      s.className = 'ytdl-status show bad'; s.textContent = 'A letöltéshez a GlassHub kell. ';
      const a = document.createElement('button'); a.className = 'link'; a.textContent = 'GlassHub letöltése';
      a.onclick = () => { gb.send('hub-get'); close(); }; s.appendChild(a);
    } else status('Nem sikerült: ' + ((r && r.error) || 'ismeretlen hiba'), true);
  });
  place(d.rect, 300);
}

/* ---------- bővítmények gyűjtője ---------- */
const PIN = '<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 6 3 3v1H7v-1l3-3-1-6Z"/><path d="M12 14v6"/></svg>';
function renderExt(d) {
  pop.className = 'pop glass show ext-pop';
  const pinned = new Set(d.pinned || []);
  const list = (d.actions || []).slice().sort((a, b) => a.title.localeCompare(b.title, 'hu'));
  const icon = id => `crx://extension-icon/${id}/32/2?partition=${encodeURIComponent('persist:glass')}`;
  pop.innerHTML = `<div class="ext-head"><b>Bővítmények</b><small>Tűzd ki, amit a felső sávban szeretnél látni</small></div>` +
    (list.length ? list.map(a => `<div class="ext-row" data-id="${esc(a.id)}"><button class="ext-go" title="Megnyitás"><img src="${icon(a.id)}" alt=""><span>${esc(a.title || a.id)}</span></button><button class="ext-pin${pinned.has(a.id) ? ' on' : ''}" title="${pinned.has(a.id) ? 'Levétel a sávról' : 'Kitűzés a sávra'}">${PIN}</button></div>`).join('')
      : `<div class="ext-empty">Még nincs bővítményed. Telepíts a Chrome Web Store-ból!</div>`) +
    `<div class="sep"></div><button class="mi" data-act="manage">${I.gear}<span>Bővítmények kezelése</span></button><button class="mi" data-act="store">${I.ext}<span>Chrome Web Store</span></button>`;
  pop.querySelectorAll('.ext-row').forEach(row => {
    const id = row.dataset.id;
    const img = row.querySelector('img');
    img.onerror = () => { const i = document.createElement('i'); i.className = 'ext-letter'; i.textContent = (row.textContent.trim() || '?').charAt(0).toUpperCase(); img.replaceWith(i); };
    row.querySelector('.ext-go').onclick = () => { close('act'); setTimeout(() => gb.send('ext-activate', { id }), 60); };
    row.querySelector('.ext-pin').onclick = e => {
      const b = e.currentTarget, on = !pinned.has(id);
      if (on) pinned.add(id); else pinned.delete(id);
      b.classList.toggle('on', on); b.title = on ? 'Levétel a sávról' : 'Kitűzés a sávra';
      // a kitűzés sorrendje: a már kint lévők maradnak, az új a végére kerül
      const order = (d.pinned || []).filter(x => pinned.has(x)); for (const x of pinned) if (!order.includes(x)) order.push(x);
      d.pinned = order; gb.send('ext-pins', order);
    };
  });
  pop.querySelector('[data-act=manage]').onclick = () => { gb.send('open-page', 'extensions'); close('act'); };
  pop.querySelector('[data-act=store]').onclick = () => { gb.send('open-url', { url: 'https://chromewebstore.google.com/' }); close('act'); };
  place(d.rect, 320);
}
async function render(kind, data) {
  cur = { kind, data };
  if (kind === 'suggest') return renderSuggest(data);
  if (kind === 'menu') return renderMenu(data);
  if (kind === 'shield') return renderShield(data);
  if (kind === 'downloads') return renderDownloads(data, await gb.invoke('downloads'));
  if (kind === 'perm') return renderPerm(data);
  if (kind === 'pwsave') return renderPwSave(data);
  if (kind === 'auth') return renderAuth(data);
  if (kind === 'notice') return renderNotice(data);
  if (kind === 'ytdl') return renderYtdl(data);
  if (kind === 'ext') return renderExt(data);
}
gb.on('popup', p => { W = p.w; H = p.h; render(p.kind, p.data); });
gb.on('popup-update', p => { if (cur && cur.kind === p.kind) { cur.data = p.data; if (p.kind === 'suggest') renderSuggest(p.data); } });
gb.on('popup-close', () => { cur = null; pop.className = 'pop glass'; pop.innerHTML = ''; clearTimeout(timer); });
gb.on('downloads', s => { if (cur && cur.kind === 'downloads') renderDownloads(cur.data, s.list); });
addEventListener('resize', () => { W = innerWidth; H = innerHeight; });
