// Bejelentkezések (sütik) áthozása a Chrome-ból / más Chromium böngészőből a saját, engedélyezett
// hibakereső felületén (CDP) keresztül. A böngésző maga fejti vissza a sütiket (az app-bound v20
// titkosítást is), így nincs szükség semmilyen erőszakos visszafejtésre vagy injektálásra.
// A böngésző profilját egy ideiglenes mappába másoljuk, és ott, fejléc nélküli (headless) módban,
// külön hibakereső porton indítjuk – így a felhasználó futó böngészőjéhez nem nyúlunk.
'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const sleep = ms => new Promise(r => setTimeout(r, ms));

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
// Egy kérést küld, és a válasz result mezőjét adja vissza.
function cdpCall(wsUrl, method, params, timeoutMs = 15000) {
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
            if (m.id === 1) { finish(null, m.result || {}); return; }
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
        sendText(JSON.stringify({ id: 1, method, params: params || {} }));
        tryParseFrames();
        return;
      }
      buf = Buffer.concat([buf, chunk]);
      tryParseFrames();
    });
  });
}

// FONTOS: Storage.getCookies kell, NEM Network.getAllCookies – az utóbbi navigáció nélkül
// nem tölti be a lemezen tárolt sütiket. A valódi profilból indítva a böngésző maga fejti
// vissza az app-bound (v20) sütiket is (ez másolt profilból nem működik).
async function getCookiesOverWs(wsUrl, timeoutMs = 15000) {
  const r = await cdpCall(wsUrl, 'Storage.getCookies', {}, timeoutMs);
  return (r && r.cookies) || [];
}
// a böngésző rendezett leállítása, hogy a profil zárolása tisztán feloldódjon
function closeBrowser(wsUrl) { return cdpCall(wsUrl, 'Browser.close', {}, 4000).catch(() => {}); }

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

// a tényleges lépések (indítás → port → sütik), külön időkorlátokkal.
// FONTOS: a böngészőt a VALÓDI felhasználói profiljával indítjuk (nem másolattal), mert az
// app-bound (v20) titkosítású sütiket a böngésző csak a saját, eredeti profil-környezetében
// tudja visszafejteni – másolt profilból 0 sütit ad vissza. A felhasználó Brave-je eközben
// legyen bezárva; ha fut, a böngésző azonnal kilép (ezt lekezeljük), és nem nyúlunk hozzá.
async function readCookiesInner(target, log, diag) {
  const { exe, root, profile } = target;
  diag.usedRealProfile = true;
  for (const rel of [path.join(profile, 'Network', 'Cookies'), path.join(profile, 'Cookies')]) {
    try { diag.cookieDbBytes += fs.statSync(path.join(root, rel)).size; } catch {}
  }
  // a régi hibakereső-port fájlt töröljük, nehogy elavult portot olvassunk
  try { fs.rmSync(path.join(root, 'DevToolsActivePort'), { force: true }); } catch {}
  let child = null, wsUrl = null;
  try {
    log('A böngésző indítása biztonságos módban…');
    child = spawn(exe, [
      '--headless=new', `--user-data-dir=${root}`, `--profile-directory=${profile}`,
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
      waitForPort(root, 25000),
      (async () => { for (let i = 0; i < 125 && !exited; i++) await sleep(200); if (exited) throw new Error('A böngésző nem indult el külön. Zárd be teljesen (a tálcán is), majd próbáld újra.'); throw new Error('időtúllépés'); })(),
    ]);
    log('Sütik kiolvasása…');
    let ver, lastErr; for (let i = 0; i < 15; i++) { try { ver = await httpJson(`http://127.0.0.1:${portInfo.port}/json/version`); break; } catch (e) { lastErr = e.message; await sleep(300); } }
    if (!ver || !ver.webSocketDebuggerUrl) throw new Error('a böngésző nem válaszol' + (lastErr ? ' (' + lastErr + ')' : ''));
    wsUrl = ver.webSocketDebuggerUrl;
    const cookies = await getCookiesOverWs(wsUrl);
    diag.raw = cookies.length;
    diag.emptyValue = cookies.filter(c => !c.value).length;
    return cookies.map(mapCookie).filter(c => c.host && c.name);
  } finally {
    // rendezett leállítás, hogy a profil zárolása tisztán feloldódjon; a VALÓDI profilt NEM töröljük
    if (wsUrl) await closeBrowser(wsUrl);
    await sleep(500);
    try { child && !child.killed && child.kill(); } catch {}
  }
}

// fő belépési pont: az egészre egy végső időkorlát, hogy semmiképp ne pörögjön örökké.
// Visszatér: { cookies, diag } – a diag diagnosztikát ad (hány süti a lemezen / a CDP-ből), hogy a 0-s esetet be lehessen határolni.
async function readCookies(target, log = () => {}) {
  const diag = { usedRealProfile: false, cookieDbBytes: 0, raw: 0, emptyValue: 0 };
  let timer;
  const guard = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Túl sokáig tartott. Zárd be a böngészőt (a tálcán is), majd próbáld újra, vagy használd a kézi belépést az érintett oldalakon.')), 70000); });
  try { const cookies = await Promise.race([readCookiesInner(target, log, diag), guard]); return { cookies, diag }; }
  finally { clearTimeout(timer); }
}

module.exports = { readCookies };
