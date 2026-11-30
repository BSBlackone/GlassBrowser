// Bejelentkezések (sütik) áthozása a Chrome-ból / más Chromium böngészőből a saját, engedélyezett
// hibakereső felületén (CDP) keresztül. A böngésző maga fejti vissza a sütiket (az app-bound v20
// titkosítást is), így nincs szükség semmilyen erőszakos visszafejtésre vagy injektálásra.
// A böngésző profilját egy ideiglenes mappába másoljuk, és ott, fejléc nélküli (headless) módban,
// külön hibakereső porton indítjuk – így a felhasználó futó böngészőjéhez nem nyúlunk.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { BrowserWindow, net } = require('electron');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// a profilból csak a sütikhez kellő fájlokat másoljuk (a teljes profil túl nagy lenne)
function stageProfile(root, profile) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-cdp-'));
  const cp = (rel) => { const src = path.join(root, rel); if (fs.existsSync(src)) { const dst = path.join(tmp, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); } };
  cp('Local State');
  fs.mkdirSync(path.join(tmp, profile), { recursive: true });
  for (const f of ['Cookies', 'Network/Cookies', 'Preferences', 'Secure Preferences']) cp(path.join(profile, f));
  return tmp;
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

function httpJson(url) {
  return new Promise((resolve, reject) => {
    const r = net.request(url);
    r.on('response', res => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); });
    r.on('error', reject); r.end();
  });
}

// a WebSocket-es CDP beszélgetést egy rejtett ablak renderelőjében futtatjuk (a főfolyamatban nincs WebSocket)
async function getCookiesOverWs(wsUrl) {
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, images: false } });
  try {
    const js = `new Promise((resolve, reject) => {
      let id = 0; const ws = new WebSocket(${JSON.stringify(wsUrl)});
      const to = setTimeout(() => { try { ws.close(); } catch {} ; reject(new Error('időtúllépés')); }, 15000);
      ws.onerror = () => { clearTimeout(to); reject(new Error('nem sikerült csatlakozni')); };
      ws.onopen = () => ws.send(JSON.stringify({ id: ++id, method: 'Network.getAllCookies' }));
      ws.onmessage = ev => { try { const m = JSON.parse(ev.data); if (m.id === id) { clearTimeout(to); const c = (m.result && m.result.cookies) || []; try { ws.close(); } catch {} ; resolve(JSON.stringify(c)); } } catch (e) {} };
    })`;
    const json = await win.webContents.executeJavaScript(js, true);
    return JSON.parse(json);
  } finally { try { win.destroy(); } catch {} }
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

// fő belépési pont: elindítja a böngészőt headless + hibakereső módban, kiolvassa a sütiket, majd leállítja
async function readCookies(target, log = () => {}) {
  const { exe, root, profile } = target;
  const userDir = stageProfile(root, profile);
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
    child.on('error', () => {});
    const { port } = await waitForPort(userDir, 20000);
    log('Sütik kiolvasása…');
    let ver; for (let i = 0; i < 20; i++) { try { ver = await httpJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(200); } }
    if (!ver || !ver.webSocketDebuggerUrl) throw new Error('a böngésző nem válaszol');
    const cookies = await getCookiesOverWs(ver.webSocketDebuggerUrl);
    return cookies.map(mapCookie).filter(c => c.host && c.name);
  } finally {
    try { child && child.kill(); } catch {}
    await sleep(400);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  }
}

module.exports = { readCookies };
