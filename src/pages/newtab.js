'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let data = { shortcuts: [], top: [], hidden: [] };
function tick() {
  const d = new Date();
  $('#clock').textContent = d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
  const h = d.getHours();
  $('#greet').textContent = (h < 5 ? 'Jó éjszakát' : h < 10 ? 'Jó reggelt' : h < 18 ? 'Szép napot' : 'Szép estét') + ' · ' + d.toLocaleDateString('hu-HU', { weekday: 'long', month: 'long', day: 'numeric' });
}
tick(); setInterval(tick, 5000);
const origin = u => { try { return new URL(u).origin; } catch { return ''; } };
const norm = u => { u = (u || '').trim(); return u && !/^[a-z]+:\/\//i.test(u) ? 'https://' + u : u; };
const saveShortcuts = () => glass.invoke('setSettings', { shortcuts: data.shortcuts });
const saveHidden = () => glass.invoke('setSettings', { hiddenTop: data.hidden });

// minden csempe szerkeszthető / törölhető; a gyorslinkek átrendezhetők (fogd és vidd)
function tile(s, i, kind) {
  // kind: 'shortcut' = mentett gyorslink (szerkeszthető, törölhető, húzható)
  //       'top'      = gyakran látogatott (szerkesztéskor gyorslinkké válik, törléskor elrejtjük)
  const a = document.createElement('a'); a.className = 'tile'; a.href = s.url; a.style.setProperty('--i', i); a.title = s.url;
  const letter = (s.title || origin(s.url).replace(/^https?:\/\/(www\.)?/, '') || '?')[0].toUpperCase();
  a.innerHTML = `<div class="fi"><img src="${esc(s.fav || origin(s.url) + "/favicon.ico")}" alt=""></div><span>${esc(s.title || origin(s.url).replace(/^https?:\/\//, ''))}</span>`
    + `<button class="te" title="Szerkesztés"><svg viewBox="0 0 24 24"><path d="M4 20h4L18 8l-4-4L4 14Z"/></svg></button>`
    + `<button class="rm" title="Törlés"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
  a.querySelector('img').onerror = function () { const fi = this.parentElement; fi.classList.add('letter'); fi.textContent = letter; };
  a.querySelector('.te').onclick = e => { e.preventDefault(); e.stopPropagation(); openEditor(s, kind); };
  a.querySelector('.rm').onclick = e => { e.preventDefault(); e.stopPropagation(); removeTile(s, kind); };
  a.oncontextmenu = e => { e.preventDefault(); showMenu(e.clientX, e.clientY, s, kind); };
  // hosszú nyomás (érintés) → menü
  let lp; a.addEventListener('touchstart', e => { lp = setTimeout(() => { const t = e.touches[0]; showMenu(t.clientX, t.clientY, s, kind); }, 500); }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach(ev => a.addEventListener(ev, () => clearTimeout(lp), { passive: true }));
  if (kind === 'shortcut') enableDrag(a, s); else a.draggable = false;
  return a;
}
function removeTile(s, kind) {
  if (kind === 'shortcut') { const j = data.shortcuts.indexOf(s); if (j >= 0) data.shortcuts.splice(j, 1); saveShortcuts(); }
  else { const o = origin(s.url); if (o && !data.hidden.includes(o)) data.hidden.push(o); saveHidden(); }
  render();
}
function render() {
  const box = $('#tiles'); box.innerHTML = '';
  const seen = new Set();
  data.shortcuts.forEach((s, i) => { seen.add(origin(s.url)); box.appendChild(tile(s, i, 'shortcut')); });
  // a gyakran látogatott oldalak kiegészítik a gyorslinkeket (az elrejtetteket kihagyva)
  let i = data.shortcuts.length;
  for (const t of data.top) { const o = origin(t.url); if (i >= 11 || seen.has(o) || data.hidden.includes(o)) continue; seen.add(o); box.appendChild(tile({ title: t.title && t.title.length < 22 ? t.title : '', url: o + '/', fav: t.fav }, i++, 'top')); }
  const add = document.createElement('button'); add.className = 'tile add'; add.style.setProperty('--i', i);
  add.innerHTML = '<div class="fi"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></div><span>Hozzáadás</span>';
  add.onclick = () => openEditor(null, 'add');
  box.appendChild(add);
}

// ---- fogd és vidd átrendezés (csak gyorslinkek) ----
let dragSrc = null;
function enableDrag(a, s) {
  a.draggable = true;
  a.addEventListener('dragstart', e => { dragSrc = s; a.classList.add('dragging'); try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.url); } catch {} });
  a.addEventListener('dragend', () => { dragSrc = null; a.classList.remove('dragging'); document.querySelectorAll('.tile.over').forEach(t => t.classList.remove('over')); });
  a.addEventListener('dragover', e => { if (dragSrc && dragSrc !== s) { e.preventDefault(); a.classList.add('over'); } });
  a.addEventListener('dragleave', () => a.classList.remove('over'));
  a.addEventListener('drop', async e => {
    e.preventDefault(); a.classList.remove('over');
    if (!dragSrc || dragSrc === s) return;
    const from = data.shortcuts.indexOf(dragSrc), to = data.shortcuts.indexOf(s);
    if (from < 0 || to < 0) return;
    data.shortcuts.splice(from, 1); data.shortcuts.splice(to, 0, dragSrc);
    await saveShortcuts(); render();
  });
}

// ---- jobb klikk / hosszú nyomás menü ----
function showMenu(x, y, s, kind) {
  hideMenu();
  const m = document.createElement('div'); m.className = 'tile-menu glass'; m.id = 'tileMenu';
  m.innerHTML = `<button data-a="edit"><svg viewBox="0 0 24 24"><path d="M4 20h4L18 8l-4-4L4 14Z"/></svg>Szerkesztés</button><button data-a="del"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>Törlés</button>`;
  m.querySelector('[data-a="edit"]').onclick = () => { hideMenu(); openEditor(s, kind); };
  m.querySelector('[data-a="del"]').onclick = () => { hideMenu(); removeTile(s, kind); };
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
}
function hideMenu() { const m = $('#tileMenu'); if (m) m.remove(); }
document.addEventListener('click', hideMenu);
document.addEventListener('scroll', hideMenu, true);

// ---- szerkesztő / hozzáadó modál ----
let editTarget = null; // { kind, ref } vagy null (hozzáadás)
function openEditor(s, kind) {
  editTarget = s ? { kind, ref: s } : null;
  $('#aHead').textContent = s ? 'Gyorslink szerkesztése' : 'Gyorslink hozzáadása';
  $('#aTitle').value = s ? (s.title || '') : '';
  $('#aUrl').value = s ? (s.url || '') : '';
  $('#aIcon').value = s ? (s.fav || '') : '';
  $('#addModal').classList.remove('hidden');
  $('#aTitle').focus();
}
$('#aCancel').onclick = () => { $('#addModal').classList.add('hidden'); editTarget = null; };
$('#addForm').onsubmit = async e => {
  e.preventDefault();
  const url = norm($('#aUrl').value); if (!url) return;
  const title = $('#aTitle').value.trim(), fav = norm($('#aIcon').value);
  if (editTarget && editTarget.kind === 'shortcut') {
    Object.assign(editTarget.ref, { title, url }); editTarget.ref.fav = fav || undefined;
    await saveShortcuts();
  } else {
    // új gyorslink (vagy egy „gyakran látogatott” csempe szerkesztése → gyorslinkké alakul)
    if (editTarget && editTarget.kind === 'top') { const o = origin(editTarget.ref.url); if (o && !data.hidden.includes(o)) { data.hidden.push(o); saveHidden(); } }
    data.shortcuts.push({ title, url, ...(fav ? { fav } : {}) });
    await saveShortcuts();
  }
  $('#addModal').classList.add('hidden'); editTarget = null; render();
};
$('#search').onsubmit = e => { e.preventDefault(); const q = $('#q').value.trim(); if (q) glass.invoke('open', { url: q }); };
function stats(n) {
  $('#sBlocked').textContent = n.toLocaleString('hu-HU');
  const sec = Math.round(n * 0.05); // ~50 ms / blokkolt kérés (a Brave is így becsül)
  $('#sTime').textContent = sec < 60 ? sec + ' mp' : sec < 3600 ? Math.round(sec / 60) + ' perc' : (sec / 3600).toFixed(1).replace('.', ',') + ' óra';
  const mb = n * 0.02; // ~20 KB / kérés
  $('#sData').textContent = mb < 1000 ? Math.round(mb) + ' MB' : (mb / 1024).toFixed(1).replace('.', ',') + ' GB';
}
(async () => {
  data = await glass.invoke('newtab');
  if (!Array.isArray(data.hidden)) data.hidden = [];
  document.body.classList.toggle('no-fx', !data.effects);
  $('#q').placeholder = `Keresés: ${data.engine} vagy cím beírása`;
  render(); stats(data.blocked);
  // első indításkor: adatok átvétele a régi böngészőből
  if (data.offerImport) {
    $('#impOffer').classList.remove('hidden');
    if (data.offerImport.length) $('#ioSub').textContent = `Megtaláltam: ${data.offerImport.join(', ')}. Könyvjelzők, jelszavak, előzmények, bejelentkezések és bővítmények egy kattintással.`;
    $('#ioGo').onclick = () => { glass.invoke('setSettings', { importOffered: true }); location.href = 'glass://import'; };
    $('#ioX').onclick = () => { glass.invoke('setSettings', { importOffered: true }); $('#impOffer').remove(); };
  }
})();
