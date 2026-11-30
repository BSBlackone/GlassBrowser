// Önfrissítés a GitHub Releases-ből (BSBlackone/GlassBrowser)
'use strict';
const { app, net, shell } = require('electron');

const REPO = 'BSBlackone/GlassBrowser';
let state = { status: 'idle', version: null, percent: 0, error: null };
let listener = () => {};
const set = p => { state = Object.assign({}, state, p); listener(state); };
let au = null;
function cmp(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(n => parseInt(n) || 0), pb = String(b).replace(/^v/, '').split('.').map(n => parseInt(n) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}
async function latest() {
  const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error('GitHub: HTTP ' + r.status);
  return r.json();
}
async function check(manual) {
  if (!app.isPackaged) { if (manual) set({ status: 'none', error: null }); return state; }
  set({ status: 'checking', error: null });
  try {
    if (process.platform === 'win32') {
      if (!au) {
        au = require('electron-updater').autoUpdater;
        au.autoDownload = true; au.autoInstallOnAppQuit = true;
        au.on('update-available', i => set({ status: 'downloading', version: i.version, percent: 0 }));
        au.on('update-not-available', () => set({ status: 'none' }));
        au.on('download-progress', p => set({ status: 'downloading', percent: Math.round(p.percent) }));
        au.on('update-downloaded', i => set({ status: 'ready', version: i.version, percent: 100 }));
        au.on('error', e => set({ status: 'error', error: String(e && e.message || e).slice(0, 300) }));
      }
      await au.checkForUpdates();
    } else {
      // macOS: aláírás nélkül nincs automatikus csere, a letöltést megnyitjuk
      const rel = await latest();
      if (cmp(rel.tag_name, app.getVersion()) > 0) {
        const dmg = (rel.assets || []).find(a => /\.dmg$/i.test(a.name));
        set({ status: 'manual', version: rel.tag_name.replace(/^v/, ''), url: dmg ? dmg.browser_download_url : rel.html_url });
      } else set({ status: 'none' });
    }
  } catch (e) { set({ status: 'error', error: String(e.message || e).slice(0, 300) }); }
  return state;
}
function install() {
  if (state.status === 'ready' && au) { setImmediate(() => au.quitAndInstall(true, true)); return true; }
  if (state.status === 'manual' && state.url) { shell.openExternal(state.url); return true; }
  return false;
}
module.exports = { check, install, get: () => state, onChange(f) { listener = f; }, cmp };
