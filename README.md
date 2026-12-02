# GlassBrowser

Gyors, Chromium alapú böngésző a Glass alkalmazások (GlassShare, GlassHub) üveg stílusában.

- **GlassShield** – beépített hirdetés- és követésblokkoló a **Brave motorjával** ([adblock-rust](https://github.com/brave/adblock-rust)) és a Brave saját listakatalógusával (EasyList, EasyPrivacy, uBlock Origin, Brave listák, süti-értesítések, magyar hufilter). A uBlock Origin scriptlet-könyvtára is be van töltve (mint a Brave-ben), így a uBO/Brave YouTube-szabályai a lejátszó válaszaiból szedik ki a reklámokat. Hálózati blokkolás (service worker kérések is) + elrejtő és procedurális szabályok + scriptletek minden keretben, iframe-ekben is (pl. YouTube hirdetések), CNAME-felfedés, követő linkek/paraméterek tisztítása (Brave debounce + query filter), fingerprinting elleni védelem (Brave-féle farbling). 6 óránként frissül.
- **Chrome bővítmények** – telepítés közvetlenül a Chrome Web Store-ból, bővítménygombok a címsorban.
- **YouTube letöltés** – a videók alatt „Letöltés” gomb formátumválasztóval (4K…480p, MP3, M4A, WAV); a GlassHub GlassDownload része tölti le (`glasshub://download?url=…&q=…`).
- **Adatok importálása** – Chrome, Brave, Edge, Opera (GX), Vivaldi, Arc, Yandex, Chromium és Firefox (Zen, LibreWolf, Waterfox): könyvjelzők, előzmények, jelszavak, sütik (bejelentkezések), bővítmények, kereső. Fájlból: jelszavak CSV, könyvjelzők HTML. Első indításkor az új lap felajánlja.
- **Jelszókezelő** – mentés felajánlása bejelentkezés után, automatikus kitöltés, fióklista a mezőn, CSV import/export; a rendszer kulcstartójával titkosítva (Windows DPAPI, macOS Keychain).
- **Gyorsaság** – GPU raszterizálás, QUIC, párhuzamos letöltés, előre kapcsolódás, alvó lapok, gyors indulás (csak az aktív lap töltődik be).
- **Saját témák** – Beállítások → Megjelenés: 6 kész téma (GlassShare, Óceán, Naplemente, Smaragd, Rózsa, Éjfél), saját kiemelő színek és háttérszín, a háttérszínek erőssége, az üveg fedettsége és elmosása, élő előnézettel. A téma csak CSS-változókat állít (nincs animáció, nincs folyamatos rajzolás).
- Fülek húzással, könyvjelzősáv, előzmények, letöltéskezelő, keresés az oldalon, inkognitó ablak, munkamenet visszaállítás, önfrissítés.

## Fejlesztés

```
npm ci                 # az adblock-rs Rusttal fordul (cargo kell)
npm run build:adblock  # Brave szűrőmotor a resources/adblock mappába
npm start
```

Build: a GitHub Actions `Build` munkafolyamat Windows telepítőt (`GlassBrowser-Setup-X.exe`) és macOS dmg-t készít. Kiadás: Actions → Build → Run workflow → „Kiadás létrehozása” bepipálva (a tag a `package.json` verziója).

## Kapcsolat a GlassHubbal

- A böngésző induláskor megírja a `%LOCALAPPDATA%\Glass\browser.json` (macOS: `~/Library/Application Support/Glass/browser.json`) fájlt: verzió + exe útvonal. A GlassHub ebből indítja és frissíti.
- `GlassBrowser.exe --check-update`: frissítés keresése azonnal.
