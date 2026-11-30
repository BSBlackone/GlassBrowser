'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let data = { shortcuts: [], top: [] };
function tick() {
  const d = new Date();
  $('#clock').textContent = d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
  const h = d.getHours();
  $('#greet').textContent = (h < 5 ? 'Jó éjszakát' : h < 10 ? 'Jó reggelt' : h < 18 ? 'Szép napot' : 'Szép estét') + ' · ' + d.toLocaleDateString('hu-HU', { weekday: 'long', month: 'long', day: 'numeric' });
}
tick(); setInterval(tick, 5000);
const origin = u => { try { return new URL(u).origin; } catch { return ''; } };
function tile(s, i, removable) {
  const a = document.createElement('a'); a.className = 'tile'; a.href = s.url; a.style.setProperty('--i', i); a.title = s.url;
  const letter = (s.title || origin(s.url).replace(/^https?:\/\/(www\.)?/, '') || '?')[0].toUpperCase();
  a.innerHTML = `<div class="fi"><img src="${esc(s.fav || origin(s.url) + "/favicon.ico")}" alt=""></div><span>${esc(s.title || origin(s.url).replace(/^https?:\/\//, ''))}</span>${removable ? '<button class="rm" title="Eltávolítás"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' : ''}`;
  a.querySelector('img').onerror = function () { const fi = this.parentElement; fi.classList.add('letter'); fi.textContent = letter; };
  const rm = a.querySelector('.rm');
  if (rm) rm.onclick = async e => { e.preventDefault(); e.stopPropagation(); data.shortcuts.splice(data.shortcuts.indexOf(s), 1); await glass.invoke('setSettings', { shortcuts: data.shortcuts }); render(); };
  return a;
}
function render() {
  const box = $('#tiles'); box.innerHTML = '';
  const seen = new Set();
  data.shortcuts.forEach((s, i) => { seen.add(origin(s.url)); box.appendChild(tile(s, i, true)); });
  // a gyakran látogatott oldalak kiegészítik a gyorslinkeket
  let i = data.shortcuts.length;
  for (const t of data.top) { if (i >= 11 || seen.has(origin(t.url))) continue; seen.add(origin(t.url)); box.appendChild(tile({ title: t.title && t.title.length < 22 ? t.title : '', url: origin(t.url) + '/', fav: t.fav }, i++, false)); }
  const add = document.createElement('button'); add.className = 'tile add'; add.style.setProperty('--i', i);
  add.innerHTML = '<div class="fi"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></div><span>Hozzáadás</span>';
  add.onclick = () => { $('#addModal').classList.remove('hidden'); $('#aUrl').value = ''; $('#aTitle').value = ''; $('#aTitle').focus(); };
  box.appendChild(add);
}
$('#aCancel').onclick = () => $('#addModal').classList.add('hidden');
$('#addForm').onsubmit = async e => {
  e.preventDefault();
  let url = $('#aUrl').value.trim(); if (!url) return;
  if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url;
  data.shortcuts.push({ title: $('#aTitle').value.trim(), url });
  await glass.invoke('setSettings', { shortcuts: data.shortcuts });
  $('#addModal').classList.add('hidden'); render();
};
$('#search').onsubmit = e => { e.preventDefault(); const q = $('#q').value.trim(); if (q) glass.invoke('open', { url: q }); };
// a keresőmező legyen egyből aktív (ne kelljen rákattintani) – betöltéskor és valahányszor a lap előtérbe kerül
function focusSearch() {
  if (!$('#addModal').classList.contains('hidden')) return; // ne lopjuk el a fókuszt nyitott modálnál
  const q = $('#q'); if (q) { try { q.focus({ preventScroll: true }); } catch { q.focus(); } }
}
window.addEventListener('focus', focusSearch);
document.addEventListener('visibilitychange', () => { if (!document.hidden) focusSearch(); });
function stats(n) {
  $('#sBlocked').textContent = n.toLocaleString('hu-HU');
  const sec = Math.round(n * 0.05); // ~50 ms / blokkolt kérés (a Brave is így becsül)
  $('#sTime').textContent = sec < 60 ? sec + ' mp' : sec < 3600 ? Math.round(sec / 60) + ' perc' : (sec / 3600).toFixed(1).replace('.', ',') + ' óra';
  const mb = n * 0.02; // ~20 KB / kérés
  $('#sData').textContent = mb < 1000 ? Math.round(mb) + ' MB' : (mb / 1024).toFixed(1).replace('.', ',') + ' GB';
}
(async () => {
  data = await glass.invoke('newtab');
  document.body.classList.toggle('no-fx', !data.effects);
  $('#q').placeholder = `Keresés: ${data.engine} vagy cím beírása`;
  render(); stats(data.blocked);
  focusSearch();
  // első indításkor: adatok átvétele a régi böngészőből
  if (data.offerImport) {
    $('#impOffer').classList.remove('hidden');
    if (data.offerImport.length) $('#ioSub').textContent = `Megtaláltam: ${data.offerImport.join(', ')}. Könyvjelzők, jelszavak, előzmények, bejelentkezések és bővítmények egy kattintással.`;
    $('#ioGo').onclick = () => { glass.invoke('setSettings', { importOffered: true }); location.href = 'glass://import'; };
    $('#ioX').onclick = () => { glass.invoke('setSettings', { importOffered: true }); $('#impOffer').remove(); };
  }
})();
