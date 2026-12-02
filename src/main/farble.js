// Fingerprinting elleni védelem (Brave „farbling”, normál szint): a lap FŐ világában, a lap saját
// kódja előtt fut. A kiolvasható ujjlenyomat-forrásokhoz (canvas, WebGL pixelek, hang, CPU-szám)
// apró, oldalanként és munkamenetenként eltérő, de egy oldalon belül STABIL zajt ad – így a
// követők nem tudnak oldalakon át azonos azonosítót számolni, a látható tartalom viszont nem változik.
'use strict';

function farbleScript(seed) {
  return `(function(SEED){
  if (window.__gbFp) return;
  try { Object.defineProperty(window, '__gbFp', { value: true }); } catch(e) { return; }
  function prng(s){ return function(){ s |= 0; s = s + 0x6D2B79F5 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  // a natív függvényt Proxy-val csomagoljuk: a toString() továbbra is „[native code]”-ot ad
  function hook(obj, name, fn){
    try { var d = Object.getOwnPropertyDescriptor(obj, name); if (!d || typeof d.value !== 'function') return;
      d.value = new Proxy(d.value, { apply: function(t, th, a){ return fn(t, th, a); } });
      Object.defineProperty(obj, name, d);
    } catch(e){}
  }
  function hookGet(obj, name, fn){
    try { var d = Object.getOwnPropertyDescriptor(obj, name); if (!d || !d.get) return;
      d.get = new Proxy(d.get, { apply: function(t, th, a){ return fn(Reflect.apply(t, th, a), th); } });
      Object.defineProperty(obj, name, d);
    } catch(e){}
  }
  // determinisztikus pixelzaj: ugyanarra a képre mindig ugyanaz a kimenet (átlagolással sem szűrhető ki)
  function noisePixels(data, w){
    var n = data.length; if (!n) return;
    var h = SEED ^ n; for (var i = 0; i < n; i += Math.max(1, (n / 64) | 0)) h = Math.imul(h ^ data[i], 16777619);
    var r = prng(h), cnt = Math.max(1, Math.min(48, (n / 4096) | 0));
    for (var k = 0; k < cnt; k++) { var p = ((r() * (n >> 2)) | 0) << 2, c = (r() * 3) | 0; if (data[p + 3]) data[p + c] ^= 1; }
  }
  function apply(W){
    try {
      var C2D = W.CanvasRenderingContext2D && W.CanvasRenderingContext2D.prototype;
      var origGID = C2D && C2D.getImageData;
      if (C2D) hook(C2D, 'getImageData', function(t, th, a){ var img = Reflect.apply(t, th, a); try { noisePixels(img.data, img.width); } catch(e){} return img; });
      var HCE = W.HTMLCanvasElement && W.HTMLCanvasElement.prototype;
      function farbledCopy(cv){
        var w = cv.width, h = cv.height;
        if (!w || !h || w * h > 4000000) return null;
        var c2 = W.document.createElement('canvas'); c2.width = w; c2.height = h;
        var x = c2.getContext('2d'); if (!x) return null;
        x.drawImage(cv, 0, 0);
        var img = origGID.call(x, 0, 0, w, h); noisePixels(img.data, w); x.putImageData(img, 0, 0);
        return c2;
      }
      if (HCE && origGID) {
        hook(HCE, 'toDataURL', function(t, th, a){ try { var c = farbledCopy(th); if (c) return Reflect.apply(t, c, a); } catch(e){} return Reflect.apply(t, th, a); });
        hook(HCE, 'toBlob', function(t, th, a){ try { var c = farbledCopy(th); if (c) return Reflect.apply(t, c, a); } catch(e){} return Reflect.apply(t, th, a); });
      }
      [W.WebGLRenderingContext, W.WebGL2RenderingContext].forEach(function(G){
        if (!G) return;
        hook(G.prototype, 'readPixels', function(t, th, a){ var r = Reflect.apply(t, th, a); try { var px = a[6]; if (px && px.length && px.BYTES_PER_ELEMENT === 1) noisePixels(px, a[2]); } catch(e){} return r; });
      });
      // hang: AudioBuffer / AnalyserNode kimenetek apró, stabil zajjal
      var seen = new WeakSet();
      function noiseFloat(arr){
        if (!arr || seen.has(arr)) return; seen.add(arr);
        var r = prng(SEED ^ arr.length);
        for (var i = 0; i < arr.length; i += 1 + ((r() * 7) | 0)) arr[i] = arr[i] + (r() - 0.5) * 1e-7;
      }
      var AB = W.AudioBuffer && W.AudioBuffer.prototype;
      if (AB) {
        hook(AB, 'getChannelData', function(t, th, a){ var r = Reflect.apply(t, th, a); try { noiseFloat(r); } catch(e){} return r; });
        hook(AB, 'copyFromChannel', function(t, th, a){ var r = Reflect.apply(t, th, a); try { var dst = a[0]; var rr = prng(SEED ^ dst.length); for (var i = 0; i < dst.length; i += 7) dst[i] += (rr() - 0.5) * 1e-7; } catch(e){} return r; });
      }
      var AN = W.AnalyserNode && W.AnalyserNode.prototype;
      if (AN) hook(AN, 'getFloatFrequencyData', function(t, th, a){ var r = Reflect.apply(t, th, a); try { var d = a[0], rr = prng(SEED ^ d.length); for (var i = 0; i < d.length; i++) d[i] += (rr() - 0.5) * 0.1; } catch(e){} return r; });
      // CPU-szám: a valódi és 2 közötti, oldalanként más érték (Brave is így farbling-ol)
      var NP = W.Navigator && W.Navigator.prototype;
      if (NP) hookGet(NP, 'hardwareConcurrency', function(v){ if (!(v > 2)) return v; return 2 + (SEED % (v - 1)); });
      // az azonos eredetű about:blank keretek (ahol a preload nem fut) is kapják meg a védelmet –
      // ez a megkerülés gyakori trükkje az ujjlenyomat-scripteknek
      var IF = W.HTMLIFrameElement && W.HTMLIFrameElement.prototype;
      function child(w){ try { if (w && !w.__gbFp) { Object.defineProperty(w, '__gbFp', { value: true }); apply(w); } } catch(e){} return w; }
      if (IF) {
        hookGet(IF, 'contentWindow', function(w){ return child(w); });
        hookGet(IF, 'contentDocument', function(d){ try { if (d) child(d.defaultView); } catch(e){} return d; });
      }
    } catch(e){}
  }
  apply(window);
})(${seed >>> 0});`;
}

module.exports = { farbleScript };
