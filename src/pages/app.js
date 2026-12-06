// glass://settings, history, bookmarks, downloads, extensions, about
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const G = (n, a) => glass.invoke(n, a);
const X = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const GLOBE = '<svg class="gi" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5Z"/></svg>';
const TITLES = { settings: 'Beállítások', theme: 'Megjelenés', shield: 'GlassShield', privacy: 'Adatvédelem', speed: 'Teljesítmény', hub: 'YouTube és GlassHub', history: 'Előzmények', bookmarks: 'Könyvjelzők', downloads: 'Letöltések', extensions: 'Bővítmények', passwords: 'Jelszavak', import: 'Adatok importálása', about: 'Névjegy' };
let S = {};
const loaded = {};

/* ---------- navigáció ---------- */
function show(sec) {
  if (!TITLES[sec]) sec = 'settings';
  $$('section').forEach(s => s.classList.toggle('on', s.dataset.sec === sec));
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.sec === sec));
  document.title = TITLES[sec];
  if (!loaded[sec] && LOAD[sec]) { loaded[sec] = true; LOAD[sec](); }
  scrollTo(0, 0);
}
$$('#nav a').forEach(a => a.onclick = () => { history.replaceState(null, '', '#' + a.dataset.sec); show(a.dataset.sec); });
const initial = (location.hash.slice(1) || location.host || 'settings').replace(/^\//, '');

/* ---------- beállítások ---------- */
async function set(patch) { S = await G('setSettings', patch); }
function bindSettings() {
  $('#search').innerHTML = Object.entries(S.engines).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  for (const id of ['search', 'startup', 'sleepMinutes', 'ytQuality', 'gpu']) { const el = $('#' + id); el.value = String(S[id]); el.onchange = () => { set({ [id]: id === 'sleepMinutes' ? +el.value : el.value }); if (id === 'gpu') gpuRow(); }; }
  gpuRow();
  $$('[data-k]').forEach(el => { el.checked = !!S[el.dataset.k]; el.onchange = () => { set({ [el.dataset.k]: el.checked }); document.body.classList.toggle('no-fx', el.dataset.k === 'effects' ? !el.checked : !S.effects); }; });
  $('#dlDir').textContent = S.downloadDir || 'Alapértelmezett Letöltések mappa';
  document.body.classList.toggle('no-fx', !S.effects);
}
function gpuRow() { $('#gpuRestartRow').classList.toggle('hidden', $('#gpu').value === S.gpuActive); }
$('#gpuRestart').onclick = () => G('relaunch');
$('#pickDir').onclick = async () => { const d = await G('pickDir'); if (d) { await set({ downloadDir: d }); $('#dlDir').textContent = d; } };
$('#setDefault').onclick = async () => { await G('setDefault'); setTimeout(defState, 1500); };
async function defState() { $('#defState').textContent = (await G('isDefault')) ? 'A GlassBrowser az alapértelmezett böngésző ✓' : 'Jelenleg nem a GlassBrowser az alapértelmezett'; }

/* ---------- Megjelenés: saját témák ---------- */
const T = window.GBTheme;
const CHECK = '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
let TH = null, thTimer = null, thLast = 0;
const TH_COLORS = { thA1: 'a1', thA2: 'a2', thA3: 'a3', thBg: 'bg' };
const TH_RANGES = { thTint: ['tint', v => v + '%'], thGlass: ['glass', v => v + '%'], thBlur: ['blur', v => v + ' px'] };
// helyben azonnal alkalmazzuk (élő előnézet), a keretnek és a többi lapnak ritkítva küldjük, a végén biztosan
function thPush(final) {
  T.apply(TH);
  clearTimeout(thTimer);
  const send = () => { thLast = Date.now(); G('setSettings', { theme: TH }).then(r => { S = r; }); };
  if (final || Date.now() - thLast > 120) send(); else thTimer = setTimeout(send, 120);
}
const thSpots = t => `<i style="background:${t.b1}"></i><i style="background:${t.b2}"></i><i style="background:${t.b3}"></i><span class="dots"><s style="background:${t.a1}"></s><s style="background:${t.a2}"></s><s style="background:${t.a3}"></s></span>`;
function thPaint() {
  const t = T.normalize(TH); TH = t;
  for (const [id, k] of Object.entries(TH_COLORS)) { const el = $('#' + id), sw = el.closest('.swatch'); el.value = t[k]; sw.style.setProperty('--c', t[k]); sw.querySelector('code').textContent = t[k]; }
  for (const [id, [k, fmt]] of Object.entries(TH_RANGES)) { const el = $('#' + id); el.value = t[k]; el.style.setProperty('--fill', (t[k] / +el.max * 100) + '%'); el.nextElementSibling.textContent = fmt(t[k]); }
  $$('.preset').forEach(p => p.classList.toggle('on', p.dataset.p === t.preset));
  const c = $('#thCustom');
  c.classList.toggle('hidden', t.preset !== 'custom');
  const pz = c.querySelector('.pz'); pz.style.background = t.bg; pz.innerHTML = thSpots(t);
}
function loadTheme() {
  const tile = (id, p, name) => `<button class="preset" data-p="${id}"${id === 'custom' ? ' id="thCustom"' : ''}><span class="pz" style="background:${p.bg}">${thSpots(p)}</span><b>${esc(name)}</b><span class="ck">${CHECK}</span></button>`;
  $('#thPresets').innerHTML = Object.entries(T.PRESETS).map(([id, p]) => tile(id, p, p.name)).join('') + tile('custom', T.PRESETS.glass, 'Saját');
  $$('.preset').forEach(b => b.onclick = () => {
    const p = T.PRESETS[b.dataset.p];
    if (!p) return;
    TH = { preset: b.dataset.p, a1: p.a1, a2: p.a2, a3: p.a3, bg: p.bg, tint: p.tint, glass: p.glass, blur: p.blur };
    thPaint(); thPush(true);
  });
  for (const [id, k] of Object.entries(TH_COLORS)) {
    const el = $('#' + id);
    el.oninput = () => { TH = { ...TH, [k]: el.value, preset: 'custom' }; thPaint(); thPush(false); };
    el.onchange = () => thPush(true);
  }
  for (const [id, [k]] of Object.entries(TH_RANGES)) {
    const el = $('#' + id);
    el.oninput = () => { TH = { ...TH, [k]: +el.value }; thPaint(); thPush(false); };
    el.onchange = () => thPush(true);
  }
  $('#thReset').onclick = () => $('.preset[data-p="glass"]').click();
  TH = T.normalize(S.theme);
  thPaint();
}
// ha egy másik lapon vagy ablakban változik a téma, a vezérlők is kövessék
glass.on('theme', t => { if (TH && loaded.theme) { TH = t; thPaint(); } });

/* ---------- GlassShield ---------- */
async function loadShield() {
  const st = await G('adblockStats');
  $('#shTotal').textContent = st.total.toLocaleString('hu-HU');
  const box = $('#allowList');
  box.innerHTML = st.allow.length ? st.allow.map(h => `<div class="li"><span>${esc(h)}</span><button class="ib" data-h="${esc(h)}" title="Eltávolítás">${X}</button></div>`).join('') : '<div class="empty">Nincs kivétel – minden oldalon blokkol.</div>';
  box.querySelectorAll('[data-h]').forEach(b => b.onclick = async () => { await G('allowRemove', b.dataset.h); loadShield(); });
}
$('#shUpdate').onclick = async e => { const b = e.target; b.disabled = true; b.textContent = 'Frissítés…'; await G('adblockUpdate'); b.textContent = 'Kész ✓'; setTimeout(() => { b.disabled = false; b.textContent = 'Listák frissítése most'; }, 2500); };

/* ---------- adatvédelem ---------- */
async function loadPerms() {
  const p = await G('perms');
  const N = { media: 'Kamera/mikrofon', geolocation: 'Hely', notifications: 'Értesítések', 'clipboard-read': 'Vágólap', midi: 'MIDI', midiSysex: 'MIDI', 'display-capture': 'Képernyő', hid: 'HID', serial: 'Soros port', usb: 'USB' };
  const rows = Object.entries(p);
  $('#permList').innerHTML = rows.length ? rows.map(([o, v]) => `<div class="li"><span>${esc(o)}</span><small>${Object.entries(v).map(([k, a]) => `${N[k] || k}: ${a ? 'engedélyezve' : 'tiltva'}`).join(' · ')}</small><button class="ib" data-o="${esc(o)}" title="Visszavonás">${X}</button></div>`).join('') : '<div class="empty">Még egy oldal sem kért engedélyt.</div>';
  $('#permList').querySelectorAll('[data-o]').forEach(b => b.onclick = async () => { await G('permRemove', b.dataset.o); loadPerms(); });
}
$('#clearBtn').onclick = async e => {
  const what = $$('.checks input:checked').map(i => i.value);
  e.target.disabled = true;
  await G('clearData', { what, since: +$('#clearSince').value });
  e.target.textContent = 'Törölve ✓'; setTimeout(() => { e.target.disabled = false; e.target.textContent = 'Törlés'; }, 2000);
  loadPerms();
};

/* ---------- előzmények ---------- */
let hOff = 0;
const fav = u => { try { return new URL(u).origin + '/favicon.ico'; } catch { return ''; } };
const dayName = t => { const d = new Date(t), now = new Date(); const diff = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5); return diff === 0 ? 'Ma' : diff === 1 ? 'Tegnap' : d.toLocaleDateString('hu-HU', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); };
function favImg(u, f) { return `<img src="${esc(f || fav(u))}" alt="" onerror="this.outerHTML='${GLOBE.replace(/"/g, '&quot;')}'">`; }
async function loadHistory(reset) {
  if (reset) { hOff = 0; $('#hList').innerHTML = ''; }
  const r = await G('history', { q: $('#hq').value, offset: hOff, limit: 150 });
  let lastDay = $('#hList').dataset.last || '';
  if (reset) lastDay = '';
  let html = '';
  for (const h of r.items) {
    const d = dayName(h.t);
    if (d !== lastDay) { html += `<div class="day">${esc(d)}</div>`; lastDay = d; }
    html += `<div class="hi"><span class="tm">${new Date(h.t).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' })}</span>${favImg(h.url, h.fav)}<a href="${esc(h.url)}" title="${esc(h.url)}"><b>${esc(h.title || h.url)}</b><small>${esc(h.url.replace(/^https?:\/\/(www\.)?/, ''))}</small></a><button class="ib" data-u="${esc(h.url)}" title="Eltávolítás">${X}</button></div>`;
  }
  $('#hList').dataset.last = lastDay;
  $('#hList').insertAdjacentHTML('beforeend', html);
  if (!r.total) $('#hList').innerHTML = '<div class="empty">Nincs találat</div>';
  hOff += r.items.length;
  $('#hMore').classList.toggle('hidden', hOff >= r.total);
}
$('#hList').addEventListener('click', async e => { const b = e.target.closest('[data-u]'); if (!b) return; await G('historyRemove', [b.dataset.u]); b.closest('.hi').remove(); });
let hT; $('#hq').oninput = () => { clearTimeout(hT); hT = setTimeout(() => loadHistory(true), 200); };
$('#hMore').onclick = () => loadHistory(false);
$('#hClear').onclick = () => { show('privacy'); history.replaceState(null, '', '#privacy'); };

