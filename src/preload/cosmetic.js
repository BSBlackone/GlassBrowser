// Minden keretbe: a Brave-féle elrejtő szabályok és scriptletek (adblock-rust), dinamikus osztály/azonosító figyeléssel
'use strict';
const { ipcRenderer, webFrame } = require('electron');

(() => {
  if (!/^https?:$/.test(location.protocol)) return;
  let r = null;
  try { r = ipcRenderer.sendSync('gb-cosmetic', location.href); } catch {}
  if (!r) return;
  // scriptletek (pl. a YouTube hirdetések kiszedése a lejátszó adataiból) – az oldal saját kódja előtt
  if (r.script) { try { webFrame.executeJavaScript(r.script); } catch {} }
  const done = new Set();
  const css = sels => {
    const fresh = sels.filter(s => s && !done.has(s));
    if (!fresh.length) return;
    fresh.forEach(s => done.add(s));
    // az :is() megbocsátó: egy hibás szelektor nem rontja el a többit
    for (let i = 0; i < fresh.length; i += 400) {
      try { webFrame.insertCSS(`:is(${fresh.slice(i, i + 400).join(',')}){display:none!important}`, { cssOrigin: 'user' }); } catch {}
    }
  };
  css(r.hide);
  if (r.generichide) return;
  const seenC = new Set(), seenI = new Set();
  let qC = [], qI = [], timer = null;
  const exc = r.exceptions || [];
  function collect(el) {
    if (el.nodeType !== 1) return;
    const id = el.id;
    if (id && !seenI.has(id)) { seenI.add(id); qI.push(id); }
    const cl = el.classList;
    if (cl) for (let i = 0; i < cl.length; i++) { const c = cl[i]; if (!seenC.has(c)) { seenC.add(c); qC.push(c); } }
  }
  function flush() {
    timer = null;
    if (!qC.length && !qI.length) return;
    const c = qC, i = qI; qC = []; qI = [];
    ipcRenderer.invoke('gb-cosmetic-ids', c, i, exc).then(css).catch(() => {});
  }
  const schedule = d => { if (!timer) timer = setTimeout(flush, d); };
  function scan(root) {
    collect(root);
    const all = root.querySelectorAll ? root.querySelectorAll('[id],[class]') : [];
    for (let k = 0; k < all.length; k++) collect(all[k]);
  }
  const start = () => {
    scan(document.documentElement);
    flush();
    new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === 'attributes') collect(m.target);
        else for (const n of m.addedNodes) if (n.nodeType === 1) scan(n);
      }
      schedule(qC.length + qI.length > 300 ? 30 : 120);
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();
