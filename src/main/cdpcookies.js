// Bejelentkezések (sütik) áthozása a Chrome-ból / más Chromium böngészőből a saját, engedélyezett
// hibakereső felületén (CDP) keresztül. A böngésző maga fejti vissza a sütiket (az app-bound v20
// titkosítást is), így nincs szükség semmilyen erőszakos visszafejtésre vagy injektálásra.
// A böngésző profilját egy ideiglenes mappába másoljuk, és ott, fejléc nélküli (headless) módban,
// külön hibakereső porton indítjuk – így a felhasználó futó böngészőjéhez nem nyúlunk.
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// a profilból csak a sütikhez kellő fájlokat másoljuk (a teljes profil túl nagy lenne)
function stageProfile(root, profile) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-cdp-'));
  const staged = [];
  const cp = (rel) => {
    const src = path.join(root, rel);
    try { const st = fs.statSync(src); const dst = path.join(tmp, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); staged.push({ rel, size: st.size }); } catch {}
  };
  cp('Local State');
  fs.mkdirSync(path.join(tmp, profile), { recursive: true });
  // a süti-adatbázis mellé a SQLite WAL/journal fájlokat is (különben a legfrissebb sütik kimaradhatnak)
  for (const base of ['Cookies', 'Network/Cookies']) for (const suf of ['', '-wal', '-shm', '-journal']) cp(path.join(profile, base + suf));
  for (const f of ['Preferences', 'Secure Preferences']) cp(path.join(profile, f));
  return { tmp, staged };
}

function waitForPort(userDir, timeoutMs) {
  const f = path.join(userDir, 'DevToolsActivePort');
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      try {
        const txt = fs.readFileSync(f, 'utf8').trim().split('\n');
        const port = parseInt(txt[0], 10);
        if (port) return resolve({ port, wsPath: txt[1] || '' });
      } catch {}
      if (Date.now() - t0 > timeoutMs) return reject(new Error('a böngésző nem indult el hibakereső módban'));
      setTimeout(tick, 150);
    };
    tick();
  });
}

// Node http-vel (nem az Electron hálózati rétegével), hogy a localhost kérés ne menjen semmilyen proxyn át
function httpJson(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const r = http.get(url, { headers: { Host: new URL(url).host } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    r.setTimeout(timeoutMs, () => { r.destroy(new Error('időtúllépés')); });
    r.on('error', reject);
  });
}

// Minimális CDP-WebSocket kliens tiszta Node TCP-socketen (nincs renderer, nincs proxy).
// Csak egy kérést (Storage.getCookies) küld, és a válaszát adja vissza.
// FONTOS: Storage.getCookies kell, NEM Network.getAllCookies – az utóbbi navigáció nélkül
// nem tölti be a lemezen tárolt sütiket, ezért üres listát adna vissza a friss profilból.
function getCookiesOverWs(wsUrl, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err, val) => { if (done) return; done = true; try { sock.destroy(); } catch {} ; clearTimeout(timer); err ? reject(err) : resolve(val); };
    const timer = setTimeout(() => finish(new Error('időtúllépés')), timeoutMs);

    const u = new URL(wsUrl);
    const port = u.port || 80;
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect({ host: u.hostname, port }, () => {
      // CDP megengedi a tetszőleges Origint (--remote-allow-origins=*); itt a localhostot adjuk meg
      const req =
        `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
        `Host: ${u.host}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n` +
        `Origin: http://${u.host}\r\n\r\n`;
      sock.write(req);
    });
    sock.setTimeout(timeoutMs, () => finish(new Error('időtúllépés')));
    sock.on('error', e => finish(e));
    sock.on('close', () => finish(new Error('a kapcsolat megszakadt')));

    let handshook = false;
    let buf = Buffer.alloc(0);
    const msgParts = [];

    // kimenő (klienshez tartozó) keret: maszkolt szöveges keret
    function sendText(str) {
      const payload = Buffer.from(str, 'utf8');
      const len = payload.length;
      let header;
      if (len < 126) { header = Buffer.from([0x81, 0x80 | len]); }
      else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2); }
      else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2); }
      const mask = crypto.randomBytes(4);
      const masked = Buffer.alloc(len);
      for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
      sock.write(Buffer.concat([header, mask, masked]));
    }

    function tryParseFrames() {
      while (true) {
        if (buf.length < 2) return;
        const b0 = buf[0], b1 = buf[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0; // szervertől nem jön maszk
        let len = b1 & 0x7f;
        let off = 2;
        if (len === 126) { if (buf.length < off + 2) return; len = buf.readUInt16BE(off); off += 2; }
        else if (len === 127) { if (buf.length < off + 8) return; len = Number(buf.readBigUInt64BE(off)); off += 8; }
        const maskOff = off;
        if (masked) off += 4;
        if (buf.length < off + len) return;
        let data = buf.slice(off, off + len);
        if (masked) { const m = buf.slice(maskOff, maskOff + 4); const d = Buffer.alloc(len); for (let i = 0; i < len; i++) d[i] = data[i] ^ m[i & 3]; data = d; }
        buf = buf.slice(off + len);
        if (opcode === 0x8) { finish(new Error('a böngésző lezárta a kapcsolatot')); return; } // close
        if (opcode === 0x9) { continue; } // ping – figyelmen kívül
        if (opcode === 0xa) { continue; } // pong
        msgParts.push(data);
        if (fin) {
          const full = Buffer.concat(msgParts).toString('utf8');
          msgParts.length = 0;
          try {
            const m = JSON.parse(full);
            if (m.id === 1) {
              const c = (m.result && m.result.cookies) || [];
              finish(null, c);
              return;
            }
          } catch {}
        }
      }
    }

    sock.on('data', chunk => {
      if (!handshook) {
        buf = Buffer.concat([buf, chunk]);
        const sep = buf.indexOf('\r\n\r\n');
        if (sep === -1) return;
        const head = buf.slice(0, sep).toString('utf8');
        if (!/HTTP\/1\.1 101/i.test(head)) { finish(new Error('a böngésző nem fogadta a kapcsolatot')); return; }
        handshook = true;
        buf = buf.slice(sep + 4);
        sendText(JSON.stringify({ id: 1, method: 'Storage.getCookies' }));
        tryParseFrames();
        return;
      }
      buf = Buffer.concat([buf, chunk]);
      tryParseFrames();
    });
  });
}

