// Adatok átvétele más böngészőkből: Chrome, Brave, Edge, Opera (GX), Vivaldi, Chromium, Arc, Yandex és Firefox.
// Könyvjelzők, előzmények, jelszavak, sütik (a bejelentkezések megmaradnak), bővítmények, kereső és indítási beállítás.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
const HOME = os.homedir();
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
const MACSUP = path.join(HOME, 'Library', 'Application Support');
const CONF = path.join(HOME, '.config');

// [azonosító, név, Windows mappa, macOS mappa, Linux mappa, macOS kulcstartó név]
const CHROMIUM = [
  ['chrome', 'Google Chrome', path.join(LOCAL, 'Google', 'Chrome', 'User Data'), path.join(MACSUP, 'Google', 'Chrome'), path.join(CONF, 'google-chrome'), 'Chrome'],
  ['brave', 'Brave', path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data'), path.join(MACSUP, 'BraveSoftware', 'Brave-Browser'), path.join(CONF, 'BraveSoftware', 'Brave-Browser'), 'Brave'],
  ['edge', 'Microsoft Edge', path.join(LOCAL, 'Microsoft', 'Edge', 'User Data'), path.join(MACSUP, 'Microsoft Edge'), path.join(CONF, 'microsoft-edge'), 'Microsoft Edge'],
  ['opera', 'Opera', path.join(ROAMING, 'Opera Software', 'Opera Stable'), path.join(MACSUP, 'com.operasoftware.Opera'), path.join(CONF, 'opera'), 'Opera'],
  ['operagx', 'Opera GX', path.join(ROAMING, 'Opera Software', 'Opera GX Stable'), path.join(MACSUP, 'com.operasoftware.OperaGX'), null, 'Opera'],
  ['vivaldi', 'Vivaldi', path.join(LOCAL, 'Vivaldi', 'User Data'), path.join(MACSUP, 'Vivaldi'), path.join(CONF, 'vivaldi'), 'Vivaldi'],
  ['arc', 'Arc', path.join(LOCAL, 'Packages', 'TheBrowserCompany.Arc_ttt1ap7aakyb4', 'LocalCache', 'Local', 'Arc', 'User Data'), path.join(MACSUP, 'Arc', 'User Data'), null, 'Arc'],
  ['yandex', 'Yandex', path.join(LOCAL, 'Yandex', 'YandexBrowser', 'User Data'), path.join(MACSUP, 'Yandex', 'YandexBrowser'), null, 'Yandex'],
  ['chromium', 'Chromium', path.join(LOCAL, 'Chromium', 'User Data'), path.join(MACSUP, 'Chromium'), path.join(CONF, 'chromium'), 'Chromium'],
];
const FIREFOX = [
  ['firefox', 'Mozilla Firefox', path.join(ROAMING, 'Mozilla', 'Firefox'), path.join(MACSUP, 'Firefox'), path.join(HOME, '.mozilla', 'firefox')],
  ['zen', 'Zen', path.join(ROAMING, 'zen'), path.join(MACSUP, 'zen'), path.join(HOME, '.zen')],
  ['librewolf', 'LibreWolf', path.join(ROAMING, 'librewolf'), path.join(MACSUP, 'librewolf'), path.join(HOME, '.librewolf')],
  ['waterfox', 'Waterfox', path.join(ROAMING, 'Waterfox'), path.join(MACSUP, 'Waterfox'), path.join(HOME, '.waterfox')],
];
const pick = r => WIN ? r[2] : MAC ? r[3] : r[4];
const exists = p => { try { return !!p && fs.existsSync(p); } catch { return false; } };
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

/* ---------- felismerés ---------- */
function detect() {
  const out = [];
  for (const r of CHROMIUM) {
    const root = pick(r); if (!exists(root)) continue;
    const ls = readJson(path.join(root, 'Local State'));
    const cache = ls && ls.profile && ls.profile.info_cache || {};
    let profiles = Object.keys(cache).filter(d => exists(path.join(root, d))).map(d => ({ dir: d, name: cache[d].name || d }));
    if (!profiles.length && exists(path.join(root, 'Preferences'))) profiles = [{ dir: '', name: 'Alapértelmezett' }];
    if (!profiles.length && exists(path.join(root, 'Default'))) profiles = [{ dir: 'Default', name: 'Alapértelmezett' }];
    profiles.sort((a, b) => (a.dir === 'Default' ? -1 : 0) - (b.dir === 'Default' ? -1 : 0));
    if (profiles.length) out.push({ id: r[0], name: r[1], kind: 'chromium', profiles });
  }
  for (const r of FIREFOX) {
    const root = pick(r); if (!exists(root)) continue;
    const profiles = firefoxProfiles(root);
    if (profiles.length) out.push({ id: r[0], name: r[1], kind: 'firefox', profiles });
  }
  return out;
}
function firefoxProfiles(root) {
  let ini = ''; try { ini = fs.readFileSync(path.join(root, 'profiles.ini'), 'utf8'); } catch { return []; }
  const secs = []; let cur = null;
  for (const line of ini.split(/\r?\n/)) {
    const m = line.match(/^\[(.+)\]$/); if (m) { cur = { _: m[1] }; secs.push(cur); continue; }
    const kv = line.match(/^([^=]+)=(.*)$/); if (kv && cur) cur[kv[1].trim()] = kv[2].trim();
  }
  const installDefault = (secs.find(s => /^Install/.test(s._) && s.Default) || {}).Default;
  const list = secs.filter(s => /^Profile/.test(s._) && s.Path).map(s => {
    const dir = s.IsRelative === '0' ? s.Path : path.join(root, s.Path);
    return { dir, name: s.Name || s.Path, def: s.Path === installDefault || s.Default === '1' };
  }).filter(p => exists(path.join(p.dir, 'places.sqlite')));
  list.sort((a, b) => (b.def ? 1 : 0) - (a.def ? 1 : 0));
  return list.map(p => ({ dir: p.dir, name: p.name + (p.def ? ' (alapértelmezett)' : '') }));
}

/* ---------- SQLite: a futó böngésző zárolja a fájlt, ezért másolatot olvasunk ---------- */
let tmpRoot = null;
function sqliteCopy(file, who) {
  if (!exists(file)) return null;
  tmpRoot = tmpRoot || fs.mkdtempSync(path.join(os.tmpdir(), 'gb-import-'));
  const dst = path.join(tmpRoot, crypto.randomBytes(6).toString('hex') + '.db');
  try { fs.copyFileSync(file, dst); } catch (e) {
    if (/EBUSY|EPERM|EACCES/.test(e.code || e.message)) throw new Error(`a(z) ${who} zárolja a fájlt – zárd be a(z) ${who} böngészőt, és próbáld újra`);
    throw e;
  }
  for (const ext of ['-wal', '-journal']) if (exists(file + ext)) try { fs.copyFileSync(file + ext, dst + ext); } catch {}
  const { DatabaseSync } = require('node:sqlite');
  return new DatabaseSync(dst);
}
// a Chromium időbélyegei túl nagyok a JS számokhoz: BigInt-ként olvassuk, majd számmá alakítjuk
function q(db, sql, one) {
  const st = db.prepare(sql); st.setReadBigInts(true);
  const fix = r => { if (!r) return r; for (const k in r) if (typeof r[k] === 'bigint') r[k] = Number(r[k]); return r; };
  return one ? fix(st.get()) : st.all().map(fix);
}
function cleanup() { if (tmpRoot) { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {} tmpRoot = null; } }

/* ---------- Chromium titkosítás ---------- */
function dpapi(b64) {
  const ps = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String('${b64}'); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))`;
  return Buffer.from(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 20000 }).toString().trim(), 'base64');
}
function chromiumKey(root, keychain) {
  try {
    if (WIN) {
      const ls = readJson(path.join(root, 'Local State'));
      const enc = ls && ls.os_crypt && ls.os_crypt.encrypted_key; if (!enc) return null;
      const raw = Buffer.from(enc, 'base64');
      if (raw.slice(0, 5).toString() !== 'DPAPI') return null;
      return { gcm: dpapi(raw.slice(5).toString('base64')) };
    }
    if (MAC) {
      const pw = execFileSync('security', ['find-generic-password', '-w', '-s', `${keychain} Safe Storage`], { timeout: 60000 }).toString().trim();
      return { cbc: crypto.pbkdf2Sync(pw, 'saltysalt', 1003, 16, 'sha1') };
    }
    return { cbc: crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1') };
  } catch (e) { console.warn('kulcs', e.message); return null; }
}
// null: nem visszafejthető (pl. a Chrome 127+ „app-bound” v20 titkosítása)
function decrypt(buf, key) {
  if (!buf || !buf.length) return '';
  buf = Buffer.from(buf);
  const pre = buf.slice(0, 3).toString();
  try {
    if ((pre === 'v10' || pre === 'v11') && key && key.gcm) {
      const iv = buf.slice(3, 15), tag = buf.slice(-16), data = buf.slice(15, -16);
      const d = crypto.createDecipheriv('aes-256-gcm', key.gcm, iv); d.setAuthTag(tag);
      return Buffer.concat([d.update(data), d.final()]);
    }
    if ((pre === 'v10' || pre === 'v11') && key && key.cbc) {
      const d = crypto.createDecipheriv('aes-128-cbc', key.cbc, Buffer.alloc(16, 0x20));
      return Buffer.concat([d.update(buf.slice(3)), d.final()]);
    }
  } catch {}
  return null;
}

/* ---------- Chromium: egyes adatok ---------- */
function chromiumBookmarks(dir) {
  const j = readJson(path.join(dir, 'Bookmarks')); if (!j || !j.roots) throw new Error('nincs könyvjelző');
  const out = [];
  const walk = (n, folder, bar) => {
    if (!n) return;
    if (n.type === 'url' && /^https?:/i.test(n.url || '')) out.push({ url: n.url, title: n.name || n.url, folder, bar });
    for (const c of n.children || []) walk(c, n.type === 'folder' && !n.__root ? (folder ? folder + ' / ' : '') + n.name : folder, bar);
  };
  for (const [k, r] of Object.entries(j.roots)) { if (r && typeof r === 'object') { r.__root = true; walk(r, '', k === 'bookmark_bar'); } }
  return out;
}
const WEBKIT = 11644473600; // másodperc 1601 és 1970 között
function chromiumHistory(dir, who) {
  const db = sqliteCopy(path.join(dir, 'History'), who); if (!db) throw new Error('nincs előzmény');
  try {
    return q(db, 'SELECT url, title, visit_count, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT 15000')
      .filter(r => /^https?:/i.test(r.url)).map(r => ({ url: r.url, title: r.title || '', n: Number(r.visit_count) || 1, t: Math.round(Number(r.last_visit_time) / 1000 - WEBKIT * 1000) }));
  } finally { db.close(); }
}
function chromiumPasswords(dir, key, who) {
  const out = []; let locked = 0;
  for (const f of ['Login Data', 'Login Data For Account']) {
    const db = sqliteCopy(path.join(dir, f), who); if (!db) continue;
    try {
      for (const r of q(db, 'SELECT origin_url, signon_realm, username_value, password_value FROM logins WHERE blacklisted_by_user = 0')) {
        const p = decrypt(r.password_value, key);
        if (p === null) { locked++; continue; }
        const pass = p.toString('utf8'); if (!pass) continue;
        out.push({ origin: r.origin_url || r.signon_realm, user: r.username_value || '', pass, signon: r.signon_realm });
      }
    } finally { db.close(); }
  }
  return { list: out, locked };
}
function chromiumCookies(dir, key, who) {
  const f = exists(path.join(dir, 'Network', 'Cookies')) ? path.join(dir, 'Network', 'Cookies') : path.join(dir, 'Cookies');
  const db = sqliteCopy(f, who); if (!db) throw new Error('nincs süti');
  const out = []; let locked = 0;
  try {
    let ver = 0; try { ver = +q(db, "SELECT value FROM meta WHERE key = 'version'", true).value; } catch {}
    const now = Date.now() / 1000;
    for (const r of q(db, 'SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, samesite FROM cookies')) {
      const exp = Number(r.expires_utc) ? Number(r.expires_utc) / 1e6 - WEBKIT : 0;
      if (exp && exp < now) continue;
      let value = r.value;
      if (!value && r.encrypted_value && r.encrypted_value.length) {
        let d = decrypt(r.encrypted_value, key);
        if (d === null) { locked++; continue; }
        if (ver >= 24 && d.length >= 32) d = d.slice(32); // a v24+ adatbázis a host_key SHA-256-ját a sütiérték elé teszi
        value = d.toString('utf8');
      }
      out.push({ host: r.host_key, name: r.name, value, path: r.path || '/', exp, secure: !!r.is_secure, httpOnly: !!r.is_httponly, sameSite: ({ 0: 'no_restriction', 1: 'lax', 2: 'strict' })[r.samesite] || 'unspecified' });
    }
  } finally { db.close(); }
  return { list: out, locked };
}
function chromiumPrefs(dir) {
  return Object.assign({}, readJson(path.join(dir, 'Secure Preferences')) || {}, readJson(path.join(dir, 'Preferences')) || {});
}
function chromiumExtensions(dir) {
  const prefs = chromiumPrefs(dir), sec = readJson(path.join(dir, 'Secure Preferences')) || {};
  const settings = Object.assign({}, (prefs.extensions || {}).settings, (sec.extensions || {}).settings);
  const out = [];
  for (const [id, s] of Object.entries(settings)) {
    if (!/^[a-p]{32}$/.test(id) || !s || [5, 10].includes(s.location)) continue;
    const extDir = path.join(dir, 'Extensions', id);
    if (!exists(extDir)) continue;
    if (s.from_webstore === false && !/google\.com|clients2/.test((s.manifest && s.manifest.update_url) || 'google.com')) continue;
    let name = s.manifest && s.manifest.name;
    if (!name || /^__MSG_/.test(name)) {
      try { const v = fs.readdirSync(extDir)[0]; const m = readJson(path.join(extDir, v, 'manifest.json')); if (m && m.name) name = m.name; } catch {}
    }
    out.push({ id, name: /^__MSG_/.test(name || '') ? id : (name || id) });
  }
  return out;
}
function chromiumSettings(dir) {
  const p = chromiumPrefs(dir), out = {};
  const su = (((p.default_search_provider_data || {}).template_url_data || {}).url || '').toLowerCase();
  if (su) out.search = /duckduckgo/.test(su) ? 'duckduckgo' : /search\.brave/.test(su) ? 'brave' : /bing\./.test(su) ? 'bing' : /startpage/.test(su) ? 'startpage' : /google\./.test(su) ? 'google' : undefined;
  const rs = (p.session || {}).restore_on_startup;
  if (rs === 1) out.startup = 'restore'; else if (rs === 5) out.startup = 'newtab';
  if (p.bookmark_bar && typeof p.bookmark_bar.show_on_all_tabs === 'boolean') out.bookmarksBar = p.bookmark_bar.show_on_all_tabs;
  return out;
}

/* ---------- Firefox ---------- */
function firefoxBookmarks(dir, who) {
  const db = sqliteCopy(path.join(dir, 'places.sqlite'), who); if (!db) throw new Error('nincs könyvjelző');
  try {
    const folders = new Map(q(db, 'SELECT id, parent, title, guid FROM moz_bookmarks WHERE type = 2').map(r => [Number(r.id), r]));
    const toolbar = [...folders.values()].find(f => f.guid === 'toolbar_____');
    const isRoot = f => /_____$/.test(f.guid || '') || Number(f.parent) <= 1;
    const underToolbar = id => { let f = folders.get(Number(id)), g = 0; while (f && g++ < 20) { if (toolbar && Number(f.id) === Number(toolbar.id)) return true; f = folders.get(Number(f.parent)); } return false; };
    const folderPath = id => { const parts = []; let f = folders.get(Number(id)), g = 0; while (f && !isRoot(f) && g++ < 20) { if (f.title) parts.unshift(f.title); f = folders.get(Number(f.parent)); } return parts.join(' / '); };
    return q(db, "SELECT b.title, b.parent, p.url FROM moz_bookmarks b JOIN moz_places p ON b.fk = p.id WHERE b.type = 1 AND p.url LIKE 'http%' ORDER BY b.parent, b.position")
      .map(r => ({ url: r.url, title: r.title || r.url, folder: folderPath(r.parent), bar: !!toolbar && underToolbar(r.parent) }));
  } finally { db.close(); }
}
function firefoxHistory(dir, who) {
  const db = sqliteCopy(path.join(dir, 'places.sqlite'), who); if (!db) throw new Error('nincs előzmény');
  try {
    return q(db, "SELECT url, title, visit_count, last_visit_date FROM moz_places WHERE last_visit_date IS NOT NULL AND hidden = 0 AND url LIKE 'http%' ORDER BY last_visit_date DESC LIMIT 15000")
      .map(r => ({ url: r.url, title: r.title || '', n: Number(r.visit_count) || 1, t: Math.round(Number(r.last_visit_date) / 1000) }));
  } finally { db.close(); }
}
function firefoxCookies(dir, who) {
  const db = sqliteCopy(path.join(dir, 'cookies.sqlite'), who); if (!db) throw new Error('nincs süti');
  const now = Date.now() / 1000;
  try {
    return { list: q(db, 'SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite FROM moz_cookies').map(r => {
      let exp = Number(r.expiry) || 0; if (exp > 1e11) exp /= 1000; // az újabb Firefox ezredmásodpercben tárolja
      return { host: r.host, name: r.name, value: r.value, path: r.path || '/', exp, secure: !!r.isSecure, httpOnly: !!r.isHttpOnly, sameSite: ({ 0: 'no_restriction', 1: 'lax', 2: 'strict' })[r.sameSite] || 'unspecified' };
    }).filter(c => !c.exp || c.exp > now), locked: 0 };
  } finally { db.close(); }
}
// Firefox jelszavak: key4.db (NSS) + logins.json – csak ha nincs elsődleges (mester) jelszó
function der(buf) {
  let i = 0;
  const node = () => {
    const tag = buf[i++]; let len = buf[i++];
    if (len & 0x80) { const n = len & 0x7f; len = 0; for (let k = 0; k < n; k++) len = len * 256 + buf[i++]; }
    const start = i, end = i + len; i = end;
    const v = buf.slice(start, end);
    if (tag === 0x30) { const sub = der(v); return { tag, kids: sub }; }
    if (tag === 0x06) return { tag, oid: oid(v) };
    return { tag, v };
  };
  const out = []; while (i < buf.length) out.push(node()); return out;
}
function oid(b) { const parts = [Math.floor(b[0] / 40), b[0] % 40]; let n = 0; for (let k = 1; k < b.length; k++) { n = n * 128 + (b[k] & 0x7f); if (!(b[k] & 0x80)) { parts.push(n); n = 0; } } return parts.join('.'); }
function intOf(v) { let n = 0; for (const x of v) n = n * 256 + x; return n; }
function nssDecrypt(item, globalSalt) {
  const top = der(item)[0], alg = top.kids[0], ct = top.kids[1].v;
  const aoid = alg.kids[0].oid;
  if (aoid === '1.2.840.113549.1.5.13') { // PBES2: PBKDF2-HMAC-SHA256 + AES-256-CBC
    const kdf = alg.kids[1].kids[0].kids[1].kids, enc = alg.kids[1].kids[1].kids;
    const salt = kdf[0].v, iter = intOf(kdf[1].v), klen = kdf[2] && kdf[2].tag === 0x02 ? intOf(kdf[2].v) : 32;
    const k = crypto.createHash('sha1').update(globalSalt).digest();
    const key = crypto.pbkdf2Sync(k, salt, iter, klen, 'sha256');
    const iv = Buffer.concat([Buffer.from([0x04, 0x0e]), enc[1].v]);
    const d = crypto.createDecipheriv('aes-256-cbc', key, iv.length === 16 ? iv : enc[1].v);
    return Buffer.concat([d.update(ct), d.final()]);
  }
  if (aoid === '1.2.840.113549.1.12.5.1.3') { // pbeWithSha1AndTripleDES-CBC (régi profilok)
    const salt = alg.kids[1].kids[0].v;
    const hp = crypto.createHash('sha1').update(globalSalt).digest();
    const pes = Buffer.concat([salt, Buffer.alloc(Math.max(0, 20 - salt.length))]);
    const chp = crypto.createHash('sha1').update(Buffer.concat([hp, salt])).digest();
    const h = d => crypto.createHmac('sha1', chp).update(d).digest();
    const k1 = h(Buffer.concat([pes, salt])), tk = h(pes), k2 = h(Buffer.concat([tk, salt]));
    const k = Buffer.concat([k1, k2]);
    const d = crypto.createDecipheriv('des-ede3-cbc', k.slice(0, 24), k.slice(-8));
    return Buffer.concat([d.update(ct), d.final()]);
  }
  throw new Error('ismeretlen NSS titkosítás: ' + aoid);
}
function firefoxPasswords(dir, who) {
  const logins = readJson(path.join(dir, 'logins.json'));
  if (!logins || !Array.isArray(logins.logins) || !logins.logins.length) return { list: [], locked: 0 };
  const db = sqliteCopy(path.join(dir, 'key4.db'), who); if (!db) throw new Error('nincs key4.db');
  let key;
  try {
    const meta = q(db, "SELECT item1, item2 FROM metaData WHERE id = 'password'", true);
    const salt = Buffer.from(meta.item1);
    let check; try { check = nssDecrypt(Buffer.from(meta.item2), salt).toString(); } catch { check = ''; }
    if (!check.startsWith('password-check')) throw new Error('a Firefoxban elsődleges jelszó van beállítva – exportáld a jelszavakat CSV-be (about:logins → … → Bejelentkezések exportálása), és azt importáld');
    const rows = q(db, 'SELECT a11, a102 FROM nssPrivate');
    const CKA = Buffer.from('f8000000000000000000000000000001', 'hex');
    const row = rows.find(r => Buffer.from(r.a102 || []).equals(CKA)) || rows[0];
    key = nssDecrypt(Buffer.from(row.a11), salt);
  } finally { db.close(); }
  const dec = b64 => {
    const top = der(Buffer.from(b64, 'base64'))[0];
    const alg = top.kids[1].kids, ct = top.kids[2].v, aoid = alg[0].oid, iv = alg[1].v;
    const d = aoid === '1.2.840.113549.3.7' ? crypto.createDecipheriv('des-ede3-cbc', key.slice(0, 24), iv) : crypto.createDecipheriv('aes-256-cbc', key.slice(0, 32), iv);
    return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  };
  const list = []; let locked = 0;
  for (const l of logins.logins) {
    try { list.push({ origin: l.hostname, user: dec(l.encryptedUsername), pass: dec(l.encryptedPassword), signon: l.formSubmitURL || '' }); } catch { locked++; }
  }
  return { list, locked };
}


// a CDP-alapú süti-áthozáshoz: a böngésző exe-je, a User Data gyökér és a profil mappaneve
function cdpTarget(id, profile) {
  const row = CHROMIUM.find(r => r[0] === id); if (!row) return null;
  const exe = browserExe(id); const root = pick(row);
  if (!exe || !exists(root)) return null;
  const b = detect().find(x => x.id === id);
  const pr = b && (b.profiles.find(p => p.dir === profile) || b.profiles[0]);
  return { exe, root, profile: (pr && pr.dir) || 'Default', name: row[1] };
}

/* ---------- Netscape HTML könyvjelző fájl (Safari, minden böngésző exportja) ---------- */
function parseBookmarkHtml(html) {
  const out = []; const stack = []; let pending = null;
  const ent = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const re = /<H3[^>]*>([\s\S]*?)<\/H3>|<A\s[^>]*HREF="([^"]+)"[^>]*>([\s\S]*?)<\/A>|<DL>|<\/DL>/gi;
  let m;
  while ((m = re.exec(html))) {
    const t = m[0].slice(0, 4).toUpperCase();
    if (m[1] !== undefined) pending = ent(m[1].trim());
    else if (m[2] !== undefined && /^https?:/i.test(m[2])) {
      const named = stack.filter(Boolean), bar = /toolbar|könyvjelzősáv|favorites bar|bookmarks bar|kedvencek sáv|lesezeichenleiste/i.test(named[0] || '');
      out.push({ url: ent(m[2]), title: ent(m[3].replace(/<[^>]+>/g, '').trim()) || m[2], folder: (bar ? named.slice(1) : named).join(' / '), bar });
    }
    else if (t === '<DL>') { stack.push(pending); pending = null; }
    else stack.pop();
  }
  return out;
}

/* ---------- jelszavak a böngésző saját CSV exportjával (a Chrome 127+ védett jelszavaihoz) ---------- */
const PF = process.env.ProgramFiles || 'C:\\Program Files', PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
// [Windows exe relatív útvonal(ak) a Program Files / LocalAppData alatt, macOS app, Linux parancs, jelszóoldal]
const EXE = {
  chrome: [['Google\\Chrome\\Application\\chrome.exe'], 'Google Chrome', 'google-chrome', 'chrome://password-manager/settings'],
  brave: [['BraveSoftware\\Brave-Browser\\Application\\brave.exe'], 'Brave Browser', 'brave-browser', 'brave://password-manager/settings'],
  edge: [['Microsoft\\Edge\\Application\\msedge.exe'], 'Microsoft Edge', 'microsoft-edge', 'edge://settings/passwords'],
  opera: [['Programs\\Opera\\opera.exe', 'Programs\\Opera\\launcher.exe'], 'Opera', 'opera', 'opera://settings/passwords'],
  operagx: [['Programs\\Opera GX\\opera.exe', 'Programs\\Opera GX\\launcher.exe'], 'Opera GX', null, 'opera://settings/passwords'],
  vivaldi: [['Vivaldi\\Application\\vivaldi.exe'], 'Vivaldi', 'vivaldi', 'chrome://password-manager/settings'],
  yandex: [['Yandex\\YandexBrowser\\Application\\browser.exe'], 'Yandex', null, 'browser://passwords'],
  chromium: [['Chromium\\Application\\chrome.exe'], 'Chromium', 'chromium', 'chrome://password-manager/settings'],
  arc: [[], 'Arc', null, 'chrome://password-manager/settings'],
};
function browserExe(id) {
  const e = EXE[id]; if (!e) return null;
  if (WIN) { for (const rel of e[0]) for (const base of [LOCAL, PF, PF86]) { const f = path.join(base, rel); if (exists(f)) return f; } return null; }
  if (MAC) { const name = e[1]; const f = path.join('/Applications', name + '.app', 'Contents', 'MacOS', name); return exists(f) ? f : null; }
  if (e[2]) for (const d of (process.env.PATH || '').split(':')) { const f = path.join(d, e[2]); if (exists(f)) return f; }
  return null;
}
// megnyitja a forrásböngésző jelszó-beállításait (ahol a „Jelszavak exportálása” gomb van)
function openPasswordExport(id, profile) {
  const e = EXE[id]; if (!e) throw new Error('Ennél a böngészőnél nincs jelszóexport');
  const exe = browserExe(id);
  const url = e[3];
  if (exe) {
    const args = []; if (profile) args.push('--profile-directory=' + profile);
    args.push(url);
    const { spawn } = require('child_process');
    try { spawn(exe, args, { detached: true, stdio: 'ignore' }).unref(); return { url, opened: true }; } catch {}
  }
  return { url, opened: false };
}

/* ---------- maga az importálás ---------- */
async function run(opts, hooks) {
  const { browser, profile, what = [] } = opts;
  const b = detect().find(x => x.id === browser); if (!b) throw new Error('A böngésző nem található');
  const pr = b.profiles.find(p => p.dir === profile) || b.profiles[0];
  const result = {};
  const step = async (k, fn) => { if (!what.includes(k)) return; hooks.progress && hooks.progress(k); try { result[k] = Object.assign({ ok: true }, await fn()); } catch (e) { result[k] = { ok: false, error: e.message }; } };
  try {
    if (b.kind === 'chromium') {
      const row = CHROMIUM.find(r => r[0] === b.id), root = pick(row), dir = path.join(root, pr.dir);
      let key; const needKey = () => { if (key === undefined) key = chromiumKey(root, row[5]); return key; };
      await step('bookmarks', () => hooks.bookmarks(chromiumBookmarks(dir)));
      await step('history', () => hooks.history(chromiumHistory(dir, b.name)));
      await step('passwords', () => { const k = needKey(); if (!k) throw new Error('a titkosítási kulcs nem olvasható'); const r = chromiumPasswords(dir, k, b.name); return Object.assign(hooks.passwords(r.list), { locked: r.locked }); });
      await step('cookies', async () => { const k = needKey(); const r = chromiumCookies(dir, k, b.name); return Object.assign(await hooks.cookies(r.list), { locked: r.locked }); });
      await step('extensions', () => hooks.extensions(chromiumExtensions(dir)));
      await step('settings', () => hooks.settings(chromiumSettings(dir)));
    } else {
      const dir = pr.dir;
      await step('bookmarks', () => hooks.bookmarks(firefoxBookmarks(dir, b.name)));
      await step('history', () => hooks.history(firefoxHistory(dir, b.name)));
      await step('passwords', () => { const r = firefoxPasswords(dir, b.name); return Object.assign(hooks.passwords(r.list), { locked: r.locked }); });
      await step('cookies', async () => { const r = firefoxCookies(dir, b.name); return Object.assign(await hooks.cookies(r.list), { locked: r.locked }); });
      if (what.includes('extensions')) result.extensions = { ok: false, error: 'a Firefox bővítmények nem kompatibilisek a Chrome bővítményekkel' };
    }
  } finally { cleanup(); }
  return result;
}

module.exports = { detect, run, parseBookmarkHtml, openPasswordExport, cdpTarget, _test: { decrypt, der, nssDecrypt, chromiumBookmarks } };
