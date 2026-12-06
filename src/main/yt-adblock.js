// Célzott YouTube-hirdetésblokkoló scriptlet. A Brave motorja a YouTube videóhirdetéseket a
// böngészőbe épített úton kezeli, ami ezen a könyvtáron (adblock-rust + a nyilvános resources.json,
// amiben nincsenek a szükséges scriptletek) keresztül nem érhető el. Ezért a YouTube oldalakon egy
// saját, kicsi scriptet futtatunk a lap saját kódja ELŐTT (fő világ), ami:
//  1) kiszedi a hirdetéseket a lejátszó válaszaiból (beágyazott kezdeti adat + fetch + XHR),
//  2) a mégis elinduló hirdetéseket azonnal átugorja / végigpörgeti,
//  3) elrejti a hirdetés-sávokat.
'use strict';

// FONTOS: ez a fv. a lap FŐ világában fut, string formában injektáljuk. Legyen önállóan futtatható.
const YT_SCRIPT = `(function(){
  if (window.__gbYtAd) return; window.__gbYtAd = true;
  // STRIP: ha true, kiszűrjük a reklámot a lejátszó válaszából (nulla reklám) – DE ezt a YouTube
  // észleli, és „reklámblokkolót használsz" üzenettel + fekete képpel + playlist-skippel bünteti,
  // amit innen (élő teszt nélkül) nem lehet megbízhatóan megkerülni. Ezért STABIL módban false:
  // nem nyúlunk a válaszhoz (nincs észlelés, megy a videó), a reklámot némítjuk + átugorjuk.
  var STRIP = false;
  var AD_KEYS = ['adPlacements','playerAds','adSlots','adBreakHeartbeatParams','adBreakServiceEndpoint','importantForAds'];
  function clean(o, depth){
    if (!o || typeof o !== 'object' || depth > 6) return o;
    if (Array.isArray(o)) { for (var i=0;i<o.length;i++) clean(o[i], depth+1); return o; }
    for (var k=0;k<AD_KEYS.length;k++) if (AD_KEYS[k] in o) { try { delete o[AD_KEYS[k]]; } catch(e){} }
    if (o.playerResponse) clean(o.playerResponse, depth+1);
    if (o.playerConfig) clean(o.playerConfig, depth+1);
    return o;
  }
  function cleanText(t){
    if (typeof t !== 'string') return t;
    if (t.indexOf('adPlacements') < 0 && t.indexOf('playerAds') < 0 && t.indexOf('adSlots') < 0) return t;
    try { return JSON.stringify(clean(JSON.parse(t), 0)); } catch(e){ return t; }
  }
  // csak a lejátszó-végpontot fogjuk el (ott vannak a videóhirdetések) – a nagy feed/next
  // válaszokat NEM olvassuk/elemezzük, hogy ne lassítsuk a betöltést
  function isPlayer(u){ return typeof u === 'string' && u.indexOf('/youtubei/v1/player') >= 0; }

  // 0) MEGJEGYZÉS: korábban itt kikapcsoltuk az AV1 kodeket (MediaSource.isTypeSupported /
  //    canPlayType), hogy a YouTube a hardveresen gyorsított VP9/H.264-et adja. EZT KIVETTÜK:
  //    bizonyos gépeken emiatt EGYÁLTALÁN NEM indult el a videó (fekete lejátszó a legelejétől,
  //    minden videónál), mert a lejátszó nem talált lejátszható formátumot. A kodekválasztást a
  //    Chromiumra bízzuk (van HW AV1/VP9 dekódolás); a stabilitás fontosabb, mint a nagyítás-simaság.

  // 1) a reklám kiszűrése a lejátszó válaszából – CSAK ha STRIP igaz (lásd fent)
  if (STRIP) {
  // 1a) a kezdeti, HTML-be ágyazott lejátszó-adat
  try {
    ['ytInitialPlayerResponse','ytInitialData'].forEach(function(prop){
      var val;
      Object.defineProperty(window, prop, {
        configurable: true,
        get: function(){ return val; },
        set: function(v){ val = clean(v, 0); }
      });
    });
  } catch(e){}

  // 1b) fetch
  try {
    var of = window.fetch;
    if (of) window.fetch = function(input, init){
      var p = of.apply(this, arguments);
      var u = (typeof input === 'string') ? input : (input && input.url) || '';
      if (!isPlayer(u)) return p;
      return p.then(function(res){
        try {
          return res.clone().text().then(function(t){
            var c = cleanText(t);
            if (c === t) return res;
            return new Response(c, { status: res.status, statusText: res.statusText, headers: res.headers });
          }).catch(function(){ return res; });
        } catch(e){ return res; }
      });
    };
  } catch(e){}

  // 1c) XHR
  try {
    var XP = XMLHttpRequest.prototype, oOpen = XP.open;
    XP.open = function(method, url){
      try { this.__gbUrl = url; } catch(e){}
      if (isPlayer(url)) {
        this.addEventListener('readystatechange', function(){
          if (this.readyState === 4) {
            try {
              var t = this.responseText, c = cleanText(t);
              if (c !== t) {
                Object.defineProperty(this, 'responseText', { configurable:true, get:function(){ return c; } });
                Object.defineProperty(this, 'response', { configurable:true, get:function(){ return c; } });
              }
            } catch(e){}
          }
        });
      }
      return oOpen.apply(this, arguments);
    };
  } catch(e){}
  } // STRIP vége

  // 1d) videó közbeni reklámszünet (1.1.43): amikor a lejátszó egy reklám helyéhez ér, lekéri a
  //     /youtubei/v1/player/ad_break végpontot. Ezt a hálózati szűrő (EasyList) blokkolja → a kérés
  //     hibával zárul → a lejátszó „Hiba történt” üzenettel leáll, mindig ugyanott. Itt a kérést
  //     még a hálózat előtt megválaszoljuk egy üres (reklám nélküli) válasszal: a lejátszó azt hiszi,
  //     nincs reklám, és megy tovább.
  function isAdBreak(u){ return typeof u === 'string' && u.indexOf('/youtubei/v1/player/ad_break') >= 0; }
  var EMPTY_AB = '{"responseContext":{}}';
  try {
    var of2 = window.fetch;
    if (of2) window.fetch = function(input, init){
      var u = (typeof input === 'string') ? input : (input && input.url) || '';
      if (isAdBreak(u)) return Promise.resolve(new Response(EMPTY_AB, { status: 200, headers: { 'content-type': 'application/json; charset=UTF-8' } }));
      return of2.apply(this, arguments);
    };
  } catch(e){}
  try {
    var XP2 = XMLHttpRequest.prototype, xOpen = XP2.open, xSend = XP2.send;
    XP2.open = function(method, url){ try { this.__gbAB = isAdBreak(String(url)); } catch(e){} return xOpen.apply(this, arguments); };
    XP2.send = function(){
      if (!this.__gbAB) return xSend.apply(this, arguments);
      var x = this;
      setTimeout(function(){
        try {
          var def = function(k, v){ Object.defineProperty(x, k, { configurable: true, get: function(){ return v; } }); };
          def('readyState', 4); def('status', 200); def('statusText', 'OK'); def('responseText', EMPTY_AB);
          def('response', x.responseType === 'json' ? JSON.parse(EMPTY_AB) : EMPTY_AB); def('responseURL', '');
          x.dispatchEvent(new Event('readystatechange')); x.dispatchEvent(new ProgressEvent('load')); x.dispatchEvent(new ProgressEvent('loadend'));
        } catch(e){}
      }, 0);
    };
  } catch(e){}

  // 2) a mégis elinduló hirdetések kezelése – KIZÁRÓLAG a YouTube saját „Reklám átugrása"
  //    gombjának megnyomásával. SOHA nem állítjuk a videó idejét/sebességét, mert az – ha a
  //    lejátszó állapotát tévesen reklámnak nézzük – a normál videót a végére ugratja (fekete
  //    kép + playlist-skip). A reklámokat elsősorban a válasz-szűrés (adPlacements stb.) blokkolja.
  function skipAd(){
    try {
      // legfeljebb fél másodpercenként (a kattintás osztályváltást okozhat → a figyelő újra hívna → végtelen kör)
      var b = document.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, button.ytp-ad-skip-button-modern');
      var now = Date.now();
      if (b && now - (window.__gbSkipT || 0) > 500) { window.__gbSkipT = now; b.click(); }
      // stabil mód: a reklámot NEM ugratjuk a végére (az törést okozott), csak lenémítjuk,
      // amíg tart – a YouTube saját ad-showing/ad-interrupting osztálya alapján (megbízható)
      var player = document.querySelector('#movie_player, .html5-video-player');
      if (player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))) {
        var v = player.querySelector('video.html5-main-video') || player.querySelector('video');
        if (v && !v.muted) { try { v.muted = true; v.__gbAdMuted = true; } catch(e){} }
      } else if (player) {
        // reklám vége: ha mi némítottuk, visszakapcsoljuk a hangot
        var v2 = player.querySelector('video.html5-main-video') || player.querySelector('video');
        if (v2 && v2.__gbAdMuted) { try { v2.muted = false; v2.__gbAdMuted = false; } catch(e){} }
      }
    } catch(e){}
  }

  // a lejátszóra kötünk EGY könnyű figyelőt (csak az ő class-attribútumára), hogy a „Reklám
  // átugrása" gombot azonnal megnyomjuk, amint megjelenik
  function hookPlayer(){
    try {
      var p = document.querySelector('#movie_player, .html5-video-player');
      if (!p || p.__gbAdHook) return;
      p.__gbAdHook = true;
      skipAd();
      new MutationObserver(skipAd).observe(p, { attributes: true, attributeFilter: ['class'] });
    } catch(e){}
  }

  function act(){ skipAd(); hookPlayer(); antiDetect(); hideToast(); recover(); }

  // 6) „Hiba történt. Frissíts, vagy próbáld újra később.” videó KÖZBEN (1.1.42), illetve a
  //    fekete, el nem induló lejátszó (1.1.43): a YouTube néha
  //    (főleg videó közbeni reklámszünetnél) hibára fut. Ilyenkor a lejátszó saját API-jával
  //    helyben újratöltjük a videót onnan, ahol tartott – mintha a felhasználó frissítene és
  //    visszatekerne. Videónként legfeljebb 3-szor, hogy ne legyen végtelen kör.
  var rec = { id: '', t: 0, n: 0, at: 0 };
  function recover(){
    try {
      var p = document.getElementById('movie_player');
      if (!p || typeof p.getVideoData !== 'function') return;
      // hibánál a lejátszó elfelejtheti a videó azonosítóját → a címből / az utolsó ismertből
      var vd = {}; try { vd = p.getVideoData() || {}; } catch(e){}
      var id = vd.video_id || '';
      if (!id) { try { id = new URLSearchParams(location.search).get('v') || ''; } catch(e){} if (!id) { var seg = location.pathname.split('/'); if (/^(shorts|live|embed)$/.test(seg[1] || '')) id = seg[2] || ''; } if (!id) id = rec.id || ''; }
      if (!id) return;
      var now = Date.now();
      if (id !== rec.id) { rec = { id: id, t: 0, n: 0, at: 0, since: now, stuck: 0 }; p.classList.remove('gb-show-err'); }
      var err = p.querySelector('.ytp-error');
      var shown = err && err.offsetParent;
      var v = p.querySelector('video.html5-main-video') || p.querySelector('video');
      var ad = p.classList.contains('ad-showing');
      if (!shown) {
        // a legutóbbi valódi (nem reklám) lejátszási pozíció – közvetlenül a videóelemből (pontos)
        if (!ad && v && v.currentTime > 1 && !v.seeking) { rec.t = v.currentTime; if (rec.n && Date.now() - rec.at > 60000) rec.n = 0; }
        // „fekete lejátszó”: a lejátszás el van indítva (nem szünetel), de 7 mp alatt sem jött egy
        // képkocka sem (readyState 0, nincs forrás) → ugyanúgy helyben újratöltjük. A letiltott
        // automatikus lejátszásnál a videó szünetel (paused), ezt nem tekintjük elakadásnak.
        if (v && !ad && !document.hidden && !v.paused && v.readyState === 0 && v.currentTime === 0) { if (!rec.stuck) rec.stuck = now; }
        else rec.stuck = 0;
        if (!(rec.stuck && now - rec.stuck > 7000)) return;
      }
      if (shown) {
        // valódi, végleges hiba (pl. nem elérhető / korhatáros / bejelentkezés kell): ezt megmutatjuk
        var ps = null; try { ps = p.getPlayerResponse && (p.getPlayerResponse() || {}).playabilityStatus; } catch(e){}
        var real = ps && ps.status && ps.status !== 'OK';
        // naplózás (a preload elküldi a hibanaplo.txt-be): miért dobta a YouTube
        if (now - (rec.logAt || 0) > 5000) {
          rec.logAt = now;
          try { document.documentElement.setAttribute('data-gb-yterr', JSON.stringify({ id: id, t: Math.round(rec.t), n: rec.n, ps: ps ? { status: ps.status, reason: ps.reason, errorCode: ps.errorCode } : null, cls: String(p.className).split(' ').filter(function(c){ return /mode|ad-/.test(c); }).join(' '), msg: (err.textContent || '').trim().slice(0, 80), at: now })); } catch(e){}
        }
        if (real || rec.n >= 3) { p.classList.add('gb-show-err'); return; }
      }
      if (rec.n >= 3 || now - rec.at < 8000) return;
      rec.n++; rec.at = now; rec.stuck = 0;
      var start = Math.max(0, rec.t - 0.5);
      if (typeof p.loadVideoById === 'function') p.loadVideoById({ videoId: id, startSeconds: start });
    } catch(e){}
  }

  // 5) a „Megszakításokat tapasztalsz?" (Experiencing interruptions?) felugró a bal alsó sarokban –
  //    csak ezt az egy üzenetet rejtjük el (a többi értesítés, pl. „Mentve a lejátszási listába" marad)
  var TOAST_RE = /megszak[ií]t[aá]s|experiencing interruptions|interruptions\?|unterbrechungen|interruzioni|interruptions/i;
  function hideToast(){
    try {
      var ts = document.querySelectorAll('tp-yt-paper-toast, yt-notification-action-renderer');
      for (var i = 0; i < ts.length; i++) {
        var t = ts[i];
        if (t.__gbHidden || !TOAST_RE.test(t.textContent || '')) continue;
        var box = t.closest('tp-yt-paper-toast') || t;
        box.style.setProperty('display', 'none', 'important');
        box.__gbHidden = true;
        // ha később más szöveggel újrahasználja a YouTube ugyanazt a dobozt, újra látható legyen
        (function(b){ new MutationObserver(function(_, o){ if (!TOAST_RE.test(b.textContent || '')) { b.style.removeProperty('display'); b.__gbHidden = false; o.disconnect(); } }).observe(b, { childList: true, subtree: true, characterData: true }); })(box);
      }
    } catch(e){}
  }

  // 4) a "hirdetésblokkolót észleltünk" (enforcement) felugró eltávolítása + lejátszás folytatása.
  //    A YouTube ezt akkor dobja fel, ha hiányolja a hirdetéseket; eltávolítjuk a párbeszédet és
  //    a sötét hátteret, majd folytatjuk a videót. Csak az enforcement-popupot bántjuk, mást nem.
  function antiDetect(){
    try {
      // KIZÁRÓLAG a konkrét enforcement-renderert célozzuk (más dialógusokat nem bántunk)
      var enf = document.querySelector('ytd-enforcement-message-view-model, .ytd-enforcement-message-view-model');
      if (!enf) return;
      var dlg = enf.closest('tp-yt-paper-dialog, ytd-popup-container') || enf;
      if (dlg && dlg.remove) dlg.remove(); else if (enf.remove) enf.remove();
      var bd = document.querySelector('tp-yt-iron-overlay-backdrop');
      if (bd && bd.remove) bd.remove();
      // a YouTube olykor a <html>/<body> görgetését is letiltja a popuphoz – oldjuk fel
      try { document.documentElement.style.overflow=''; document.body.style.overflow=''; } catch(e){}
      // a lejátszó szüneteltetett állapotának feloldása (a némítást NEM piszkáljuk)
      var v = document.querySelector('video.html5-main-video, video');
      if (v && v.paused) { try { var r = v.play(); if (r && r.catch) r.catch(function(){}); } catch(e){} }
    } catch(e){}
  }

  // A 250 ms-es időzítő kezeli a hirdetés-átugrást ÉS az enforcement-popup eltávolítását is –
  // ez olcsó (néhány querySelector), és nem kell hozzá az egész DOM-ot figyelő MutationObserver,
  // így a YouTube gyors marad (nem hozzuk vissza az 1.1.16-ban megszüntetett lassulást).
  setInterval(act, 250);
  document.addEventListener('DOMContentLoaded', act);

  // elrejtő CSS a hirdetés-overlayekre + ha mégis elindulna egy videóreklám, a lejátszó képét
  //    azonnal elfeketítjük (amíg a skipAd átugorja), hogy a reklám egy pillanatra se látszódjon
  try {
    var css = '.ytp-ad-overlay-container,.ytp-ad-overlay-slot,.ytp-ad-progress-list,#masthead-ad,ytd-promoted-sparkles-web-renderer,ytd-ad-slot-renderer,ytd-in-feed-ad-layout-renderer,ytd-banner-promo-renderer,ytd-statement-banner-renderer,ytd-display-ad-renderer,.ytd-companion-slot-renderer{display:none!important}' +
      // az átmeneti „Hiba történt” üzenet nem látszik, amíg helyben újratöltünk (lásd recover)
      '.html5-video-player:not(.gb-show-err) .ytp-error{visibility:hidden!important}';
    // a script nagyon korán fut: lehet, hogy még nincs <html> elem → később tesszük be
    var addCss = function(){ try { if (document.getElementById('gb-yt-css')) return true; var root = document.head || document.documentElement; if (!root) return false; var s = document.createElement('style'); s.id = 'gb-yt-css'; s.textContent = css; root.appendChild(s); return true; } catch(e){ return false; } };
    if (!addCss()) document.addEventListener('readystatechange', addCss);
    document.addEventListener('DOMContentLoaded', addCss);
  } catch(e){}
})();`;

const YT_HOSTS = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtubekids\.com)$/i;
function isYouTube(h) { return YT_HOSTS.test(h || ''); }

module.exports = { YT_SCRIPT, isYouTube };
