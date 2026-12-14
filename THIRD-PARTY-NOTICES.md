# Third-party notices

Rune's own code is MIT licensed ([LICENSE](LICENSE)). It is built with, and in places ships, other
people's work under their own licenses. Here they are.

## Shipped inside Rune

| What | Where | License |
|---|---|---|
| [Electron](https://www.electronjs.org/) and Chromium | every desktop package | MIT, plus Chromium's licenses: `LICENSE.electron.txt` and `LICENSES.chromium.html` are installed next to Rune |
| npm packages bundled into the app and the desktop shell | `app/`, `desktop/` | Mostly MIT, ISC, BSD and Apache-2.0; each package's own license is in its folder under `node_modules`. node-forge is used under its BSD-3-Clause option. |
| IBM Plex Mono, IBM Plex Serif, Silkscreen and Space Grotesk fonts (via `@expo-google-fonts`) | the app | [SIL Open Font License 1.1](https://openfontlicense.org/) |
| [Leaflet](https://leafletjs.com/), [MapLibre GL JS](https://maplibre.org/) | the maps | BSD-2-Clause, BSD-3-Clause |
| [esptool-js](https://github.com/espressif/esptool-js) 0.7.1 (includes pako) | `app/src/flasher/vendor/` | Apache-2.0 ([esptool-js-LICENSE](app/src/flasher/vendor/esptool-js-LICENSE)); pako is MIT AND Zlib |
| Expo app template | the scaffolding of `app/` | MIT, text below |
| [ESP-IDF](https://github.com/espressif/esp-idf), including NimBLE | the firmware images built from `firmware/` | Apache-2.0 |
| 8x8 screen font, converted from the `drdos8x8` console font in the Linux [kbd](https://kbd-project.org/) package | `firmware/*/main/font8x8.h` | bitmap font data, as distributed with kbd |

## Device pictures

`app/assets/devices/*-stock.webp` are AI-generated illustrations of the devices Rune works with,
made for Rune and not covered by its MIT license. The devices, product names and logos shown
(Flipper Zero, Steam Deck, uConsole, AWOK Dual C5, Marauder, Biscuit and others) are trademarks of
their makers. Rune is not affiliated with or endorsed by them. See [TRADEMARKS.md](TRADEMARKS.md).

## Map data

Map tiles come from [OpenStreetMap](https://www.openstreetmap.org/copyright) (© OpenStreetMap
contributors, ODbL) and [OpenFreeMap](https://openfreemap.org) / [OpenMapTiles](https://www.openmaptiles.org/).
Street data comes from OpenStreetMap through the Overpass API. The maps show these credits.

## The ADS-B decoder (separate download)

`Rune-adsb-linux-*.tar.gz` (also inside `Rune-SteamDeck.zip`) is a separate program that Rune
starts and reads from; it is not part of Rune's MIT-licensed code. It holds:

| What | License |
|---|---|
| [dump1090-fa](https://github.com/flightaware/dump1090) by FlightAware | GPL-2.0-or-later |
| librtlsdr ([rtl-sdr](https://osmocom.org/projects/rtl-sdr)) | GPL-2.0-or-later |
| libhackrf ([HackRF](https://github.com/greatscottgadgets/hackrf)) | GPL-2.0-or-later |
| [libusb](https://libusb.info/) | LGPL-2.1-or-later |
| ncurses / libtinfo | X11-style (MIT-like) |

Every bundle carries the license texts in `rune-adsb/licenses/` and the exact versions in
`rune-adsb/SOURCES.txt`. The complete corresponding source code for each release is attached to
that release as `Rune-adsb-source.tar.gz`, built by `scripts/build-adsb.sh`.

## Installed on request, not shipped

`setup/` can install [Kismet](https://www.kismetwireless.net/) (GPL-2.0) from its own packages.
Rune doesn't include it.

## Expo app template license

```
The MIT License (MIT)

Copyright (c) 2015-present 650 Industries, Inc. (aka Expo)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
