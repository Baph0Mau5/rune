```text
                                                      @_
                                                     _@@
                                                    J@@`@_
                                                   @ @@@@@
                                                _ @@@@@@@@_@
                                                @@ @@@@@@@@@@
                               _@@@@@@@@@@_     @@@@@@ @@@@#     _j@@@@7@@@@_
                             @@[          ]@@    @@@T   7@@@   j@[           7@_
                           @@`               @@  7@@@@_@@@@[ _@[               7@
                          @@    *#@@@@@@@@@@_ @@   7@@@@@`   @` _@@@@@@@@@@*-   @@
                          @@   j@@@@@@@@@@@@@@@@     /@     J@@@@@@@@@@@@@@@@_   }
                          @@ @@@@@@@@@@{@@@@@@@@@@@777777@@@@@@@@@@@@`@_@`@"@@@_ @
                          J@@@]_@@@@@@@@@@CJ@@#`             7@@@7@@@@@@@@@@@@@@@@
                           @@}@@@`      7@@@[     __     __     @@@@[      7@@@@@
                           @@U@@         J@` @@@@@@[     7@@@@@@ @@         @@@@@
                           /@@{@@__     _@`   @@@@_       _@@@@   @@_     _@@@C@@
                             @@7@@]7777[@@   @@[ @@@     @@@`/@@  @@]7777[_@@_@[
                              @@@@@     J@_@_                   _@@@      @@@@
                           j@@@@@@       7@@@@@@@____   ___@@@@@@@@       @@@@@@@
                           @@@@@#         7@@@@@@_@]@[@]@]@@@@@@@@         7@@@@@
                                          _@@@@@@@@@@@@@@@@@@@@@@_
                                        @@@@x _@@@@@@@@@@@@@@@  @@@@u
                                       @@@@x  @@_   `[[[`  _@@@ >@@@@_
                                      7@@@     @C @@@  _@@C @`    _@@@"
                                     J@@@@C_       @_@@@@@      , @@@@@
                                     #[@@@@[     _@@@  J@@@     /l_@@/7L
                                      @@@@@_    7777@@7@7777"   _7@@@@
                                      7`@@@@_@       @@C      J@X@@@ 7
                                        7@@@@@j@      #     @_j@@@@@
                                          @`@@@@/@@       @ @@@@C@@
                                            J@U@@@@@    @@@@@@@@
                                             ` @@@}@@  J@}@@@`
                                                 @@@@@ L@@@@
                                                  "@@@@@@ [
                                                     @@@
                                                     J@
```

<div align="center">

# RUNE

**One app for every radio you own. Okay, most of them.**

Sigil boards · Rune Link · Flippers · RTL-SDRs · LoRa · ADS-B &nbsp;—&nbsp; Linux desktop, uConsole and Steam Deck

[Install](#install) · [What it does](#what-it-does) · [Windows](#windows) · [Steam Deck](#steam-deck) · [uConsole](#on-the-uconsole) · [Building](#building) · [Releasing](#releasing)

</div>

<br>

![Rune's main menu: seven sections down the left, the sigil staring at you from the right](docs/images/menu.webp)

Oh good, you're reading the README. Nobody reads the README. Most people paste the install command,
hit enter, and open an issue titled "doesnt work" with no other words in it. You are better than
that. Probably.

So here's the deal. You have a drawer full of gadgets: a Marauder, a Flipper, two dongles you
bought at 2 a.m., an SDR still in the bag. Every one of them speaks its own dialect, logs its own
way and wants its own app. **Rune is the one app.** Plug them in or pair them over Bluetooth, press
one button, and everything they hear lands in one drive: one map, one log, one upload to WiGLE.

It listens. That's all it does. Nothing in Rune transmits attack frames, so you get to keep being
the good guy in this story.

## What it does

### Drive: one button, every radio

Press **Start everything** and every connected source starts at once: Sigil boards over Bluetooth
or USB, this computer's Wi-Fi card in monitor mode, its Bluetooth, an RTL-SDR on rtl_433, the
Flipper's Sub-GHz radio and a LoRa receiver. Rune picks the best GPS fix from whichever device has
one, stamps every sighting with it and drops the repeats. The live page shows the map, each
board's counts and the access points as they arrive. You'll stare at it like it's a fish tank.
Everybody does.

![Rune's Drive page during a wardrive: live map, three boards, access points streaming in](docs/images/drive-live.webp)

### The map

![The Map tab: Wi-Fi in green, Bluetooth in cyan, drawn where each device heard it strongest](docs/images/map.webp)

Each dot is placed where it was heard strongest, which is Rune's best guess at where the thing
actually is. Wi-Fi is green, Bluetooth cyan, Sub-GHz pink, LoRa amber. Filter by device ("what did
*just* the Marauder see?"), by radio, or clear it and start over. The logs on disk keep everything
either way.

### SIGINT: every drive you've ever done

![SIGINT heat map of past drives across a city, with search](docs/images/sigint.webp)

The SIGINT tab reads every log you've ever saved, from the master log, Rune's own drives, Sub-GHz,
LoRa and ADS-B, and draws all of it at once: a heat map, the routes you drove and the points
themselves. Search a MAC, an SSID, a Sub-GHz protocol or a LoRa node name, and every place it was
ever seen lights up. The same tab keeps the **Suspicious** list (trackers that follow you,
surveillance gear, skimmers), **Avicide** (confirm a camera with a photo from your phone) and your
own **alert list** of devices to watch for.

Yes, it's a little unsettling how much is out there. That's kind of the point.

### War Rig: your boards, all of them

![War Rig showing three connected Sigil boards with their GPS, battery and counts](docs/images/warrig-wifi.webp)

Pair Sigil boards straight from Rune, over this computer's Bluetooth or through a
[Rune Link](firmware/rune-link) dongle that holds the links and leaves your own Bluetooth free for
scanning. Each board gets a card with its chip, role, GPS, battery and what it's seen. War Rig is
also home to Sub-GHz (Flippers and the SDR), ADS-B (aircraft through dump1090), LoRa (Meshtastic,
MeshCore and LoRaWAN), a channel planner and a spectrum view.

### Flash and update boards without leaving the app

![Over-the-air updates for sigil-sense boards](docs/images/flasher-ota.webp)

The Flasher tab puts sigil-sense on a new board over USB, and backs up the old firmware first,
because you *will* want it back one day. Boards that already run sigil-sense update **over the
air**: over the Bluetooth link they already have (slow, works in a parking lot) or over Wi-Fi
(seconds per board). A build that fails to boot is rolled back by the board itself. No bricks,
no tears.

### API keys from your phone, not your thumbs

<table>
<tr>
<td width="68%"><img src="docs/images/settings-keys.webp" alt="Settings, API Keys: saved keys show only their last four characters"></td>
<td width="32%"><img src="docs/images/keys-phone.webp" alt="The phone page after the keys are saved"></td>
</tr>
</table>

Typing a 40-character WiGLE token on a Steam Deck is a war crime. So, Settings > API Keys >
**Add API keys**: Rune opens a short-lived Wi-Fi hotspot, on a Rune Link dongle (0.5.0 or later)
or, without one, on the computer itself (needs dnsmasq; the computer leaves its usual Wi-Fi while
it runs). Copy your keys on the phone first, since the hotspot has no internet. Scan the first
code to join, then the second to open the page. Paste, press Save, and you're done: the keys go
into the system keyring, the hotspot shuts itself off, and Rune only ever shows you the last four
characters again. The page only takes a Save from the phone that scanned the code.

### Privacy mode

![Privacy mode: the map and coordinates hidden](docs/images/map-privacy.webp)

Streaming? Showing off at a meetup? Press **P** (or **Y** on a Steam Deck) and the maps,
coordinates and anything else that says where you live go dark. The numbers keep counting
underneath. Press it again when the coast is clear.

### And the rest

- **Streets.** Download a region's streets, see which ones you've already driven, and get a route
  that covers the ones you haven't. Exports GPX.
- **Profile.** Every network, device, aircraft and kilometre earns XP. There are 60 levels and
  board skins to unlock, and yes, it's exactly as motivating as it sounds.
- **Uploads.** WiGLE, WDGWars and WarDrift, plus endpoints of your own (HTTPS only).
- **Updates.** Settings > Updates checks, downloads, verifies and restarts. See [Updates](#updates).
- **Themes.** Settings > Theme: your own colours, background (a gradient, a tint, your own
  picture), some flare (scanlines, grain), a font (UMBRAVOX's pixel lettering or your own) and
  UMBRAVOX's rites (the Grimoire Seal, wards, titles out of runes, the Grimoire frame), saved and shared as a
  file. It still looks like Rune no matter how hard you try. See [docs/theming.md](docs/theming.md).

<p align="center"><img src="docs/images/profile-levels.webp" alt="Profile, Levels: XP for each kind of find and the unlocks" width="80%"></p>

## Install

One command. It figures out your system, downloads the right package, checks it and installs it.
No GitHub account, no tokens, no secret handshake. You just need `curl`, which you almost
certainly have.

```sh
curl -fsSLO https://github.com/Baph0Mau5/rune/releases/latest/download/install.sh && bash install.sh
```

It asks for your password to install the package, then offers the optional radio tools (Bluetooth,
rtl_433, gpsd, iw, the street-map importer) and ADS-B. Run it again any time to update. Yes,
piping the internet into bash is how all the cool kids get hurt; this one downloads to a file
first, so read `install.sh` before you run it. We would.

### Downloads

Rather click things? Grab the file for your system from the
[latest release](https://github.com/Baph0Mau5/rune/releases/latest).

| System | Download | Install it with |
|---|---|---|
| Ubuntu, Debian, Pop!_OS, Mint | [Rune-ubuntu-amd64.deb](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-ubuntu-amd64.deb) | `sudo apt install ./Rune-ubuntu-amd64.deb` |
| Kali Linux | [Rune-kali-amd64.deb](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-kali-amd64.deb) | `sudo apt install ./Rune-kali-amd64.deb` |
| Parrot OS | [Rune-parrot-amd64.deb](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-parrot-amd64.deb) | `sudo apt install ./Rune-parrot-amd64.deb` |
| Fedora | [Rune-fedora-x86_64.rpm](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-fedora-x86_64.rpm) | `sudo dnf install ./Rune-fedora-x86_64.rpm` |
| Arch, Manjaro, EndeavourOS, Omarchy | [Rune-arch-x86_64.pkg.tar.zst](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-arch-x86_64.pkg.tar.zst) | `sudo pacman -U Rune-arch-x86_64.pkg.tar.zst` |
| uConsole (Debian, Kali ARM, Raspberry Pi OS) | [Rune-uconsole-arm64.deb](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-uconsole-arm64.deb) | `sudo apt install ./Rune-uconsole-arm64.deb` |
| uConsole (Arch ARM, Omarchy) | [Rune-uconsole-arm64.pkg.tar.zst](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-uconsole-arm64.pkg.tar.zst) | `sudo pacman -U Rune-uconsole-arm64.pkg.tar.zst` |
| uConsole (anything else) | [Rune-uconsole-arm64.AppImage](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-uconsole-arm64.AppImage) | `chmod +x Rune-uconsole-arm64.AppImage && ./Rune-uconsole-arm64.AppImage` |
| Steam Deck (SteamOS) | [Rune-SteamDeck.zip](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-SteamDeck.zip) | unzip, double-click Install Rune (see [Steam Deck](#steam-deck)) |
| Any other x86_64 Linux | [Rune-linux-x86_64.AppImage](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-linux-x86_64.AppImage) | `chmod +x Rune-linux-x86_64.AppImage && ./Rune-linux-x86_64.AppImage` |
| Windows 10/11 (x64) | [Rune-windows-x64-setup.exe](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-windows-x64-setup.exe) | double-click it (see [Windows](#windows)) |
| Windows, no install | [Rune-windows-x64-portable.exe](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-windows-x64-portable.exe) | double-click it, from a USB stick if you like |

The Ubuntu, Kali and Parrot downloads are the same package wearing three hats. Every release also
has `SHA256SUMS.txt`, so you can check what you got: `sha256sum -c --ignore-missing SHA256SUMS.txt`.

The packages put Rune in the app menu and on the `rune` command, and add a udev rule so ESP32
boards and Rune Link dongles open over USB serial without root or a group change. An AppImage
can't add that rule by itself; `install.sh --appimage` sets one up with it.

## Windows

Yes, really. Download **Rune-windows-x64-setup.exe** (or the portable one, which installs nothing)
and double-click it. Windows will show a blue "Windows protected your PC" box, because Rune isn't
signed with a certificate that costs more than your SDR. Click **More info > Run anyway**.

What works on Windows:

- **Boards through a Rune Link.** Plug a Rune Link dongle into a USB port and it holds the Bluetooth
  links to your Sigil boards, Biscuits and Flippers: scan, pair, connect, wardrive, all of it. Plug
  in more than one and assign boards to each, same as on Linux.
- **Boards on USB.** Sigil boards and T-Dongles plugged in by USB open by themselves (Espressif's
  driver comes with Windows 10 and 11, nothing to install).
- The map, streets, debriefs, uploads and API keys (kept encrypted by Windows for your account).

What doesn't, yet: Windows' own Bluetooth for boards (use a Rune Link), and the radios on the
computer itself (Wi-Fi capture, SDRs, ADS-B, gpsd). Those still want Linux. Updates on Windows mean
downloading the new installer; Settings > Updates only installs by itself on Linux.

## Steam Deck

![Rune in Gaming Mode on a Steam Deck, with controller buttons in the bottom bar](docs/images/deck-map.webp)

Rune runs in Gaming Mode as an entry in your Steam library, and you never have to touch a
terminal. Your Deck has wanted a job for a while now.

1. Switch to Desktop Mode (Steam button > Power > Switch to Desktop).
2. In the browser, download **Rune-SteamDeck.zip** from the
   [latest release](https://github.com/Baph0Mau5/rune/releases/latest/download/Rune-SteamDeck.zip).
3. Open it in Downloads, extract it and double-click **Install Rune**. Press Enter to say "yes" to
   each question.
4. Back in Gaming Mode: Library > Non-Steam > Rune.

The installer (`setup/steamdeck/install-steamdeck.sh`) puts the AppImage in `~/Applications`, adds
Rune to the app menu and to Steam with its artwork (Steam closes for a few seconds while it does
that, don't panic), and offers the USB serial rule for ESP32 boards and Rune Link dongles. The rule
needs an admin password; if your Deck has none, the installer helps you set one. Nothing touches
SteamOS's read-only system, so OS updates leave Rune alone.

**Controls.** Rune starts full screen and runs on the controller: D-pad or left stick through the
menu, **A** open, **B** back, **L1 / R1** switch tabs, **X** hide the menu, **Y** privacy mode,
right stick scrolls, **Menu** jumps to Drive. The bottom bar shows them as tappable buttons. The
touchscreen and right trackpad work too, and Steam + X brings up the keyboard. Use the "Gamepad
with Mouse Trackpad" controller template, **not** "Web Browser", which turns the buttons into keys
and makes everything weird.

Updates work from Settings > Updates, same as any AppImage. To remove it:
`bash ~/.local/share/rune-steamdeck/install-steamdeck.sh --remove`. The log is at
`~/.local/share/rune-steamdeck/rune.log`.

The optional radio tools (rtl_433, gpsd, Kismet) aren't installed on the Deck, because SteamOS
can't take extra system packages without unlocking its read-only system. ADS-B still works: the
installer offers a prebuilt dump1090-fa that lives in your home folder (`setup/install-adsb.sh`,
built by `scripts/build-adsb.sh`, the same package on every distro). The library artwork in
`setup/steamdeck/art` is made from the icon by `scripts/steamdeck-art.sh`.

## On the uConsole

The arm64 packages run on a uConsole with a CM4 or CM5. The extra helpers for the HackerGadgets
AIO v2 are installed with Rune under `/opt/Rune/resources/setup/uconsole/`:

- `install-wifi.sh`: Rune's Wi-Fi capture helper (monitor mode on a USB adapter)
- `install-lora.sh`: the LoRa receiver on the SX1262 (needs a LoRa Tunnel checkout)
- `install-serial.sh`: USB serial access (the packages already do this)

Run them with `sudo bash`. `install.sh` offers the Wi-Fi helper when it spots a uConsole.

## Updates

Settings > Updates checks for a new release and installs it: the right file for your system,
checked against the release checksums, then Rune restarts. Your logs and settings stay put.

No GitHub account needed. GitHub allows 60 update checks an hour from one address without one,
which is about 59 more than anyone needs. If you share an IP with a dorm full of Rune users, paste
a read-only GitHub token under Settings > API Keys > GitHub (Rune updates) and the limit goes away.

A copy that runs from a git checkout updates itself with `git pull` from the same page.

## Building

```sh
cd app && npm ci && cd ../desktop && npm ci
npm start                  # build the page and run Rune from this checkout
npm run dist:linux         # AppImage, .deb, .rpm and pacman packages for x64 and arm64 in desktop/dist
```

Packaging needs `fpm` (`gem install fpm`), `rpmbuild` for the .rpm and `bsdtar` for pacman. On
Arch, the fpm that electron-builder downloads won't start (it wants `libcrypt.so.1`): install fpm
with gem and build with `USE_SYSTEM_FPM=true`.

## Releasing

1. Set the new version in `desktop/package.json` and commit.
2. Tag it with the notes people will see: `git tag -a v1.2.0 -m "What changed"`.
3. `git push origin main v1.2.0`

The Release workflow builds every download on GitHub, names them as above and publishes the
release. Every Rune out there then offers the update under Settings > Updates.

## What's in here

| Path | What |
|---|---|
| `app/` | The interface (Expo + React Native). The desktop build exports it as a web page. |
| `desktop/` | The Linux app (Electron): serial, Bluetooth, GPS, capture, keys, updates. |
| `firmware/rune-link/` | Rune Link: the USB dongle that holds your boards' Bluetooth links and raises the phone hotspot. |
| `firmware/sigil-sense/` | The working copy of the board firmware. Releases for the web flasher are built in the sigil-sense repo. |
| `firmware/tdongle-bundle/` | Rune Link and sigil-sense in one image for the LilyGo T-Dongle, switchable. |
| `setup/` | `install.sh`, the Steam Deck installer and the uConsole helpers. |
| `scripts/` | Build helpers: ADS-B package, Steam artwork. |
| `LICENSE`, `TRADEMARKS.md`, `THIRD-PARTY-NOTICES.md` | MIT for the code, the brand rules, and everyone else's licenses. |

## License

Rune's code is under the [MIT license](LICENSE): use it, fork it, ship it, keep the copyright
notice. That's the whole deal, and it's a good one.

The name and the art are not part of that deal. Rune, Sigil, Baph0Mau5, the icon, the backgrounds
and the device skins stay ours; [TRADEMARKS.md](TRADEMARKS.md) has the list and what you can do
anyway (most things). If you ship your own build, give it your own name. We'd say the same to
ourselves, if we were someone else.

Everything Rune is built on is in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The ADS-B
decoder is a separate GPL program with its own licenses inside, and its full source is attached to
every release as `Rune-adsb-source.tar.gz`.

<br>

<div align="center">

<sub>Rune listens. It never transmits attack frames, and it never will. The screenshots above are a demo drive with made-up networks.<br>
Brought to you by the Cvlt of Baph0Mau5. Code MIT, art and names ours.</sub>

</div>