/* ---------- könyvjelzők ---------- */
let BM = [];
async function loadBookmarks() { BM = await G('bookmarks'); renderBookmarks(); }
function renderBookmarks() {
  const q = $('#bq').value.toLowerCase();
  const list = BM.filter(b => !q || (b.title || '').toLowerCase().includes(q) || b.url.toLowerCase().includes(q));
  $('#bList').innerHTML = list.length ? list.map(b => `<div class="hi" draggable="${!q}" data-id="${esc(b.id)}">${favImg(b.url)}<a href="${esc(b.url)}"><b>${esc(b.title || b.url)}</b><small>${esc(b.url.replace(/^https?:\/\/(www\.)?/, ''))}</small></a><button class="ib" data-ed="${esc(b.id)}" title="Átnevezés"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16Z"/></svg></button><button class="ib" data-rm="${esc(b.id)}" title="Törlés">${X}</button></div>`).join('') : '<div class="empty">Még nincs könyvjelző. A címsor csillagával (Ctrl+D) adhatsz hozzá.</div>';
}
$('#bq').oninput = renderBookmarks;
$('#bList').addEventListener('click', async e => {
  const rm = e.target.closest('[data-rm]'), ed = e.target.closest('[data-ed]');
  if (rm) { BM = BM.filter(b => b.id !== rm.dataset.rm); BM = await G('setBookmarks', BM); renderBookmarks(); }
  if (ed) {
    const b = BM.find(x => x.id === ed.dataset.ed); const row = ed.closest('.hi');
    const inp = document.createElement('input'); inp.className = 'sbox'; inp.value = b.title;
    row.querySelector('a').replaceWith(inp); inp.focus(); inp.select();
    // Esc: elvetés (korábban a blur miatt Esc-re is mentett), Enter/blur: mentés – csak egyszer
    let fin = false;
    const done = async () => { if (fin) return; fin = true; b.title = inp.value.trim() || b.url; BM = await G('setBookmarks', BM); renderBookmarks(); };
    inp.onkeydown = ev => { if (ev.key === 'Enter') done(); if (ev.key === 'Escape') { fin = true; renderBookmarks(); } };
    inp.onblur = done;
  }
});
let dragId = null;
$('#bList').addEventListener('dragstart', e => { const r = e.target.closest('.hi'); if (!r) return; dragId = r.dataset.id; r.classList.add('drag'); });
$('#bList').addEventListener('dragover', e => { const r = e.target.closest('.hi'); if (!r || !dragId) return; e.preventDefault(); $$('.hi.over').forEach(x => x.classList.remove('over')); r.classList.add('over'); });
$('#bList').addEventListener('drop', async e => {
  const r = e.target.closest('.hi'); if (!r || !dragId) return; e.preventDefault();
  const from = BM.findIndex(b => b.id === dragId), item = BM.splice(from, 1)[0];
  BM.splice(BM.findIndex(b => b.id === r.dataset.id), 0, item);
  dragId = null; BM = await G('setBookmarks', BM); renderBookmarks();
});
$('#bList').addEventListener('dragend', () => { dragId = null; $$('.hi.drag,.hi.over').forEach(x => x.classList.remove('drag', 'over')); });

