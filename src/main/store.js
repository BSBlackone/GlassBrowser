// Egyszerű JSON tárolók (beállítások, előzmények, könyvjelzők, munkamenet) késleltetett mentéssel
'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

class JsonStore {
  constructor(name, defaults) {
    this.file = path.join(app.getPath('userData'), name + '.json');
    this.defaults = defaults;
    let data = null;
    try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch {}
    this.data = data && typeof data === 'object' ? (Array.isArray(defaults) ? data : Object.assign(structuredClone(defaults), data)) : structuredClone(defaults);
    this.timer = null;
  }
  // Késleltetett mentés: a lemezre írás aszinkron (nem akasztja meg a felületet nagy fájloknál, pl.
  // 15 000 elemes előzmények), a kilépéskori flush() pedig szinkron. A gen számláló gondoskodik róla,
  // hogy egy lassú, korábbi aszinkron írás ne írhassa felül egy későbbi (újabb) mentés eredményét.
  save(delay = 600) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flushAsync(), delay);
  }
  serialize() {
    if (this.prepare) try { this.prepare(); } catch (e) { console.error('mentés előkészítése', this.file, e.message); }
    return JSON.stringify(this.data);
  }
  flushAsync() {
    clearTimeout(this.timer); this.timer = null;
    let txt; try { txt = this.serialize(); } catch (e) { console.error('mentés', this.file, e.message); return; }
    const gen = this.gen = (this.gen || 0) + 1;
    const tmp = `${this.file}.${gen}.tmp`;
    fs.promises.writeFile(tmp, txt)
      .then(() => { if (gen === this.gen) return fs.promises.rename(tmp, this.file); return fs.promises.unlink(tmp); })
      .catch(e => { fs.promises.unlink(tmp).catch(() => {}); console.error('mentés', this.file, e.message); });
  }
  flush() {
    clearTimeout(this.timer); this.timer = null;
    this.gen = (this.gen || 0) + 1; // a még futó aszinkron írások már nem nevezhetik át a fájljukat
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, this.serialize());
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('mentés', this.file, e.message); }
  }
}

const SEARCH = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s', suggest: 'https://suggestqueries.google.com/complete/search?client=firefox&hl=hu&q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s', suggest: 'https://search.brave.com/api/suggest?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s', suggest: 'https://duckduckgo.com/ac/?type=list&q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s', suggest: 'https://api.bing.com/osjson.aspx?query=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/do/search?q=%s', suggest: null },
};

let stores = null;
function init() {
  if (stores) return stores;
  stores = {
    settings: new JsonStore('settings', {
      search: 'google',
      startup: 'restore', // restore | newtab
      adblock: true,
      cosmetic: true,
      annoyances: true, // süti-értesítések és zavaró elemek
      fingerprint: true, // Brave-féle fingerprinting elleni védelem (farbling)
      trackingLinks: true, // követő átirányítók átugrása + követő paraméterek levágása
      cname: true, // álcázott (CNAME) követők leleplezése
      allow: [], // oldalak, ahol a blokkoló ki van kapcsolva
      bookmarksBar: true,
      sleepTabs: true, // a régóta nem használt fülek alvó állapotba kerülnek (memória)
      sleepMinutes: 5,
      preconnect: true,
      smoothScroll: true,
      ytQuality: '1080',
      ytCompat: false, // YouTube kompatibilis mód: YouTube-on nincsenek uBO scriptletek / fingerprint-zaj (a lejátszó-őr kapcsolja be, ha a lejátszó nem indul)
      gpu: 'auto', // grafikus gyorsítás: auto | safe (hardveres videódekódolás nélkül) | off – újraindításkor él
      downloadDir: '',
      askDownload: false,
      theme: { preset: 'glass' }, // saját téma: kiemelő színek, háttér, üveg (lásd ui/theme.js)
      effects: false, // animált aurora háttér – alapból KI: folyamatos újrarajzolás = processzor/GPU
      perms: {}, // origin -> { media: true, geolocation: false, ... }
      blockedTotal: 0,
      importOffered: false,
      extDisabled: {}, // kikapcsolt bővítmények: id -> { name, version, path, description }
      extPinned: null, // a felső sávra kitűzött bővítmények (null: még nem állította be → mind)
      savedBytes: 0,
      shortcuts: [
        { title: 'YouTube', url: 'https://www.youtube.com/' },
        { title: 'Google', url: 'https://www.google.com/' },
        { title: 'GitHub', url: 'https://github.com/' },
        { title: 'Gmail', url: 'https://mail.google.com/' },
        { title: 'Facebook', url: 'https://www.facebook.com/' },
        { title: 'Wikipédia', url: 'https://hu.wikipedia.org/' },
      ],
      hiddenTop: [], // elrejtett „gyakran látogatott” csempék (origin lista)
    }),
    history: new JsonStore('history', []),
    bookmarks: new JsonStore('bookmarks', []),
    session: new JsonStore('session', { windows: [] }),
    downloads: new JsonStore('downloads', []),
  };
  // egy váratlan leállás után maradt félkész aszinkron mentések takarítása
  try { const dir = app.getPath('userData'); for (const f of fs.readdirSync(dir)) if (/\.json\.\d+\.tmp$/.test(f)) fs.unlink(path.join(dir, f), () => {}); } catch {}
  // migráció: a korábbi, kézzel nem állított alvás-értékeket (régi 30, majd 8 perc) levisszük
  // a takarékosabb 5 percre, hogy a tétlen fülek hamarabb felszabadítsák a memóriát
  const sd = stores.settings.data;
  if (sd.sleepMinutes === 30 || sd.sleepMinutes === 8) { sd.sleepMinutes = 5; stores.settings.save(); }
  // migráció (1.1.32): az animált háttér folyamatosan rajzolt (üres lapon is ~10% CPU) – egyszer
  // mindenkinél kikapcsoljuk; a beállításokban vissza lehet kapcsolni
  // migráció (1.1.42): az 1.1.40–41 lejátszó-őre a YouTube saját „Hiba történt” üzenetére is
  // bekapcsolta a kompatibilis módot, ami után a videó közbeni reklámok megjelentek és hibára
  // futottak. Egyszer mindenkinél visszaállítjuk (ha kell, a lejátszó-őr újra bekapcsolja).
  if (!sd.ytCompatReset142) { sd.ytCompat = false; sd.ytCompatReset142 = true; stores.settings.save(); }
  if (!sd.effectsOff132) { sd.effects = false; sd.effectsOff132 = true; stores.settings.save(); }
  return stores;
}
function flushAll() { if (stores) for (const k in stores) stores[k].flush(); }

module.exports = { init, flushAll, SEARCH, get: () => init() };
