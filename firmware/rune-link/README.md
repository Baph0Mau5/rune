# Rune Link

Firmware for the Rune Link dongle: an ESP32-C5 or ESP32-S3 on USB that holds Bluetooth links to
your boards for Rune, and raises the phone hotspot (Avicide photos, Settings > API Keys > Add API keys).
Rune talks to it over USB serial in JSON lines (`main/proto.c`).

The phone hotspot pages come from `desktop/` in this repo (`portal-bg.jpg`, `keys-page.html`), the
same files Rune serves when it runs the hotspot on the computer itself.

## Build

Needs ESP-IDF v5.5.6:

```
. ~/esp/esp-idf/export.sh
./build.sh lilygo-t-dongle-c5      # or lilygo-t-dongle-s3, xiao-esp32c5, xiao-esp32s3, all
```

Output: `build/<board>/rune-link.bin`, with the bootloader, partition table and `flash_args`.

## Flash

The easy way: Rune's Flasher page (Flasher > Flash a board, pick Rune Link) or the public web
flasher at https://baph0mau5.github.io/sigil-flasher/ in Chrome, Edge or Brave. Both detect the
dongle, back it up, flash Rune Link alone or the T-Dongle bundle, and keep its pairings when it
already runs Rune Link or Sigil. Every Rune release builds the images (`scripts/build-runelink.sh`,
attached as `rune-link-firmware.zip`); sigil-sense's `flasher/publish.sh` puts them on the site.

From a checkout:

```
./flash.sh lilygo-t-dongle-c5 /dev/ttyACM0
```

It asks the chip what it is and backs up the whole flash first, to `RUNE_LINK_BACKUPS` or
`~/Documents/Rune/firmware/backups`. Close Rune first, since it holds the dongle's port.

A T-Dongle running the bundle (Rune Link and sigil-sense in one image, switchable) is built and
flashed from `../tdongle-bundle` (`./build.sh c5|s3`, `./flash.sh c5|s3 <port>`), which builds this
folder and `../sigil-sense` together.

Rune needs Rune Link 0.4.0 or later for the photo hotspot, and 0.5.0 or later for the API keys page.
