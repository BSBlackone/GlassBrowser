// Brave-szerű adatvédelmi kiegészítők a szűrőmotor mellé:
//  - navigációs követés elleni védelem: követő-paraméterek levágása (Brave „query filter”) és a
//    követő átirányító linkek átugrása (Brave „debounce”, a Brave saját debounce.json listájával)
//  - CNAME-felfedés: az első féltől származónak álcázott követő aldomainek DNS-alapú leleplezése
//  - fingerprinting elleni „farbling” mag: oldalanként (eTLD+1) és munkamenetenként más, de stabil
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns');
const { app } = require('electron');

/* ---------- egyszerűsített eTLD+1 ---------- */
// (teljes Public Suffix List nélkül: a gyakori kétszintű végződéseket – co.uk, com.au … – kezeljük)
const SLD = /^(co|com|net|org|gov|edu|ac|or|ne|go|gob|nic|mil|sch|ltd|plc|me|info|biz)$/;
function base(h) {
  if (!h) return '';
  h = h.toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(h) || h.includes(':')) return h; // IP cím
  const p = h.split('.');
  if (p.length <= 2) return h;
  const n = (p[p.length - 1].length === 2 && SLD.test(p[p.length - 2])) ? 3 : 2;
  return p.slice(-n).join('.');
}
function hostOf(u) { try { return new URL(u).hostname; } catch { return ''; } }

/* ---------- követő-paraméterek (Brave query filter) ---------- */
// forrás: brave-core components/query_filter – ezeket a Brave a navigációkor levágja
const TRACK_PARAMS = new Set([
  '__hsfp', '__hssc', '__hstc', '__s', '_bhlid', '_branch_match_id', '_branch_referrer', '_gl', '_hsenc', '_kx', '_openstat',
  'at_recipient_id', 'at_recipient_list', 'bbeml', 'bsft_clkid', 'bsft_uid', 'dclid', 'et_rid', 'fb_action_ids', 'fb_comment_id',
  'fbclid', 'gbraid', 'gclid', 'guce_referrer', 'guce_referrer_sig', 'hsCtaTracking', 'igshid', 'irclickid', 'mc_eid',
  'ml_subscriber', 'ml_subscriber_hash', 'msclkid', 'mtm_cid', 'oft_c', 'oft_ck', 'oft_d', 'oft_id', 'oft_ids', 'oft_k', 'oft_lk',
  'oft_sk', 'oly_anon_id', 'oly_enc_id', 'pk_cid', 'rb_clickid', 's_cid', 'sc_customer', 'sc_eh', 'sc_uid', 'srsltid', 'ss_email_id',
  'twclid', 'unicorn_click_id', 'vero_conv', 'vero_id', 'vgo_ee', 'wbraid', 'wickedid', 'yclid', 'ymclid', 'ysclid', 'ttclid',
]);
function stripParams(url) {
  let u; try { u = new URL(url); } catch { return null; }
  if (!u.search) return null;
  const keys = [...u.searchParams.keys()];
  const bad = keys.filter(k => TRACK_PARAMS.has(k));
  if (!bad.length) return null;
  bad.forEach(k => u.searchParams.delete(k));
  return u.toString();
}

