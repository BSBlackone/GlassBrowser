// GlassBrowser keret: fülek, címsor, javaslatok, könyvjelzők, letöltés-jelző, keresés
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ICON_GLOBE = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5Z"/></svg>';
const ICON_GLASS = '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6Z"/></svg>';

document.body.classList.toggle('mac', gb.platform === 'darwin');
document.body.classList.toggle('incog', gb.incognito);

let S = { tabs: [], active: null };
let settings = {};
const tabEls = new Map();

/* ---------- a keret magassága → az oldal helye ---------- */
const chrome = $('#chrome');
new ResizeObserver(() => gb.send('chrome-height', Math.round(chrome.getBoundingClientRect().height))).observe(chrome);

/* ---------- fülek ---------- */
function tabHtml() {
  return `<span class="t-ico"><i class="spin"></i><i class="t-zz"><svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg></i></span><span class="t-title"></span>
    <button class="t-audio" title="Némítás"><svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6L8 10Z"/><path class="w" d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/><path class="x" d="m17 10 4 4m0-4-4 4"/></svg></button>
    <button class="t-close" title="Bezárás (Ctrl+W)"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
}
function renderTab(t) {
  let el = tabEls.get(t.id);
  if (!el) {
    el = document.createElement('div'); el.className = 'tab'; el.dataset.id = t.id; el.innerHTML = tabHtml();
    el.addEventListener('pointerdown', e => onTabPointer(e, el));
    el.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } });
    el.addEventListener('contextmenu', e => { e.preventDefault(); gb.send('tab-menu', +el.dataset.id); });
    el.querySelector('.t-close').addEventListener('click', e => { e.stopPropagation(); closeTab(+el.dataset.id); });
    el.querySelector('.t-close').addEventListener('pointerdown', e => e.stopPropagation());
    el.querySelector('.t-audio').addEventListener('click', e => { e.stopPropagation(); gb.send('mute', +el.dataset.id); });
    el.querySelector('.t-audio').addEventListener('pointerdown', e => e.stopPropagation());
    tabEls.set(t.id, el);
  }
  el.classList.toggle('active', t.id === S.active);
  el.classList.toggle('loading', !!t.loading);
  el.classList.toggle('audible', !!t.audible);
  el.classList.toggle('muted', !!t.muted);
  el.classList.toggle('pinned', !!t.pinned);
  el.classList.toggle('sleeping', !!t.sleeping);
  el.title = t.title + (t.sleeping ? '\n💤 Alszik – nem használ memóriát. Kattints rá a felébresztéshez.' : '');
  const title = el.querySelector('.t-title'); if (title.textContent !== t.title) title.textContent = t.title;
  const ico = el.querySelector('.t-ico');
  const want = t.favicon ? 'f:' + t.favicon : t.internal ? 'glass' : 'globe';
  if (ico.dataset.k !== want) {
    ico.dataset.k = want;
    ico.querySelectorAll(':scope > img, :scope > svg').forEach(n => n.remove());
    if (t.favicon) { const img = new Image(); img.src = t.favicon; img.onerror = () => { img.replaceWith(Object.assign(document.createElement('span'), { innerHTML: ICON_GLOBE }).firstChild); }; ico.appendChild(img); }
    else ico.insertAdjacentHTML('beforeend', t.internal ? ICON_GLASS : ICON_GLOBE);
  }
  return el;
}
function renderTabs() {
  const row = $('#tabs');
  const ids = new Set(S.tabs.map(t => t.id));
  for (const [id, el] of tabEls) if (!ids.has(id) && !el.classList.contains('closing')) { el.remove(); tabEls.delete(id); }
  S.tabs.forEach((t, i) => {
    const el = renderTab(t);
    if (row.children[i] !== el) row.insertBefore(el, row.children[i] || null);
  });
  fitTabs();
}
function fitTabs() {
  const row = $('#tabs');
  const avail = $('#strip').clientWidth - (gb.platform === 'darwin' ? 72 : 190) - 140;
  const n = S.tabs.filter(t => !t.pinned).length, pins = S.tabs.length - n;
  const w = n ? Math.max(56, Math.min(230, (avail - pins * 43) / n - 3)) : 230;
  row.style.setProperty('--tw', w + 'px');
  for (const el of row.children) if (!el.classList.contains('pinned')) { el.style.flexBasis = w + 'px'; el.style.width = w + 'px'; }
  // amint a cím már nem férne el értelmesen, favikon(+×) nézetre váltunk, hogy semmi ne csússzon egymásra
  row.classList.toggle('narrow', w < 112);
}
addEventListener('resize', fitTabs);
function closeTab(id) {
  const el = tabEls.get(id);
  if (el && S.tabs.length > 1) { el.classList.add('closing'); setTimeout(() => { if (!S.tabs.some(t => t.id === id)) { el.remove(); tabEls.delete(id); } }, 260); }
  gb.send('close-tab', id);
}
$('#newTab').onclick = () => gb.send('new-tab');
$('#strip').addEventListener('dblclick', e => { if (e.target.closest('.tab, button')) return; if (gb.platform !== 'darwin') gb.send('win', 'max'); });

// húzással átrendezés; lefelé (vagy az ablakon kívülre) húzva a fül új ablakba kerül,
// egy másik ablak fülsávjára ejtve pedig oda költözik
function onTabPointer(e, el) {
  if (e.button !== 0) return;
  const id = +el.dataset.id;
  if (id !== S.active) gb.send('select', id);
  const row = $('#tabs'), startX = e.clientX, startY = e.clientY;
  const strip = $('#strip').getBoundingClientRect();
  let dragging = false, out = false, raf = null, ended = false;
  const els = [...row.children];
  const rects = els.map(x => x.getBoundingClientRect());
  const idx = els.indexOf(el);
  let target = idx;
  const resetOthers = () => els.forEach(x => { if (x !== el) x.style.transform = ''; });
  const move = ev => {
    const dx = ev.clientX - startX, dy = ev.clientY - startY;
    if (!dragging && Math.hypot(dx, dy) < 5) return;
    if (!dragging) { dragging = true; el.classList.add('dragging'); try { el.setPointerCapture(e.pointerId); } catch {} }
    // „kihúzva”: a fülsáv alá/fölé vagy az ablakon kívülre került a kurzor
    const isOut = ev.clientY > strip.bottom + 34 || ev.clientY < strip.top - 24 || ev.clientX < -16 || ev.clientX > innerWidth + 16;
    if (isOut !== out) {
      out = isOut;
      el.classList.toggle('detaching', out);
      document.body.classList.toggle('tab-detaching', out);
      if (out) gb.send('tab-drag-start', { id, gx: Math.round(startX), gy: Math.round(startY) });
      else gb.send('tab-drag-cancel');
    }
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (out) { el.style.transform = ''; target = idx; resetOthers(); return; }
      el.style.transform = `translateX(${dx}px)`;
      const cx = rects[idx].left + rects[idx].width / 2 + dx;
      target = idx;
      for (let i = 0; i < rects.length; i++) if (i !== idx && cx > rects[i].left && cx < rects[i].right) target = i;
      els.forEach((x, i) => {
        if (x === el) return;
        let shift = 0;
        if (idx < target && i > idx && i <= target) shift = -rects[idx].width - 3;
        if (idx > target && i < idx && i >= target) shift = rects[idx].width + 3;
        x.style.transform = shift ? `translateX(${shift}px)` : '';
      });
    });
  };
  const finish = (cancel) => {
    if (ended) return; ended = true;
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('keydown', key, true);
    el.removeEventListener('lostpointercapture', lost);
    cancelAnimationFrame(raf);
    els.forEach(x => { x.style.transition = 'none'; x.style.transform = ''; });
    el.classList.remove('dragging', 'detaching');
    document.body.classList.remove('tab-detaching');
    requestAnimationFrame(() => els.forEach(x => x.style.transition = ''));
    if (out) { gb.send(cancel ? 'tab-drag-cancel' : 'tab-drag-end', { id }); return; }
    if (dragging && !cancel && target !== idx) {
      const t = S.tabs.splice(idx, 1)[0]; S.tabs.splice(target, 0, t); renderTabs();
      gb.send('move', { id, to: target });
    }
  };
  const up = () => finish(false);
  const lost = () => setTimeout(() => finish(false), 0); // ha az egér elengedése elveszne (pl. ablakon kívül)
  const key = ev => { if (ev.key === 'Escape' && dragging) { ev.preventDefault(); finish(true); } };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('keydown', key, true);
  el.addEventListener('lostpointercapture', lost);
}
// egy másik ablakból ide húzott fül: hova kerülne (a fülek közepei alapján)
const liveTabEls = () => [...$('#tabs').children].filter(x => !x.classList.contains('closing'));
window.__gbDropIndex = x => {
  const els = liveTabEls();
  for (let i = 0; i < els.length; i++) { const r = els[i].getBoundingClientRect(); if (x < r.left + r.width / 2) return i; }
  return els.length;
};
const dropMark = Object.assign(document.createElement('div'), { className: 'drop-mark' });
gb.on('drop-hint', h => {
  const strip = $('#strip');
  if (!h) { strip.classList.remove('drop-target'); dropMark.remove(); return; }
  const els = liveTabEls(), i = window.__gbDropIndex(h.x), row = $('#tabsWrap'), rr = row.getBoundingClientRect();
  let left;
  if (!els.length) left = 0;
  else if (i < els.length) left = els[i].getBoundingClientRect().left - rr.left - 2;
  else left = els[els.length - 1].getBoundingClientRect().right - rr.left + 1;
  dropMark.style.left = Math.max(0, Math.min(rr.width - 3, left)) + 'px';
  if (!dropMark.isConnected) row.appendChild(dropMark);
  strip.classList.add('drop-target');
});

/* ---------- címsor ---------- */
const addr = $('#address'), omni = $('#omni');
let editing = false, sugg = { items: [], sel: -1, typed: '' }, suggSeq = 0;
const activeTab = () => S.tabs.find(t => t.id === S.active);
function renderToolbar() {
  const t = activeTab(); if (!t) return;
  $('#back').disabled = !t.canBack;
  $('#forward').disabled = !t.canForward;
  document.body.classList.toggle('loading', !!t.loading);
  if (!editing) addr.value = t.url;
  omni.dataset.sec = t.internal ? 'internal' : !t.url ? 'none' : t.secure ? 'secure' : t.secure === false ? 'insecure' : 'none';
  $('#star').classList.toggle('on', !!t.bookmarked);
  $('#star').style.display = t.internal || !t.url ? 'none' : '';
  const zp = $('#zoomPill'); zp.classList.toggle('hidden', Math.abs(t.zoom - 1) < .01); zp.textContent = Math.round(t.zoom * 100) + '%';
  const sh = $('#shield'); sh.classList.toggle('on', !!t.adblock && !t.internal);
  const c = $('#shieldCount'); c.textContent = t.blocked > 999 ? '999+' : t.blocked || ''; c.classList.toggle('has', t.blocked > 0);
  $('#ytBtn').classList.toggle('hidden', !/^https:\/\/(www\.|m\.)?youtube\.com\/(watch|shorts\/)/.test(t.rawUrl || ''));
}
addr.addEventListener('focus', () => { editing = true; omni.classList.add('focus'); requestAnimationFrame(() => addr.select()); });
addr.addEventListener('blur', () => {
  editing = false; omni.classList.remove('focus');
  setTimeout(() => { if (!editing) { closeSuggest(); renderToolbar(); } }, 120);
});
addr.addEventListener('input', () => { sugg.typed = addr.value; sugg.sel = -1; querySuggest(addr.value); });
addr.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!sugg.items.length) return;
    e.preventDefault();
    const n = sugg.items.length;
    sugg.sel = e.key === 'ArrowDown' ? (sugg.sel + 1 >= n ? -1 : sugg.sel + 1) : (sugg.sel - 1 < -1 ? n - 1 : sugg.sel - 1);
    addr.value = sugg.sel >= 0 ? sugg.items[sugg.sel].fill : sugg.typed;
    showSuggest();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const it = sugg.sel >= 0 ? sugg.items[sugg.sel] : null;
    go(it ? it.go : addr.value, e.altKey || e.ctrlKey && e.shiftKey);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    if (sugg.items.length) { closeSuggest(); addr.value = sugg.typed; }
    else { const t = activeTab(); addr.value = t ? t.url : ''; addr.select(); }
  } else if (e.key === 'Delete' && e.shiftKey && sugg.sel >= 0) {
    e.preventDefault();
  }
});
function go(input, newTab) {
  if (!String(input).trim()) return;
  closeSuggest();
  gb.send('navigate', { input, newTab });
  editing = false; addr.blur();
}
async function querySuggest(q) {
  const seq = ++suggSeq;
  if (!q.trim()) { closeSuggest(); return; }
  // azonnal a helyi találatok, aztán a keresőmotor javaslatai
  const r = await gb.invoke('suggest', q);
  if (seq !== suggSeq || !editing) return;
  build(q, r);
  // a keresőmotor javaslatai kicsit később jönnek (max. 1,5 mp)
  const remote = await gb.invoke('suggest-remote', q);
  if (seq !== suggSeq || !editing || !remote.length) return;
  r.remote = remote; build(q, r, true);
}
function build(q, r, keepSel) {
  const prevSel = sugg.sel;
  const items = [];
  const looksUrl = /^[^\s]+\.[a-z]{2,}(\/|$)/i.test(q) || /^[a-z]+:\/\//i.test(q);
  if (looksUrl) items.push({ kind: 'url', title: q, sub: 'Ugrás a címre', go: q, fill: q });
  else items.push({ kind: 'search', title: q, sub: `Keresés: ${r.engine}`, go: q, fill: q });
  for (const l of r.local) items.push({ kind: l.type, title: l.title || l.url, sub: l.url.replace(/^https?:\/\/(www\.)?/, ''), go: l.url, fill: l.url });
  for (const s of r.remote) if (s.toLowerCase() !== q.toLowerCase()) items.push({ kind: 'search', title: s, sub: '', go: s, fill: s });
  sugg.items = items.slice(0, 10); sugg.sel = keepSel && prevSel < sugg.items.length ? prevSel : -1;
  showSuggest();
}
function showSuggest() {
  const r = omni.getBoundingClientRect();
  gb.send('popup-update', { kind: 'suggest', data: { rect: { x: r.left, y: r.bottom + 6, w: r.width }, items: sugg.items, sel: sugg.sel } });
}
function closeSuggest() { if (sugg.items.length) { sugg.items = []; sugg.sel = -1; gb.send('popup-close', 'suggest'); } }
$('#back').onclick = () => gb.send('back');
$('#forward').onclick = () => gb.send('forward');
$('#reload').onclick = e => document.body.classList.contains('loading') ? gb.send('stop') : gb.send('reload', e.shiftKey);
$('#home').onclick = () => gb.send('home');
$('#star').onclick = () => gb.send('bookmark');
$('#zoomPill').onclick = () => gb.send('zoom', 0);
$('#site').onclick = () => { if (!editing) { const r = omni.getBoundingClientRect(); gb.send('popup', { kind: 'shield', data: { rect: { x: r.left, y: r.bottom + 6 } } }); } };
/* ---------- felugrók: pajzs, letöltések, menü ---------- */
function popupAt(btn, kind, right = true) {
  const r = btn.getBoundingClientRect();
  gb.send('popup', { kind, data: { rect: { x: r.left, y: r.bottom + 6, right: innerWidth - r.right, w: r.width } } });
}
let openKind = null;
for (const [id, kind] of [['#ytBtn', 'ytdl'], ['#shield', 'shield'], ['#dlBtn', 'downloads'], ['#menuBtn', 'menu']]) {
  $(id).addEventListener('click', () => {
    if (openKind === kind) { gb.send('popup-close', 'toggle'); openKind = null; return; }
    openKind = kind; popupAt($(id), kind);
  });
}
gb.on('popup-closed', ({ kind }) => { if (openKind === kind) setTimeout(() => { openKind = null; }, 150); if (kind === 'suggest') { sugg.items = []; sugg.sel = -1; } });

/* ---------- könyvjelzősáv ---------- */
let bookmarks = [], bmKey = null;
function renderBookmarks() {
  const bar = $('#bookmarks');
  // a más böngészőből átvett, nem a könyvjelzősávon lévő könyvjelzők csak a Könyvjelzők oldalon látszanak
  const onBar = bookmarks.filter(b => b.bar !== false).slice(0, 80);
  bar.classList.toggle('hidden', !settings.bookmarksBar || !onBar.length);
  // csak ha tényleg változott (korábban minden beállítás-változásnál – pl. a téma csúszkájának húzásakor
  // is – újraépült a sáv, és mind a 80 ikont újra lekérte)
  const key = JSON.stringify(onBar.map(b => [b.url, b.title]));
  if (key === bmKey) return;
  bmKey = key;
  bar.innerHTML = '';
  for (const b of onBar) {
    const a = document.createElement('button'); a.className = 'bm'; a.title = `${b.title}\n${b.url}`;
    let host = ''; try { host = new URL(b.url).origin; } catch {}
    a.innerHTML = `<img src="${esc(host)}/favicon.ico" alt=""><span>${esc(b.title || b.url)}</span>`;
    a.querySelector('img').onerror = function () { this.outerHTML = ICON_GLOBE; };
    a.onclick = e => gb.send(e.ctrlKey || e.metaKey ? 'open-url' : 'navigate', e.ctrlKey || e.metaKey ? { url: b.url, background: true } : { input: b.url });
    a.addEventListener('auxclick', e => { if (e.button === 1) gb.send('open-url', { url: b.url, background: true }); });
    bar.appendChild(a);
  }
}

/* ---------- keresés az oldalon ---------- */
const fb = $('#findbar'), fi = $('#findInput');
let findTimer = null;
function openFind() { fb.classList.remove('hidden'); fi.focus(); fi.select(); if (fi.value) gb.send('find-text', { text: fi.value }); }
function closeFind() { fb.classList.add('hidden'); gb.send('find-text', { text: '' }); gb.send('find-stop'); }
fi.addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(() => gb.send('find-text', { text: fi.value }), 90); });
fi.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); gb.send('find-text', { text: fi.value, forward: !e.shiftKey, next: true }); }
  if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
$('#findNext').onclick = () => gb.send('find-text', { text: fi.value, forward: true, next: true });
$('#findPrev').onclick = () => gb.send('find-text', { text: fi.value, forward: false, next: true });
$('#findClose').onclick = closeFind;
gb.on('find-open', openFind);
gb.on('find-next', ({ forward }) => { if (fb.classList.contains('hidden')) openFind(); else gb.send('find-text', { text: fi.value, forward, next: true }); });
gb.on('find-result', r => { $('#findCount').textContent = `${r.active || 0} / ${r.total || 0}`; fb.classList.toggle('miss', !!fi.value && !r.total); });

/* ---------- ablak ---------- */
document.querySelectorAll('[data-win]').forEach(b => b.onclick = () => gb.send('win', b.dataset.win));
gb.on('win-state', s => {
  document.body.classList.toggle('fullscreen', !!s.fullscreen);
  document.body.classList.toggle('html-fs', !!s.htmlFs);
  document.body.classList.toggle('maximized', !!s.maximized);
});

/* ---------- események a fő folyamatból ---------- */
gb.on('state', st => {
  const prevActive = S.active;
  S = st;
  // másik fülre váltáskor (pl. ideköltözött fül) a félbehagyott címsor-szerkesztés ne takarja el az új címet
  if (prevActive !== S.active && editing && document.activeElement === addr && !addr.value.trim()) addr.blur();
  renderTabs(); renderToolbar();
  if (prevActive !== S.active && !fb.classList.contains('hidden')) closeFind();
});
gb.on('tab', t => {
  const i = S.tabs.findIndex(x => x.id === t.id); if (i < 0) return;
  S.tabs[i] = t; renderTab(t);
  if (t.id === S.active) renderToolbar();
});
gb.on('focus-address', () => { addr.focus(); addr.select(); });
gb.on('settings', s => {
  const pinsChanged = JSON.stringify(s.extPinned) !== JSON.stringify(settings.extPinned);
  settings = s; document.body.classList.toggle('no-fx', !s.effects); renderBookmarks();
  if (pinsChanged) renderExt(); // a téma húzása közben ne számoljuk újra a bővítmény-gombokat
});
gb.on('bookmarks', b => { bookmarks = b; renderBookmarks(); });
gb.on('downloads', d => {
  const btn = $('#dlBtn');
  btn.classList.toggle('active', d.active > 0);
  btn.classList.toggle('indet', d.active > 0 && d.percent < 0);
  btn.style.setProperty('--p', Math.max(0, d.percent));
});
gb.on('download-started', () => { const b = $('#dlBtn'); b.classList.remove('bounce'); void b.offsetWidth; b.classList.add('bounce'); });
gb.on('update', u => $('#updDot').classList.toggle('hidden', !(u && (u.status === 'ready' || u.status === 'manual'))));
gb.on('notice', n => { const r = $('#menuBtn').getBoundingClientRect(); gb.send('popup', { kind: 'notice', data: { ...n, rect: { right: innerWidth - r.right, y: r.bottom + 6 } } }); });
/* ---------- bővítmények: kitűzött gombok + gyűjtő (puzzle) menü ---------- */
const EXT_P = 'persist:glass';
const BA = window.browserAction;
let extState = { actions: [], activeTabId: -1 };
function extPins() {
  const ids = extState.actions.map(a => a.id);
  const p = settings && settings.extPinned;
  return Array.isArray(p) ? p.filter(id => ids.includes(id)) : ids; // még nincs beállítva: mind kint van, mint eddig
}
function renderExt() {
  const box = $('#extPinned'); if (!box) return;
  const pins = extPins(), tab = extState.activeTabId > -1 ? extState.activeTabId : -1;
  // a sorrend a kitűzés sorrendje
  for (const el of [...box.children]) if (!pins.includes(el.id)) el.remove();
  pins.forEach((id, i) => {
    let el = box.querySelector(`[id="${CSS.escape(id)}"]`);
    if (!el) { el = document.createElement('button', { is: 'browser-action' }); el.id = id; el.className = 'action'; el.partition = EXT_P; el.alignment = 'bottom left'; }
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    if (el.tab !== tab) el.tab = tab; else if (el.update) el.update();
  });
  $('#extBtn').classList.toggle('hidden', !extState.actions.length);
  requestAnimationFrame(fitExt);
}
// szűk helyen a fölös kitűzött bővítmény-ikonok a puzzle (gyűjtő) menübe kerülnek,
// hogy soha ne lógjanak a letöltés/menü gombok mögé vagy a képernyőn kívülre
function fitExt() {
  const box = $('#extPinned'), tb = $('#toolbar'); if (!box || !tb) return;
  const kids = [...box.children];
  kids.forEach(el => { el.style.display = ''; });
  let hidden = false;
  for (let i = kids.length - 1; i >= 0 && tb.scrollWidth > tb.clientWidth + 1; i--) { kids[i].style.display = 'none'; hidden = true; }
  // ha bármit elrejtettünk, a puzzle gomb mindenképp látszik (ott érhető el a többi)
  if (hidden || extState.actions.length) $('#extBtn').classList.remove('hidden');
}
addEventListener('resize', fitExt);
if (BA && !gb.overlay) {
  BA.addEventListener('update', st => { extState = st || extState; renderExt(); });
  BA.addObserver(EXT_P);
  BA.getState(EXT_P).catch(() => {});
}
gb.on('extensions-changed', () => { if (BA) BA.getState(EXT_P).catch(() => {}); });
$('#extBtn').addEventListener('click', () => {
  if (openKind === 'ext') { gb.send('popup-close', 'toggle'); openKind = null; return; }
  openKind = 'ext';
  const r = $('#extBtn').getBoundingClientRect();
  gb.send('popup', { kind: 'ext', data: { rect: { x: r.left, y: r.bottom + 6, right: innerWidth - r.right, w: r.width }, actions: extState.actions.map(a => ({ id: a.id, title: a.title || '' })), pinned: extPins() } });
});
gb.on('ext-activate', ({ id }) => {
  // a menüből indított bővítmény: a felugró ablaka a kitűzött gombja vagy a gyűjtő gomb alatt nyílik
  const anchor = $(`#extPinned [id="${CSS.escape(id)}"]`) || $('#extBtn');
  const r = anchor.getBoundingClientRect();
  BA.activate(EXT_P, { eventType: 'click', extensionId: id, tabId: extState.activeTabId, alignment: 'bottom left', anchorRect: { x: r.left, y: r.top, width: r.width, height: r.height } });
});

(async () => {
  const st = await gb.invoke('state');
  if (st) { S = st; renderTabs(); renderToolbar(); }
  settings = await gb.invoke('settings'); document.body.classList.toggle('no-fx', !settings.effects); renderExt();
  bookmarks = await gb.invoke('bookmarks'); renderBookmarks();
  const u = await gb.invoke('update'); $('#updDot').classList.toggle('hidden', !(u && (u.status === 'ready' || u.status === 'manual')));
})();
