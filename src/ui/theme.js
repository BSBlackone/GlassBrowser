// Saját témák: kiemelő színek, háttér-árnyalat és üveg erősség → CSS változók.
// Közös fájl: a böngésző kerete (ui), a felugrók (overlay), a belső glass:// oldalak és a fő folyamat is használja.
// Semmi animáció: a téma csak változókat állít, a Chromium egyszer újrarajzol, utána nincs költsége.
(function (root) {
  'use strict';

  // b1–b4: a háttér négy elmosott színfoltja (aurora). Ha hiányoznak, a kiemelő színekből számoljuk.
  const PRESETS = {
    glass:    { name: 'GlassShare', a1: '#7c5cff', a2: '#22d3ee', a3: '#f472b6', bg: '#07071a', tint: 70, glass: 50, blur: 28, b1: '#6d4bff', b2: '#0ea5e9', b3: '#db2777', b4: '#14b8a6' },
    ocean:    { name: 'Óceán',      a1: '#3b82f6', a2: '#2dd4bf', a3: '#38bdf8', bg: '#04101d', tint: 70, glass: 50, blur: 28, b1: '#2563eb', b2: '#0891b2', b3: '#0d9488', b4: '#1e40af' },
    sunset:   { name: 'Naplemente', a1: '#f97316', a2: '#fb7185', a3: '#facc15', bg: '#130807', tint: 60, glass: 50, blur: 28, b1: '#ea580c', b2: '#e11d48', b3: '#a21caf', b4: '#ca8a04' },
    emerald:  { name: 'Smaragd',    a1: '#10b981', a2: '#a3e635', a3: '#22d3ee', bg: '#03120d', tint: 60, glass: 50, blur: 28, b1: '#059669', b2: '#0f766e', b3: '#65a30d', b4: '#0e7490' },
    rose:     { name: 'Rózsa',      a1: '#ec4899', a2: '#c084fc', a3: '#fb7185', bg: '#12061a', tint: 70, glass: 50, blur: 28, b1: '#db2777', b2: '#9333ea', b3: '#e11d48', b4: '#7c3aed' },
    midnight: { name: 'Éjfél',      a1: '#8b9cf7', a2: '#cbd5e1', a3: '#94a3b8', bg: '#05060a', tint: 30, glass: 40, blur: 24, b1: '#334155', b2: '#1e3a8a', b3: '#312e81', b4: '#0f172a' },
  };
  const DEFAULT_ID = 'glass';
  const HEX = /^#[0-9a-f]{6}$/i;
  const clamp = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

  function rgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function hex(c) { return '#' + c.map(x => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join(''); }
  function mix(a, b, t) { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); }

  // a tárolt (akár hiányos / régi / kézzel szerkesztett) témát érvényes, teljes témává alakítja
  function normalize(t) {
    t = t && typeof t === 'object' ? t : {};
    const base = PRESETS[t.preset] || PRESETS[DEFAULT_ID];
    const out = { preset: PRESETS[t.preset] ? t.preset : (t.preset === 'custom' ? 'custom' : DEFAULT_ID) };
    for (const k of ['a1', 'a2', 'a3', 'bg']) out[k] = HEX.test(t[k] || '') ? t[k].toLowerCase() : base[k];
    out.tint = Math.round(clamp(t.tint, 0, 100, base.tint));
    out.glass = Math.round(clamp(t.glass, 0, 100, base.glass));
    out.blur = Math.round(clamp(t.blur, 0, 48, base.blur));
    // a színfoltok: előre beállított témánál a sajátjai, egyébként a kiemelő színekből
    const own = out.preset !== 'custom' && ['a1', 'a2', 'a3', 'bg'].every(k => out[k] === base[k]);
    out.b1 = own ? base.b1 : mix(out.a1, '#000000', .1);
    out.b2 = own ? base.b2 : mix(out.a2, '#000000', .2);
    out.b3 = own ? base.b3 : mix(out.a3, '#000000', .15);
    out.b4 = own ? base.b4 : mix(out.a1, out.a2, .5);
    return out;
  }

  // a téma CSS változói (név → érték)
  function vars(t) {
    t = normalize(t);
    const k = .3 + t.glass / 50 * .7; // 0 → 0.3×, 50 → 1× (alap), 100 → 1.7×
    const pop1 = mix(mix(t.bg, t.a1, .2), '#ffffff', .04);
    const pop2 = mix(t.bg, '#ffffff', .03);
    return {
      '--a1': t.a1, '--a2': t.a2, '--a3': t.a3,
      '--a1-rgb': rgb(t.a1).join(', '), '--a2-rgb': rgb(t.a2).join(', '), '--a3-rgb': rgb(t.a3).join(', '),
      '--bg': t.bg,
      '--b1': t.b1, '--b2': t.b2, '--b3': t.b3, '--b4': t.b4,
      '--aurora-k': (t.tint / 70).toFixed(3),
      '--glass-k': k.toFixed(3),
      '--blur': t.blur > 0 ? `blur(${t.blur}px) saturate(170%)` : 'saturate(140%)',
      '--pop1-rgb': rgb(pop1).join(', '), '--pop2-rgb': rgb(pop2).join(', '),
      '--pop-a1': Math.min(.97, .62 + .24 * k).toFixed(3), '--pop-a2': Math.min(.98, .66 + .24 * k).toFixed(3),
    };
  }

  function apply(t, el) {
    if (typeof document === 'undefined') return;
    el = el || document.documentElement;
    const v = vars(t);
    for (const n in v) el.style.setProperty(n, v[n]);
  }

  const api = { PRESETS, DEFAULT_ID, normalize, vars, apply, mix };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  root.GBTheme = api;
  // azonnal, még az első kirajzolás előtt: a preload szinkronban hozta a mentett témát (nincs villanás)
  const bridge = root.gb || root.glass;
  if (bridge && bridge.theme) apply(bridge.theme);
  // élő frissítés: a keret és a felugrók a beállítás-üzenetből, a belső oldalak külön „theme” üzenetből
  if (root.gb && root.gb.on) root.gb.on('settings', s => { if (s && s.theme) apply(s.theme); });
  else if (root.glass && root.glass.on) root.glass.on('theme', t => apply(t));
})(typeof window !== 'undefined' ? window : globalThis);