// a CDP süti → az importer/main cookies() által várt alak
function mapCookie(c) {
  const host = (c.domain || '').replace(/^\./, '');
  const map = { None: 'no_restriction', Lax: 'lax', Strict: 'strict' };
  return {
    host: c.domain || host, name: c.name, value: c.value || '', path: c.path || '/',
    exp: c.session ? 0 : (c.expires && c.expires > 0 ? c.expires : 0),
    secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: map[c.sameSite] || 'unspecified',
  };
}

// a tényleges lépések (indítás → port → sütik), külön időkorlátokkal
async function readCookiesInner(target, log, diag) {
  const { exe, root, profile } = target;
  const { tmp: userDir, staged } = stageProfile(root, profile);
  diag.staged = staged;
  diag.cookieDbBytes = staged.filter(s => /Cookies$/.test(s.rel)).reduce((a, s) => a + s.size, 0);
  let child = null;
  try {
    log('A böngésző indítása biztonságos módban…');
    child = spawn(exe, [
      '--headless=new', `--user-data-dir=${userDir}`, `--profile-directory=${profile}`,
      '--remote-debugging-port=0', '--remote-allow-origins=*',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      '--disable-sync', '--disable-background-networking', '--disable-gpu', '--mute-audio',
      'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    let exited = false;
    child.on('error', () => { exited = true; });
    child.on('exit', () => { exited = true; });
    // a port-fájlra várunk; közben ha a böngésző rögtön kilép, az azt jelenti, hogy már fut (profil zárolva)
    const portInfo = await Promise.race([
      waitForPort(userDir, 25000),
      (async () => { for (let i = 0; i < 125 && !exited; i++) await sleep(200); if (exited) throw new Error('A böngésző nem indult el külön. Zárd be teljesen (a tálcán is), majd próbáld újra.'); throw new Error('időtúllépés'); })(),
    ]);
    log('Sütik kiolvasása…');
    let ver, lastErr; for (let i = 0; i < 15; i++) { try { ver = await httpJson(`http://127.0.0.1:${portInfo.port}/json/version`); break; } catch (e) { lastErr = e.message; await sleep(300); } }
    if (!ver || !ver.webSocketDebuggerUrl) throw new Error('a böngésző nem válaszol' + (lastErr ? ' (' + lastErr + ')' : ''));
    const cookies = await getCookiesOverWs(ver.webSocketDebuggerUrl);
    diag.raw = cookies.length;
    diag.emptyValue = cookies.filter(c => !c.value).length;
    return cookies.map(mapCookie).filter(c => c.host && c.name);
  } finally {
    try { child && child.kill(); } catch {}
    await sleep(400);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  }
}

// fő belépési pont: az egészre egy végső időkorlát, hogy semmiképp ne pörögjön örökké.
// Visszatér: { cookies, diag } – a diag diagnosztikát ad (hány süti a lemezen / a CDP-ből), hogy a 0-s esetet be lehessen határolni.
async function readCookies(target, log = () => {}) {
  const diag = { staged: [], cookieDbBytes: 0, raw: 0, emptyValue: 0 };
  let timer;
  const guard = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Túl sokáig tartott. Zárd be a böngészőt (a tálcán is), majd próbáld újra, vagy használd a kézi belépést az érintett oldalakon.')), 70000); });
  try { const cookies = await Promise.race([readCookiesInner(target, log, diag), guard]); return { cookies, diag }; }
  finally { clearTimeout(timer); }
}

module.exports = { readCookies };
