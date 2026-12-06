// Minden keretbe (az iframe-ekbe is): a Brave-féle elrejtő szabályok, scriptletek és fingerprint-védelem
// (adblock-rust), dinamikus osztály/azonosító figyeléssel és procedurális (:has-text, :upward …) szabályokkal
'use strict';
const { ipcRenderer, webFrame } = require('electron');

(() => {
  if (!/^https?:$/.test(location.protocol)) return;
  const isMain = window.top === window;
  let r = null;
  try { r = ipcRenderer.sendSync('gb-cosmetic', location.href, isMain); } catch {}
  if (!r) return;
  // scriptletek + fingerprint-védelem – a lap FŐ világában, az oldal saját kódja előtt (szinkron)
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
  if (r.yt && isMain) { ytGuard(); ytWatch(); }
  const onReady = fn => { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true }); else fn(); };

  /* ---------- YouTube reklám: némítás + valódi kattintás a „Reklám átugrása” gombra ----------
     A preload elszigetelt világából fut (független a lap fő világában futó scripttől), így akkor is
     működik, ha a YouTube a fő világbeli részt kijátssza. A YouTube a JS-ből küldött click()-et
     nem fogadja el (isTrusted), ezért a gomb helyét elküldjük, és a fő folyamat valódi egérkattintást
     küld oda. A videó idejéhez/sebességéhez NEM nyúlunk (az korábban törést okozott). */
  function ytGuard() {
    const SKIP = '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, [id^="skip-button"] button, button[id^="skip-button"], .ytp-ad-skip-button-slot button';
    let muted = null;
    const tick = () => {
      try {
        const p = document.querySelector('#movie_player, .html5-video-player');
        if (!p) return;
        const ad = p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting');
        const v = p.querySelector('video.html5-main-video') || p.querySelector('video');
        if (ad) {
          if (v && !v.muted) { v.muted = true; muted = v; }
          const b = [...p.querySelectorAll(SKIP)].find(e => { const rc = e.getBoundingClientRect(); return rc.width > 4 && rc.height > 4 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none'; });
          if (b) {
            const rc = b.getBoundingClientRect(), z = webFrame.getZoomFactor() || 1;
            ipcRenderer.send('gb-yt-skip', (rc.left + rc.width / 2) * z, (rc.top + rc.height / 2) * z);
          }
        } else if (muted) { try { muted.muted = false; } catch {} muted = null; }
      } catch {}
    };
    setInterval(tick, 250);
  }

  /* ---------- YouTube lejátszó-őr (1.1.39) ----------
     Ha a lejátszó el akar indulni, de nem jön kép (fekete lejátszó, hang nélkül), szól a fő
     folyamatnak (media-guard.js), ami biztonságosabb módra vált. Két eset:
      - 'start': a YouTube játszani akar (playing/buffering mód), de 20 mp után sincs egy képkocka sem
        (readyState 0) → a lejátszó-válasz romlott el (tipikusan reklámszűrő scriptlet);
      - 'decode': van letöltött adat (puffer előre), mégsem halad a videó 10 mp-ig, vagy a videóelem
        dekódolási hibát jelez → videókártya / meghajtó gond.
     Csak látható lapon számol (a háttérben a Chromium szándékosan nem dekódol), lassú hálózatot
     nem tekint hibának (ahhoz kell a puffer), és oldalanként legfeljebb egyszer jelez. */
  function ytWatch() {
    let href = '', t0 = 0, last = -1, lastT = 0, zeroT = 0, sent = false, lastErr = '';
    setInterval(() => {
      try {
        // a fő világbeli script hibajelentése → hibanaplo.txt
        const ye = document.documentElement.getAttribute('data-gb-yterr');
        if (ye && ye !== lastErr) { lastErr = ye; try { ipcRenderer.send('gb-yt-log', ye.slice(0, 600)); } catch {} }
        if (sent) return;
        const now = Date.now();
        if (location.href !== href) { href = location.href; t0 = now; last = -1; lastT = now; zeroT = 0; }
        if (document.hidden || !/^\/(watch|shorts\/|embed\/|live\/)/.test(location.pathname)) { lastT = now; zeroT = 0; return; }
        const p = document.querySelector('#movie_player, .html5-video-player');
        const v = p && (p.querySelector('video.html5-main-video') || p.querySelector('video'));
        // „reklámblokkolót használsz” párbeszéd → a YouTube ezen a fiókon bünteti a blokkolást
        if (document.querySelector('ytd-enforcement-message-view-model') && now - t0 > 3000) { sent = true; try { ipcRenderer.send('gb-yt-stall', 'start', { enforcement: true }); } catch {} return; }
        if (!v) { if (now - t0 > 20000 && navigator.onLine) { sent = true; try { ipcRenderer.send('gb-yt-stall', 'start', { noVideo: true, player: !!p }); } catch {} } return; }
        const cl = p.classList;
        const info = () => {
          let ahead = 0; try { for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + .1 && v.buffered.end(i) > v.currentTime) ahead = v.buffered.end(i) - v.currentTime; } catch {}
          const e = p.querySelector('.ytp-error');
          return { rs: v.readyState, ns: v.networkState, ct: +v.currentTime.toFixed(2), ahead: +ahead.toFixed(1), paused: v.paused, err: v.error ? v.error.code + ' ' + (v.error.message || '') : 0, w: v.videoWidth, h: v.videoHeight, src: v.src ? v.src.slice(0, 5) : '', cls: [...cl].filter(c => /mode|ad-|error/.test(c)).join(' '), yterr: e && e.offsetParent ? (e.textContent || '').trim().slice(0, 120) : '' };
        };
        const report = kind => { sent = true; try { ipcRenderer.send('gb-yt-stall', kind, info()); } catch {} };
        // A YouTube saját hibaüzenete („Hiba történt. Frissíts…”) NEM elakadt lejátszó: ezt a YouTube
        // dönti el (pl. videó közbeni reklámszünetnél), és a fő világbeli script (yt-adblock.js)
        // helyben újratölti a videót ugyanonnan. Itt nem váltunk módot miatta (1.1.42).
        { const ye = p.querySelector('.ytp-error'); if (ye && ye.offsetParent) { zeroT = 0; lastT = now; return; } }
        if (v.error && (v.error.code === 3 || v.error.code === 4) && !cl.contains('ad-showing')) return report('decode');
        // a felhasználó maga állította meg (nem a „még el sem indult” állapot)
        const userPaused = cl.contains('paused-mode') && !cl.contains('unstarted-mode');
        // 'start': 25 mp alatt egyetlen képkocka sem jött (előbb a yt-adblock.js helyben kétszer újrapróbálja), és nem a felhasználó állította meg (az
        // autoplay a YouTube-on engedélyezett, tehát a videónak magától el kellene indulnia)
        if (!userPaused && !cl.contains('ad-showing') && v.readyState < 2 && v.currentTime === 0) { if (!zeroT) zeroT = now; if (now - zeroT > 25000 && now - t0 > 25000 && navigator.onLine) return report('start'); }
        else zeroT = 0;
        // 'decode': halad-e a videó, ha van előre puffer
        if (v.paused || v.ended || v.seeking || v.playbackRate === 0) { last = v.currentTime; lastT = now; return; }
        if (v.currentTime !== last) { last = v.currentTime; lastT = now; return; }
        let ahead = 0; try { for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + .1 && v.buffered.end(i) > v.currentTime) ahead = v.buffered.end(i) - v.currentTime; } catch {}
        if (now - lastT > 10000 && ahead > 4) report('decode');
      } catch {}
    }, 1000);
  }

  /* ---------- procedurális szabályok (uBO/Brave szintaxis, az adblock-rust JSON formájában) ---------- */
  const proc = [];
  for (const p of r.procedural || []) { try { const o = JSON.parse(p); if (o && Array.isArray(o.selector) && o.selector.length) proc.push(o); } catch {} }
  if (proc.length) {
    const reOf = s => { const m = /^\/(.*)\/([imsu]*)$/.exec(s); if (m) { try { return new RegExp(m[1], m[2]); } catch { return null; } } return null; };
    const textTest = arg => { const re = reOf(arg); return re ? t => re.test(t) : t => t.includes(arg); };
    const unq = s => s.trim().replace(/^"(.*)"$/, '$1');
    const ops = {
      'css-selector': (els, arg, first) => {
        if (first) return [...document.querySelectorAll(arg)];
        const a = arg.trim(), out = [];
        for (const el of els) {
          if (/^[+~]/.test(a)) { // testvér kombinátor
            const sel = a.slice(1).trim();
            for (let s = el.nextElementSibling; s; s = s.nextElementSibling) { if (s.matches(sel)) out.push(s); if (a[0] === '+') break; }
          } else for (const x of el.querySelectorAll(':scope ' + a)) out.push(x);
        }
        return out;
      },
      'has-text': (els, arg) => { const t = textTest(arg); return els.filter(el => t(el.textContent || '')); },
      'min-text-length': (els, arg) => { const n = +arg || 0; return els.filter(el => (el.textContent || '').length >= n); },
      'matches-path': (els, arg) => { const p = location.pathname + location.search; const t = textTest(arg); return t(p) ? els : []; },
      'matches-attr': (els, arg) => {
        const i = arg.indexOf('='); const nk = unq(i < 0 ? arg : arg.slice(0, i)); const vk = i < 0 ? null : unq(arg.slice(i + 1));
        const nre = reOf(nk), vre = vk != null ? reOf(vk) : null;
        return els.filter(el => [...el.attributes].some(at => (nre ? nre.test(at.name) : at.name === nk) && (vk == null || (vre ? vre.test(at.value) : at.value === vk))));
      },
      'upward': (els, arg) => {
        const n = /^\d+$/.test(arg.trim()) ? +arg : 0, out = [];
        for (const el of els) {
          let x = null;
          if (n) { x = el; for (let k = 0; k < n && x; k++) x = x.parentElement; }
          else { try { x = el.parentElement && el.parentElement.closest(arg); } catch {} }
          if (x && x !== document.documentElement && x !== document.body) out.push(x);
        }
        return out;
      },
      'xpath': (els, arg, first) => {
        const out = [];
        for (const ctx of first ? [document] : els) {
          try { const it = document.evaluate(arg, ctx, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null); for (let k = 0; k < it.snapshotLength; k++) { const n = it.snapshotItem(k); if (n.nodeType === 1) out.push(n); } } catch {}
        }
        return out;
      },
    };
    const cssOp = pseudo => (els, arg) => {
      const i = arg.indexOf(':'); if (i < 0) return [];
      const prop = arg.slice(0, i).trim(), val = arg.slice(i + 1).trim(), re = reOf(val);
      return els.filter(el => { const v = getComputedStyle(el, pseudo).getPropertyValue(prop); return re ? re.test(v) : v === val; });
    };
    ops['matches-css'] = cssOp(null); ops['matches-css-before'] = cssOp('::before'); ops['matches-css-after'] = cssOp('::after');
    // nem támogatott művelet → a szabályt kihagyjuk (inkább semmi, mint rossz elem elrejtése)
    const rules = proc.filter(p => p.selector.every(s => ops[s.type]));
    if (rules.length) {
      try { webFrame.insertCSS('[gb-proc-hide]{display:none!important}', { cssOrigin: 'user' }); } catch {}
      const styled = new Set();
      const run = () => {
        for (let ri = 0; ri < rules.length; ri++) {
          const rule = rules[ri];
          let els = [];
          try { rule.selector.forEach((s, i) => { els = ops[s.type](els, s.arg, i === 0); if (els.length > 3000) els = els.slice(0, 3000); }); } catch { continue; }
          if (!els.length) continue;
          const a = rule.action || {};
          for (const el of new Set(els)) {
            try {
              if (!a.type) { if (!el.hasAttribute('gb-proc-hide')) el.setAttribute('gb-proc-hide', ''); }
              else if (a.type === 'remove') el.remove();
              else if (a.type === 'remove-attr') el.removeAttribute(a.arg);
              else if (a.type === 'remove-class') el.classList.remove(a.arg);
              else if (a.type === 'style') {
                const k = 'gb-ps-' + ri;
                if (!styled.has(ri)) { styled.add(ri); try { webFrame.insertCSS(`[${k}]{${a.arg}}`, { cssOrigin: 'user' }); } catch {} }
                if (!el.hasAttribute(k)) el.setAttribute(k, '');
              }
            } catch {}
          }
        }
      };
      // takarékosan: legfeljebb ~4x másodpercenként, és csak ha a lap látható
      // a YouTube-on (erősen dinamikus SPA) ritkábban, hogy ne egye a CPU-t lejátszás közben
      const GAP = r.generichide ? 3000 : 600;
      let t = null, last = 0;
      const sched = () => {
        if (t) return;
        const wait = Math.max(250, GAP - (Date.now() - last));
        t = setTimeout(() => { t = null; if (document.hidden || document.fullscreenElement) return; last = Date.now(); run(); }, wait);
      };
      onReady(() => {
        run(); last = Date.now();
        new MutationObserver(sched).observe(document.documentElement, { childList: true, subtree: true });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) sched(); });
        window.addEventListener('load', sched, { once: true });
      });
    }
  }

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
  onReady(() => {
    scan(document.documentElement);
    flush();
    new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === 'attributes') collect(m.target);
        else for (const n of m.addedNodes) if (n.nodeType === 1) scan(n);
      }
      schedule(qC.length + qI.length > 300 ? 30 : 120);
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] });
  });
})();
