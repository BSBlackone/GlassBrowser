// Jelszókezelő: titkosítva tárolt bejelentkezések (a rendszer kulcstartójával: Windowson DPAPI, macOS-en Keychain),
// automatikus kitöltés és mentés felajánlása, CSV import/export
'use strict';
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

let list = null; // [{ id, origin, signon, user, pass, t, used }]
let never = null; // originek, ahol ne ajánljuk fel a mentést
const file = () => path.join(app.getPath('userData'), 'logins.dat');

function canEncrypt() { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } }
function load() {
  if (list) return;
  list = []; never = [];
  try {
    const raw = fs.readFileSync(file());
    const txt = raw.slice(0, 4).toString() === 'PLN1' ? raw.slice(4).toString('utf8') : safeStorage.decryptString(raw);
    const j = JSON.parse(txt);
    list = Array.isArray(j.logins) ? j.logins : [];
    never = Array.isArray(j.never) ? j.never : [];
  } catch {}
}
let timer = null;
function save() {
  clearTimeout(timer);
  timer = setTimeout(flush, 300);
}
function flush() {
  clearTimeout(timer); timer = null;
  if (!list) return;
  const txt = JSON.stringify({ v: 1, logins: list, never });
  // ha a rendszer titkosítása nem érhető el (pl. Linux kulcstartó nélkül), jelölt sima szöveg
  const buf = canEncrypt() ? safeStorage.encryptString(txt) : Buffer.concat([Buffer.from('PLN1'), Buffer.from(txt, 'utf8')]);
  try { const tmp = file() + '.tmp'; fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file()); } catch (e) { console.error('jelszavak mentése', e.message); }
}

function originOf(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin : ''; } catch { return ''; } }
function site(o) { try { return new URL(o).hostname.replace(/^www\./, ''); } catch { return ''; } }
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// az adott oldalhoz tartozó bejelentkezések: pontos origin, vagy ugyanaz a webhely (aldomain, http→https)
function match(url) {
  load();
  const o = originOf(url); if (!o) return [];
  const h = site(o);
  const exact = list.filter(l => l.origin === o);
  const same = list.filter(l => l.origin !== o && (site(l.origin) === h || h.endsWith('.' + site(l.origin)) || site(l.origin).endsWith('.' + h)));
  // exact: pontosan ez az origin (séma + gazdagép + port) – csak ilyet töltünk ki magától, kérdés nélkül;
  // a webhely más aldomainjére / http változatára mentett fiókot csak a felhasználó választhatja ki
  return [...exact, ...same].map(l => ({ id: l.id, user: l.user, pass: l.pass, origin: l.origin, exact: l.origin === o }));
}
function add({ origin, user, pass, signon }, merge = true) {
  load();
  origin = originOf(origin); if (!origin || !pass) return null;
  user = String(user || '');
  const ex = list.find(l => l.origin === origin && l.user === user);
  if (ex) { if (merge) { ex.pass = String(pass); ex.t = Date.now(); } save(); return ex; }
  const l = { id: newId(), origin, signon: signon || '', user, pass: String(pass), t: Date.now(), used: 0 };
  list.push(l); save(); return l;
}
// a kitöltés után: ha új vagy megváltozott jelszó, akkor ajánljuk fel a mentést
function offerState(url, user, pass) {
  load();
  const o = originOf(url); if (!o || !pass) return 'skip';
  if (never.includes(o)) return 'skip';
  const ex = list.find(l => l.origin === o && l.user === (user || ''));
  if (!ex) return 'new';
  return ex.pass === pass ? 'skip' : 'update';
}
function neverFor(url) { load(); const o = originOf(url); if (o && !never.includes(o)) { never.push(o); save(); } }
function touch(id) { load(); const l = list.find(x => x.id === id); if (l) { l.used = Date.now(); save(); } }
function remove(id) { load(); list = list.filter(l => l.id !== id); save(); }
function update(id, patch) { load(); const l = list.find(x => x.id === id); if (!l) return; if (typeof patch.user === 'string') l.user = patch.user; if (typeof patch.pass === 'string' && patch.pass) l.pass = patch.pass; l.t = Date.now(); save(); }
// a beállítások oldal listája (a jelszavak nélkül, azok csak kérésre)
function all() { load(); return list.map(l => ({ id: l.id, origin: l.origin, site: site(l.origin), user: l.user, t: l.t })).sort((a, b) => a.site.localeCompare(b.site)); }
function reveal(id) { load(); const l = list.find(x => x.id === id); return l ? l.pass : ''; }
function clearNever() { load(); never = []; save(); }

/* ---------- CSV (Chrome / Edge / Brave / Firefox / Bitwarden / 1Password exportok) ---------- */
function parseCsv(txt) {
  const rows = []; let row = [], cur = '', q = false;
  txt = txt.replace(/^﻿/, '');
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) {
      if (c === '"') { if (txt[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x));
}
function importCsv(txt) {
  const rows = parseCsv(txt); if (rows.length < 2) return { added: 0, skipped: 0 };
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = (...names) => head.findIndex(h => names.includes(h));
  const iu = col('url', 'login_uri', 'website', 'web site', 'origin', 'hostname'), iuser = col('username', 'login_username', 'user', 'email', 'login'), ipass = col('password', 'login_password');
  if (iu < 0 || ipass < 0) throw new Error('Ismeretlen CSV formátum (url / username / password oszlopok kellenek)');
  let added = 0, skipped = 0;
  for (const r of rows.slice(1)) {
    let u = (r[iu] || '').trim(); if (u && !/^[a-z]+:\/\//i.test(u)) u = 'https://' + u;
    const before = list ? list.length : 0;
    const l = add({ origin: u, user: iuser >= 0 ? r[iuser] : '', pass: r[ipass] }, false);
    if (l && list.length > before) added++; else skipped++;
  }
  flush();
  return { added, skipped };
}
function exportCsv() {
  load();
  const e = s => /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  return 'name,url,username,password\n' + list.map(l => [site(l.origin), l.origin + '/', l.user, l.pass].map(x => e(String(x || ''))).join(',')).join('\n') + '\n';
}

module.exports = { match, add, offerState, neverFor, touch, remove, update, all, reveal, clearNever, importCsv, exportCsv, flush, count: () => { load(); return list.length; }, encrypted: canEncrypt };
