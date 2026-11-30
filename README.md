# GlassBrowser

Gyors, Chromium alapú böngésző a Glass alkalmazások (GlassShare, GlassHub) üveg stílusában.

- **GlassShield** – beépített hirdetés- és követésblokkoló a **Brave motorjával** ([adblock-rust](https://github.com/brave/adblock-rust)) és a Brave saját listakatalógusával (EasyList, EasyPrivacy, uBlock Origin, Brave listák, süti-értesítések, magyar hufilter). Hálózati blokkolás + elrejtő szabályok + scriptletek (pl. YouTube hirdetések). Naponta frissül.
- **Chrome bővítmények** – telepítés közvetlenül a Chrome Web Store-ból, bővítménygombok a címsorban.
- **YouTube letöltés** – a videók alatt „Letöltés” gomb formátumválasztóval (4K…480p, MP3, M4A, WAV); a GlassHub GlassDownload része tölti le (`glasshub://download?url=…&q=…`).
- **Gyorsaság** – GPU raszterizálás, QUIC, párhuzamos letöltés, előre kapcsolódás, alvó lapok, gyors indulás (csak az aktív lap töltődik be).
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
