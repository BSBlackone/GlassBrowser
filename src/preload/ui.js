// A böngésző felületének (fülsáv, címsor, felugrók) hídja a fő folyamathoz
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const arg = k => (process.argv.find(a => a.startsWith(`--gb-${k}=`)) || '').split('=')[1];
const overlay = arg('overlay') === '1';
contextBridge.exposeInMainWorld('gb', {
  platform: arg('platform') || process.platform,
  incognito: arg('incognito') === '1',
  overlay,
  theme: (() => { try { return ipcRenderer.sendSync('gb-theme'); } catch { return null; } })(),
  send: (name, a) => ipcRenderer.send('ui:cmd', name, a),
  invoke: (name, a) => ipcRenderer.invoke('ui:invoke', name, a),
  on: (ch, fn) => { const f = (_, d) => fn(d); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); },
});
// a bővítmények gombjai (<browser-action-list>) a címsorban
if (!overlay) { try { require('electron-chrome-extensions/browser-action').injectBrowserAction(); } catch (e) { console.warn(e); } }