/* ---------- letöltések ---------- */
let DL = [];
const size = b => { if (!b) return '0 B'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < 4) { b /= 1024; i++; } return b.toFixed(i ? 1 : 0).replace('.', ',') + ' ' + u[i]; };
function renderDownloads() {
  const q = $('#dq').value.toLowerCase();
  const list = DL.filter(d => !q || d.name.toLowerCase().includes(q) || d.url.toLowerCase().includes(q));
  $('#dList').innerHTML = list.length ? list.map(d => {
    let sub, acts = '';
    if (d.state === 'progressing') { sub = `${size(d.received)} / ${d.total ? size(d.total) : '?'}${d.paused ? ' · szünetel' : d.speed ? ' · ' + size(d.speed) + '/s' : ''}`; acts = `<button class="btn ghost sm" data-a="${d.paused ? 'resume' : 'pause'}">${d.paused ? 'Folytatás' : 'Szünet'}</button><button class="btn ghost sm" data-a="cancel">Megszakítás</button>`; }
    else if (d.state === 'completed') { sub = `${size(d.total || d.received)} · ${new Date(d.end || d.start).toLocaleString('hu-HU')}`; acts = `<button class="btn ghost sm" data-a="show">Mappa</button>`; }
    else { sub = d.state === 'cancelled' ? 'Megszakítva' : 'Sikertelen'; acts = `<button class="btn ghost sm" data-a="retry">Újra</button>`; }
    return `<div class="hi" data-id="${esc(d.id)}" data-state="${d.state}"><div class="dlm"><b data-a="open" title="${esc(d.path || '')}">${esc(d.name)}</b><small>${esc(sub)} · ${esc(d.url.replace(/^https?:\/\//, '').slice(0, 70))}</small>${d.state === 'progressing' ? `<div class="dlbar"><i style="width:${d.total ? Math.round(d.received / d.total * 100) : 20}%"></i></div>` : ''}</div>${acts}<button class="ib" data-a="remove" title="Eltávolítás a listából">${X}</button></div>`;
  }).join('') : '<div class="empty">Nincs letöltés</div>';
}
async function loadDownloads() { DL = await G('downloads'); renderDownloads(); }
$('#dq').oninput = renderDownloads;
$('#dList').addEventListener('click', async e => { const b = e.target.closest('[data-a]'); if (!b) return; const r = b.closest('.hi'); if (b.dataset.a === 'open' && r.dataset.state !== 'completed') return; await G('download', { id: r.dataset.id, act: b.dataset.a }); if (b.dataset.a === 'remove') loadDownloads(); });
$('#dClear').onclick = async () => { await G('downloadsClear'); loadDownloads(); };
glass.on('downloads', l => { DL = l; if (loaded.downloads) renderDownloads(); });

