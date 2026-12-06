// Videólejátszás-őr (1.1.39): ha a YouTube lejátszó fekete marad / nem indul el, magától
// lépcsőzetesen biztonságosabb módra vált, és naplózza a részleteket (hibanaplo.txt).
//
// Jelek:
//  - a lap (cosmetic.js ytWatch) jelzi: 'start' = a lejátszó el akar indulni, de 20 mp után sincs
//    egyetlen képkocka sem (tipikusan a lejátszó-választ rontotta el valami: reklámszűrő scriptlet);
//    'decode' = az adat megjött (puffer van), mégsem halad a videó, vagy dekódolási hiba (GPU/meghajtó).
//  - a GPU folyamat összeomlása (child-process-gone, type GPU).
// Lépcsők:
//  1) YouTube kompatibilis mód (settings.ytCompat): YouTube-on nem futnak a uBO scriptletek és a
//     fingerprint-zaj – a lap újratöltődik. (Csak 'start' jelre, ha a blokkoló be van kapcsolva.)
//  2) Grafikus gyorsítás: auto → safe (nincs hardveres videódekódolás) → off. Újraindítás kell,
//     ezért egy értesítés „Újraindítás most” gombbal jelenik meg.
'use strict';
const { app, ipcMain } = require('electron');

function init({ store, crashLog, fromWebContents, gpuMode, isYouTube, host }) {
  const S = () => store.get().settings.data;
  let gpuStepped = false; // egy indításon belül csak egyszer lépünk lejjebb
  let gpuCrashes = 0;
  let diagLogged = false;
  let ytCleared = false;

  function notice(wc, kind, text) {
    try {
      const { bw } = wc ? fromWebContents(wc) : { bw: null };
      const w = bw || [...require('./window').windows][0];
      if (w) w.openPopup('notice', { kind, text });
    } catch {}
  }

  async function logDiag(kind, info) {
    crashLog('media-stall', `${kind} ${JSON.stringify(info || {}).slice(0, 600)} gpu=${gpuMode} ytCompat=${!!S().ytCompat}`);
    if (diagLogged) return; diagLogged = true;
    try { crashLog('gpu-status', JSON.stringify(app.getGPUFeatureStatus())); } catch {}
    try {
      const g = await app.getGPUInfo('basic');
      const dev = (g.gpuDevice || []).map(d => `${d.vendorId}:${d.deviceId} ${d.driverVendor || ''} ${d.driverVersion || ''}${d.active ? ' (aktív)' : ''}`).join(' | ');
      try { const ex = require('electron').session.fromPartition('persist:glass').extensions; const l = ex && ex.getAllExtensions ? ex.getAllExtensions() : []; crashLog('extensions', l.map(e => e.name + ' ' + e.version).join(' | ') || '-'); } catch {}
      crashLog('gpu-info', `${dev} ${process.platform} ${process.getSystemVersion ? process.getSystemVersion() : ''} v${app.getVersion()}`);
    } catch {}
  }

  // a grafikus mód eggyel biztonságosabbra (a következő indítástól él)
  function stepGpu(wc, why) {
    if (gpuStepped) return false;
    const cur = S().gpu || 'auto';
    const next = gpuMode === 'auto' && cur === 'auto' ? 'safe' : (gpuMode !== 'off' && cur !== 'off') ? 'off' : null;
    if (!next) return false;
    gpuStepped = true;
    const st = store.get().settings; st.data.gpu = next; st.flush();
    crashLog('media-guard', `gpu ${cur} -> ${next} (${why})`);
    notice(wc, 'gpu', next === 'safe'
      ? 'A videó nem indult el rendesen ezen a gépen (videókártya / meghajtó). Biztonságos grafikus módra váltottam – indítsd újra a böngészőt, és a YouTube működni fog. (Beállítások → Teljesítmény)'
      : 'A videó biztonságos módban sem indult el. Kikapcsoltam a grafikus gyorsítást – indítsd újra a böngészőt. (Beállítások → Teljesítmény)');
    return true;
  }

  ipcMain.on('gb-yt-stall', (ev, kind, info) => {
    const wc = ev.sender;
    try {
      if (!wc || wc.isDestroyed() || !isYouTube(host(wc.getURL()))) return;
      if (kind !== 'start' && kind !== 'decode') return;
      logDiag(kind, info);
      const s = S();
      // 1) lejátszó-válasz gond → YouTube kompatibilis mód + újratöltés
      if (kind === 'start' && s.adblock && !s.ytCompat) {
        const st = store.get().settings; st.data.ytCompat = true; st.save();
        crashLog('media-guard', 'ytCompat on');
        try { wc.reload(); } catch {}
        notice(wc, 'info', 'A YouTube lejátszó nem indult el, ezért YouTube kompatibilis módra váltottam és újratöltöttem a lapot. A reklámok némítása és átugrása továbbra is működik. (Beállítások → GlassShield)');
        return;
      }
      // 2) kompatibilis módban sem indul: a reklámszűrést NEM kapcsoljuk ki (a felhasználó reklám
      //    nélkül akarja), csak naplózunk – a hibanaplo.txt alapján lehet célzottan javítani.
      //    A grafikus mód csak dekódolási hibánál ('decode') vagy GPU-összeomlásnál vált.
      // 2) a privát ablakban megy, a normál profilban nem → a YouTube profilban tárolt adatai
      //    (service worker, gyorsítótár, localStorage, IndexedDB – pl. a régi verziók idejéből
      //    megjegyzett lejátszó-/kodek-beállítások) akasztják meg. Ezeket töröljük, a SÜTIKET NEM
      //    (a bejelentkezés megmarad), majd újratöltünk. Indításonként egyszer.
      if (kind === 'start' && !ytCleared && wc.session && wc.session.clearData) {
        ytCleared = true;
        const origins = ['https://www.youtube.com', 'https://m.youtube.com', 'https://youtube.com', 'https://music.youtube.com'];
        wc.session.clearData({ origins, dataTypes: ['backgroundFetch', 'cache', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers', 'webSQL'] })
          .catch(e => crashLog('media-guard', 'clearData ' + e))
          .finally(() => { crashLog('media-guard', 'youtube site data cleared (cookies kept)'); try { if (!wc.isDestroyed()) wc.reload(); } catch {} });
        notice(wc, 'info', 'A YouTube lejátszó még mindig nem indult el, ezért töröltem a YouTube tárolt adatait ebben a profilban (a bejelentkezésed megmarad), és újratöltöttem a lapot.');
        return;
      }
      if (kind === 'start') return;
      stepGpu(wc, kind);
    } catch (e) { crashLog('media-guard', e); }
  });

  // a YouTube saját lejátszási hibái (helyben újratöltjük őket) – csak naplózás, indításonként max 40
  let ytLogs = 0;
  ipcMain.on('gb-yt-log', (ev, s) => {
    try { if (ytLogs++ < 40 && typeof s === 'string') crashLog('yt-error', s.slice(0, 600)); } catch {}
  });

  // a GPU folyamat többszöri összeomlása szintén fekete videót / üres lapokat okoz
  app.on('child-process-gone', (_, d) => {
    if (d.type !== 'GPU' || d.reason === 'clean-exit' || d.reason === 'killed') return;
    if (++gpuCrashes >= 2) { logDiag('gpu-crash', { reason: d.reason, n: gpuCrashes }); stepGpu(null, 'gpu-crash'); }
  });
}

module.exports = { init };
