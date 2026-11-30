// Kapcsolat a GlassHubbal: a böngésző adatai a Hubnak, YouTube letöltés a GlassDownloadba
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, shell } = require('electron');

function glassDir() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Glass');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Glass');
  return path.join(os.homedir(), '.local', 'share', 'Glass');
}
// a GlassHub ebből tudja, hol van és milyen verziójú a böngésző (indítás, frissítés)
function writeInfo() {
  if (!app.isPackaged) return;
  try {
    const dir = glassDir();
    fs.mkdirSync(dir, { recursive: true });
    const exe = process.platform === 'darwin' ? path.resolve(process.execPath, '..', '..', '..') : process.execPath;
    fs.writeFileSync(path.join(dir, 'browser.json'), JSON.stringify({ version: app.getVersion(), exe, platform: process.platform, seen: Date.now() }, null, 1));
  } catch (e) { console.warn('browser.json', e.message); }
}
function hubInstalled() {
  try { return !!app.getApplicationNameForProtocol('glasshub://'); } catch { return false; }
}
const QUALITIES = new Set(['best', '2160', '1440', '1080', '720', '480', '360', 'mp3', 'm4a', 'wav']);
// glasshub://download?url=...&q=1080&title=... → a GlassHub hozzáadja a letöltést a GlassDownloadban
async function download({ url, q, title }) {
  if (!/^https:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(url || '')) return { ok: false, error: 'Ez nem YouTube link' };
  if (!QUALITIES.has(q)) q = '1080';
  if (!hubInstalled()) return { ok: false, error: 'nohub' };
  const link = `glasshub://download?url=${encodeURIComponent(url)}&q=${encodeURIComponent(q)}${title ? '&title=' + encodeURIComponent(String(title).slice(0, 200)) : ''}`;
  try { await shell.openExternal(link, { activate: true }); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message || String(e) }; }
}
module.exports = { writeInfo, hubInstalled, download, glassDir };