/* ---------- bővítmények ---------- */
function renderExt(list) {
  $('#eList').innerHTML = list.length ? list.map(x => `<div class="ext glass${x.enabled === false ? ' off' : ''}" data-ext="${esc(x.id)}"><div class="eico"><img src="${esc(x.icon)}" alt=""><span class="gi">${esc((x.name || '?').charAt(0).toUpperCase())}</span></div><div><b>${esc(x.name)}</b><small>v${esc(x.version)} · ${esc(x.id)}</small><p>${esc(x.description)}</p></div><div class="eact"><label class="switch" title="${x.enabled === false ? 'Bekapcsolás' : 'Kikapcsolás'}"><input type="checkbox" data-tog ${x.enabled === false ? '' : 'checked'}><span class="track"><span class="knob"></span></span></label><button class="ib" data-rm title="Eltávolítás">${X}</button></div></div>`).join('') : '<div class="empty glass card">Még nincs bővítmény telepítve. Nyisd meg a Chrome Web Store-t, és telepíts egyet!</div>';
  $('#eList').querySelectorAll('.ext').forEach(card => {
    const id = card.dataset.ext, img = card.querySelector('img');
    img.onload = () => card.querySelector('.eico').classList.add('ok');
    card.querySelector('[data-rm]').onclick = async () => { if (confirm('Eltávolítod ezt a bővítményt?')) renderExt(await G('extRemove', id)); };
    card.querySelector('[data-tog]').onchange = async e => { e.target.disabled = true; try { renderExt(await G('extToggle', { id, on: e.target.checked })); } catch (err) { e.target.checked = !e.target.checked; e.target.disabled = false; alert('Nem sikerült: ' + String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } };
  });
}
async function loadExt() { renderExt(await G('extensions')); }
$('#eUnpacked').onclick = async () => renderExt(await G('extLoadUnpacked'));
$('#eUpdate').onclick = async e => { e.target.disabled = true; renderExt(await G('extUpdate')); e.target.disabled = false; };

/* ---------- névjegy, frissítés, GlassHub ---------- */
function updText(u) {
  return ({ idle: 'Még nem kerestünk frissítést', checking: 'Frissítés keresése…', none: 'A legújabb verziót használod ✓', downloading: `Új verzió (${u.version || ''}) letöltése… ${u.percent || 0}%`, ready: `A(z) ${u.version} verzió készen áll – újraindításkor települ`, manual: `Új verzió érhető el: ${u.version}`, error: 'Hiba: ' + (u.error || '') })[u.status] || '';
}
async function loadAbout() {
  const a = await G('about');
  $('#ver').textContent = 'v' + a.version;
  $('#eng').textContent = `Chromium ${a.chrome} · V8 ${a.v8} · Electron ${a.electron} · ${a.platform} ${a.arch}`;
  const u = await G('update'); paintUpd(u);
}
function paintUpd(u) {
  $('#updState').textContent = updText(u);
  const b = $('#updBtn');
  b.textContent = u.status === 'ready' ? 'Újraindítás és telepítés' : u.status === 'manual' ? 'Letöltés' : 'Frissítés keresése';
}
$('#updBtn').onclick = async () => { const u = await G('update'); if (u.status === 'ready' || u.status === 'manual') G('updateInstall'); else { $('#updState').textContent = 'Frissítés keresése…'; paintUpd(await G('updateCheck')); } };
async function loadHub() { const a = await G('about'); $('#hubState').textContent = a.hub ? 'Telepítve – a letöltés gomb működik ✓' : 'Nincs telepítve – a YouTube letöltéshez telepítsd a GlassHubot'; $('#hubGet').classList.toggle('hidden', !!a.hub); }
$('#hubGet').onclick = () => G('hubGet');

/* ---------- jelszavak ---------- */
let PW = [];
const EYE = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
const COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
async function loadPasswords() { const r = await G('passwords'); PW = r.list; $('#pwEnc').textContent = r.encrypted ? 'a rendszer kulcstartójával titkosítva' : 'helyben (a rendszer titkosítása nem érhető el)'; renderPasswords(); }
function renderPasswords() {
  const q = $('#pq').value.toLowerCase();
  const list = PW.filter(p => !q || p.site.includes(q) || (p.user || '').toLowerCase().includes(q));
  $('#pList').innerHTML = list.length ? list.map(p => `<div class="hi" data-id="${esc(p.id)}">${favImg(p.origin)}<a href="${esc(p.origin)}" title="${esc(p.origin)}"><b>${esc(p.site)}</b><small>${esc(p.user || '(felhasználónév nélkül)')}</small></a><code class="pw">••••••••</code><button class="ib" data-a="show" title="Megjelenítés">${EYE}</button><button class="ib" data-a="copy" title="Jelszó másolása">${COPY}</button><button class="ib" data-a="rm" title="Törlés">${X}</button></div>`).join('')
    : `<div class="empty">${PW.length ? 'Nincs találat' : 'Még nincs mentett jelszó. Importáld őket egy másik böngészőből az „Adatok importálása” oldalon.'}</div>`;
}
$('#pq').oninput = renderPasswords;
$('#pList').addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const row = b.closest('.hi'), id = row.dataset.id;
  if (b.dataset.a === 'rm') { if (confirm('Törlöd ezt a mentett jelszót?')) { PW = await G('pwRemove', id); renderPasswords(); } }
  if (b.dataset.a === 'show') { const c = row.querySelector('.pw'); if (c.dataset.on) { c.textContent = '••••••••'; delete c.dataset.on; } else { c.textContent = await G('pwReveal', id); c.dataset.on = 1; } }
  if (b.dataset.a === 'copy') { await navigator.clipboard.writeText(await G('pwReveal', id)).catch(() => {}); b.classList.add('ok'); setTimeout(() => b.classList.remove('ok'), 1200); }
});
$('#pAdd').onclick = () => $('#pForm').classList.toggle('hidden');
$('#pfSave').onclick = async () => { try { PW = await G('pwAdd', { origin: $('#pfSite').value, user: $('#pfUser').value, pass: $('#pfPass').value }); $('#pfSite').value = $('#pfUser').value = $('#pfPass').value = ''; $('#pForm').classList.add('hidden'); renderPasswords(); } catch (err) { alert(String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } };
$('#pImport').onclick = async () => { const r = await G('importFile'); if (r) { showResult(r); loadPasswords(); } };
$('#pExport').onclick = () => G('pwExport');
$('#pNeverReset').onclick = async e => { e.preventDefault(); await G('pwClearNever'); e.target.textContent = 'Törölve ✓'; };

/* ---------- importálás ---------- */
let BR = [];
const WHAT = { bookmarks: 'Könyvjelzők', history: 'Előzmények', passwords: 'Jelszavak', cookies: 'Sütik (bejelentkezések)', extensions: 'Bővítmények', settings: 'Kereső és indítás' };
async function loadImport() {
  BR = await G('importDetect');
  $('#iHint').textContent = BR.length ? `${BR.length} böngészőt találtam ezen a gépen` : 'Nem találtam más böngészőt – fájlból még importálhatsz';
  $('#iBrowser').innerHTML = BR.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  $('#iRun').disabled = !BR.length;
  fillProfiles();
}
function fillProfiles() {
  const b = BR.find(x => x.id === $('#iBrowser').value); if (!b) return;
  $('#iProfile').innerHTML = b.profiles.map(p => `<option value="${esc(p.dir)}">${esc(p.name)}</option>`).join('');
  $('#iProfRow').classList.toggle('hidden', b.profiles.length < 2);
  const ext = $('#iWhat input[value=extensions]'); ext.disabled = b.kind === 'firefox'; if (b.kind === 'firefox') ext.checked = false;
  const st = $('#iWhat input[value=settings]'); st.disabled = b.kind === 'firefox'; if (b.kind === 'firefox') st.checked = false;
}
$('#iBrowser').onchange = fillProfiles;
function resText(k, r) {
  if (!r.ok) return `<span class="bad">Nem sikerült: ${esc(r.error)}</span>`;
  let t;
  if (k === 'settings') t = r.count ? 'Átvéve ✓' : 'Nincs mit átvenni';
  else if (!r.count && r.found) t = k === 'extensions' && r.failed === r.found ? '' : 'Már mind megvolt ✓';
  else if (!r.count && !r.found) t = r.locked ? '' : 'Nem volt mit átvenni';
  else t = `${r.count.toLocaleString('hu-HU')} átvéve ✓` + (r.found > r.count ? ` (${(r.found - r.count).toLocaleString('hu-HU')} már megvolt)` : '');
  if (r.skipped) t += ` · ${r.skipped} már megvolt`;
  const sep = () => (t ? ' · ' : '');
  if (r.locked && k === 'cookies') t += sep() + `<span class="soft">${r.locked.toLocaleString('hu-HU')} bejelentkezés a Chrome védelme alatt áll</span> <button class="btn primary sm" data-a="cookiecdp">Bejelentkezések áthozása</button>`;
  else if (r.locked) t += sep() + `<span class="soft">${r.locked.toLocaleString('hu-HU')} jelszót a Chrome védelme miatt az exportjával kell átvenni</span> <button class="btn primary sm" data-a="pwexp">Átvétel most</button>`;
  if (r.failed && k === 'extensions') t += sep() + `<span class="bad">${r.failed} nem települt${r.names && r.names.length ? ': ' + esc(r.names.join(', ')) : ''}</span>`;
  return t;
}
function showResult(res) {
  $('#iResult').classList.remove('hidden');
  $('#iRes').innerHTML = Object.entries(res).map(([k, r]) => `<div class="li"><span>${esc(WHAT[k] || k)}</span><small>${resText(k, r)}</small></div>`).join('') || '<div class="empty">Nem volt kiválasztva semmi.</div>';
}
$('#iRun').onclick = async () => {
  const what = $$('#iWhat input:checked').map(i => i.value);
  const b = $('#iRun'); b.disabled = true; b.textContent = 'Importálás…';
  try { showResult(await G('importRun', { browser: $('#iBrowser').value, profile: $('#iProfile').value, what })); }
  catch (e) { showResult({ hiba: { ok: false, error: String(e.message || e) } }); }
  b.disabled = false; b.textContent = 'Importálás';
  loaded.bookmarks = loaded.history = loaded.passwords = loaded.extensions = false;
};
glass.on('import-progress', m => { const b = $('#iRun'); if (b.disabled) b.textContent = m.startsWith('extensions:') ? 'Bővítmény: ' + m.slice(11) : (WHAT[m] || m) + '…'; });
/* a védett jelszavak átvétele a forrásböngésző saját exportjával */
const BRN = id => (BR.find(b => b.id === id) || {}).name || 'Chrome';
async function startPwExport() {
  const id = $('#iBrowser').value, name = BRN(id);
  const r = await G('importPwExport', { browser: id, profile: $('#iProfile').value });
  const box = $('#iPwExp'); box.classList.remove('hidden');
  box.innerHTML = `<h3>Jelszavak átvétele – ${esc(name)}</h3>
    <ol class="steps">
      <li>${r.opened ? `Megnyitottam a(z) ${esc(name)} jelszóbeállításait.` : `Nyisd meg a(z) ${esc(name)} böngészőt, és illeszd be a címsorba: <code>${esc(r.url)}</code> (már a vágólapon van).`}</li>
      <li>Kattints a <b>Jelszavak exportálása</b> gombra, erősítsd meg a Windows jelszavaddal / PIN-kóddal, majd mentsd el a fájlt (pl. a Letöltések mappába).</li>
      <li>A GlassBrowser magától átveszi, utána a CSV fájlt a Lomtárba teszi, hogy ne maradjon titkosítatlanul a gépen.</li>
    </ol>
    <div class="row"><div><small id="iPwState"><span class="spin"></span> Várom az exportált fájlt…</small></div><div style="display:flex;gap:8px"><button class="btn ghost sm" id="iPwPick">Kiválasztom kézzel</button><button class="btn ghost sm" id="iPwCancel">Mégse</button></div></div>`;
  $('#iPwPick').onclick = async () => { const res = await G('importFile'); if (res) { G('importPwExportStop'); box.classList.add('hidden'); showResult(res); loaded.passwords = false; } };
  $('#iPwCancel').onclick = () => { G('importPwExportStop'); box.classList.add('hidden'); };
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
$('#iRes').addEventListener('click', e => { if (e.target.closest('[data-a=pwexp]')) startPwExport(); });
$('#iRes').addEventListener('click', e => { if (e.target.closest('[data-a=cookiecdp]')) startCookieCdp(); });
let cookieRun = 0;
async function startCookieCdp() {
  const id = $('#iBrowser').value, name = BRN(id);
  const run = ++cookieRun;
  const box = $('#iCookie'); box.classList.remove('hidden');
  box.innerHTML = `<h3>Bejelentkezések áthozása &ndash; ${esc(name)}</h3>
    <p class="note">A GlassBrowser a(z) ${esc(name)} saját, biztonságos felületén olvassa ki a bejelentkezéseidet &ndash; a böngésző maga fejti vissza őket, semmihez nem nyúlunk erővel. A legbiztosabb, ha a(z) ${esc(name)} be van zárva (a tálcán is). Ez pár másodperc, de akár fél perc is lehet.</p>
    <div class="row"><div><small id="iCookState"><span class="spin"></span> Indítás…</small></div><button class="btn ghost sm" id="iCookCancel">Mégse</button></div>`;
  $('#iCookCancel').onclick = () => { cookieRun++; box.classList.add('hidden'); };
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  let r;
  try { r = await G('importCookiesCdp', { browser: id, profile: $('#iProfile').value }); }
  catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
  if (run !== cookieRun) return; // közben bezárta / újraindította
  const st = $('#iCookState');
  if (st && !r.ok) st.innerHTML = `<span class="bad">Nem sikerült: ${esc(r.error)}</span><br><span class="note">Tipp: zárd be teljesen a(z) ${esc(name)} böngészőt (a tálca értesítési területén is), majd nyomd meg újra. Ha így sem megy, az érintett oldalakon lépj be egyszer kézzel &ndash; a jelszót a GlassBrowser kitölti.</span>`;
}
glass.on('cookie-cdp', m => {
  const st = $('#iCookState'); if (!st) return;
  if (m.state === 'progress') st.innerHTML = `<span class="spin"></span> ${esc(m.text)}`;
  else if (m.state === 'done') {
    const n = m.count || 0, found = m.found || 0, raw = m.raw || 0, failed = m.failed || 0, db = m.db || 0;
    if (n > 0) {
      st.innerHTML = `<b>${n.toLocaleString('hu-HU')} bejelentkezés áthozva &#10003;</b> &ndash; az érintett oldalakon már be vagy jelentkezve.` + (found > n ? ` <span class="note">(${found.toLocaleString('hu-HU')} kiolvasva, ${failed} nem volt beállítható)</span>` : '');
      $$('#iRes [data-a=cookiecdp]').forEach(b => { const sp = b.previousElementSibling; if (sp) sp.textContent = 'áthozva'; b.style.display = 'none'; });
    } else {
      // 0 beállítva – diagnosztika, hogy lássuk, hol akadt el
      let tip;
      if (db === 0) tip = 'Nem találtam süti-adatbázist ennél a profilnál. Lehet, hogy másik profilt használsz &ndash; válaszd ki a helyes profilt fent, vagy a böngészőben nézd meg a brave://version (chrome://version) oldalon a „Profile Path"-ot.';
      else if (raw === 0) tip = 'A süti-adatbázis megvan, de a böngésző 0 sütit adott vissza. Győződj meg róla, hogy a forrásböngésző (pl. Brave) TELJESEN be van zárva &ndash; a tálca értesítési területén, a kis ▲ nyílnál is &ndash;, majd próbáld újra.';
      else tip = `A böngésző ${raw} sütit adott, de egyik sem volt beállítható (${failed} hiba).`;
      st.innerHTML = `<span class="bad">0 bejelentkezés áthozva</span><br><span class="note">Diagnosztika &ndash; lemez: ${db.toLocaleString('hu-HU')} bájt, kiolvasva: ${raw.toLocaleString('hu-HU')}, beállítva: ${n}, hibás: ${failed}. ${tip}</span>`;
    }
  }
  else if (m.state === 'error') st.innerHTML = `<span class="bad">Nem sikerült: ${esc(m.text)}</span>`;
});
glass.on('pw-export', m => {
  const box = $('#iPwExp'); if (!box || box.classList.contains('hidden')) return;
  if (m.state === 'done') {
    box.innerHTML = `<h3>Jelszavak átvéve ✓</h3><div class="row"><div><b>${m.count.toLocaleString('hu-HU')} új jelszó</b><small>${m.skipped ? m.skipped.toLocaleString('hu-HU') + ' már megvolt · ' : ''}a(z) ${esc(m.file)} fájlt a Lomtárba tettem</small></div><button class="btn ghost sm" id="iPwOk">Rendben</button></div>`;
    $('#iPwOk').onclick = () => box.classList.add('hidden');
    $$('#iRes [data-a=pwexp]').forEach(b => { const sp = b.previousElementSibling; if (sp) sp.textContent = 'átvéve az exporttal ✓'; b.style.display = 'none'; });
    loaded.passwords = false;
  } else if (m.state === 'timeout') { const st = $('#iPwState'); if (st) st.textContent = 'Nem érkezett fájl – válaszd ki kézzel, vagy kezdd újra.'; }
});
$('#iFile').onclick = async () => { const r = await G('importFile'); if (r) { showResult(r); loaded.bookmarks = loaded.passwords = false; } };

const LOAD = { theme: loadTheme, passwords: loadPasswords, import: loadImport, settings: defState, shield: loadShield, privacy: loadPerms, history: () => loadHistory(true), bookmarks: loadBookmarks, downloads: loadDownloads, extensions: loadExt, about: loadAbout, hub: loadHub };
(async () => {
  S = await G('settings');
  bindSettings();
  show(initial);
  setInterval(() => { if ($('section[data-sec="about"]').classList.contains('on')) G('update').then(paintUpd); }, 1500);
})();