/* ---------- követő átirányítók átugrása (Brave debounce) ---------- */
const DEBOUNCE_URL = 'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/debounce.json';
const resDir = () => app.isPackaged ? path.join(process.resourcesPath, 'adblock') : path.join(__dirname, '..', '..', 'resources', 'adblock');
const debCache = () => path.join(app.getPath('userData'), 'adblock-debounce.json');
// Chrome-féle URL minta (*://*.pelda.hu/utvonal*) → reguláris kifejezés
function pattern(p) {
  const m = /^(\*|https?):\/\/([^/]*)(\/.*)?$/.exec(p);
  if (!m) return null;
  const esc = s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const scheme = m[1] === '*' ? 'https?' : m[1];
  let host = m[2];
  host = host === '*' ? '[^/]+' : host.startsWith('*.') ? '(?:[^/]+\\.)?' + esc(host.slice(2)) : esc(host);
  const p2 = esc(m[3] || '/').replace(/\*/g, '.*');
  return new RegExp(`^${scheme}://${host}(?::\\d+)?${p2}$`, 'i');
}
let rules = null;
function compile(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const r of list) {
    if (r.pref) continue; // a de-AMP szabályok külön beállításhoz tartoznak – kihagyjuk (törhetnek)
    const inc = (r.include || []).map(pattern).filter(Boolean);
    if (!inc.length) continue;
    out.push({ inc, exc: (r.exclude || []).map(pattern).filter(Boolean), action: String(r.action || ''), param: r.param, scheme: r.prepend_scheme, tpl: r.redirect_url_template });
  }
  return out;
}
function loadRules() {
  if (rules) return rules;
  for (const f of [debCache(), path.join(resDir(), 'debounce.json')]) {
    try { rules = compile(JSON.parse(fs.readFileSync(f, 'utf8'))); if (rules.length) return rules; } catch {}
  }
  rules = []; return rules;
}
function validTarget(t, scheme) {
  if (!t) return null;
  if (scheme && !/^[a-z][a-z0-9+.-]*:/i.test(t)) t = scheme + '://' + t;
  try { const u = new URL(t); return /^https?:$/.test(u.protocol) ? u.toString() : null; } catch { return null; }
}
function debounce(url) {
  const rs = loadRules();
  if (!rs.length) return null;
  let u; try { u = new URL(url); } catch { return null; }
  for (const r of rs) {
    if (!r.inc.some(re => re.test(url)) || r.exc.some(re => re.test(url))) continue;
    let t = null;
    const acts = r.action.split(',');
    if (acts.includes('redirect')) {
      t = u.searchParams.get(r.param);
      if (t && acts.includes('base64')) { try { t = Buffer.from(t, 'base64').toString('utf8'); } catch { t = null; } }
      t = validTarget(t, r.scheme);
    } else if (r.action === 'regex-path' || r.action === 'regex-path-template') {
      let m; try { m = new RegExp(r.param).exec(u.pathname); } catch {}
      if (!m || m.length < 2) continue;
      if (r.action === 'regex-path-template' && r.tpl) t = r.tpl.replace(/\$(\d)/g, (_, i) => m[+i] || '');
      else { try { t = decodeURIComponent(m.slice(1).join('')); } catch { t = m.slice(1).join(''); } }
      t = validTarget(t, r.scheme);
    }
    // csak más oldalra ugrunk (a Brave is így teszi), és nem önmagára
    if (t && base(hostOf(t)) !== base(u.hostname)) return t;
  }
  return null;
}
async function refreshRules(fetchFn) {
  try {
    const r = await fetchFn(DEBOUNCE_URL);
    if (!r.ok) return;
    const t = await r.text();
    const c = compile(JSON.parse(t));
    if (c.length) { rules = c; fs.writeFileSync(debCache(), t); }
  } catch {}
}
// fő keret navigációja: átirányító átugrása + követő paraméterek levágása
function navigation(url, referrer) {
  const d = debounce(url);
  if (d) return stripParams(d) || d;
  // a Brave csak oldalak közötti (vagy kívülről érkező) navigációnál vágja le a paramétereket
  if (referrer && base(hostOf(referrer)) === base(hostOf(url))) return null;
  return stripParams(url);
}

/* ---------- CNAME-felfedés ---------- */
// Pl. metrics.pelda.hu → CNAME → pelda.hu.eulerian.net: a szűrőlisták a valódi (kanonikus) nevet
// ismerik, ezért a Brave a DNS-válasz CNAME-jeit is megnézi. Mi a Node DNS-feloldójával tesszük ezt
// (eredmény gyorsítótárazva), és a kérést a kanonikus névvel is ellenőrizzük a motorral.
const cnames = new Map(); // host -> { t, v: string[] | Promise }
const CN_TTL = 30 * 60e3;
function withTimeout(p, ms) { return Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]); }
async function chain(h) {
  const out = [];
  let cur = h;
  for (let i = 0; i < 4; i++) {
    let r = null;
    try { r = await withTimeout(dns.promises.resolveCname(cur), 800); } catch { r = null; }
    if (!r || !r.length) break;
    cur = String(r[0]).replace(/\.$/, '').toLowerCase();
    if (out.includes(cur) || cur === h) break;
    out.push(cur);
  }
  return out;
}
// szinkron, ha már tudjuk (gyors út), különben Promise
function cnameOf(h) {
  const now = Date.now();
  const c = cnames.get(h);
  if (c && now - c.t < CN_TTL) return c.v;
  if (cnames.size > 4000) cnames.clear();
  const p = chain(h).then(v => { cnames.set(h, { t: Date.now(), v }); return v; }, () => { cnames.set(h, { t: Date.now(), v: [] }); return []; });
  cnames.set(h, { t: now, v: p });
  // legfeljebb 400 ms-ot várunk; ha a DNS lassú, a kérés megy, a válasz a következő kérésekre él
  return withTimeout(p, 400).then(v => v || []);
}

/* ---------- fingerprinting: munkamenet-kulcs ---------- */
const SESSION_KEY = crypto.randomBytes(16);
// oldalanként (eTLD+1) más, de egy munkameneten belül stabil mag – mint a Brave farblingja
function fpSeed(topUrl) {
  const b = base(hostOf(topUrl));
  if (!b) return null;
  return crypto.createHmac('sha256', SESSION_KEY).update(b).digest().readUInt32LE(0) || 1;
}

module.exports = { base, hostOf, navigation, stripParams, debounce, refreshRules, cnameOf, fpSeed, DEBOUNCE_URL, _compile: compile };
