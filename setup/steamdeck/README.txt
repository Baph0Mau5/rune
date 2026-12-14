RUNE FOR STEAM DECK
===================

1. In Desktop Mode (Steam button > Power > Switch to Desktop), open this folder.
2. Double-click "Install Rune". If the Deck asks whether to run or trust it, choose Continue / Execute.
   (Or open Konsole in this folder and type:  bash install-steamdeck.sh)
3. A window opens and walks you through it. Press Enter to answer "yes" to each question.
   Steam closes for a few seconds while Rune is added to the library, then opens again.
4. Switch back to Gaming Mode: Library > Non-Steam > Rune.

In Gaming Mode
  - Controls: D-pad or left stick moves through the menu, A opens, B goes back, L1 / R1 switch
    tabs, X hides the menu, Y switches privacy mode, the right stick scrolls, Menu (three lines)
    jumps to Drive. The bottom bar shows them, and its buttons can be tapped too.
  - Touch the screen, or use the right trackpad as a mouse (press it to click).
  - Steam + X shows the on-screen keyboard.
  - Steam button > Exit Game closes Rune.
  - The buttons need a gamepad layout: on Rune's page, controller icon > Controller Layout >
    Templates > "Gamepad with Mouse Trackpad" (not "Web Browser", which turns them into keys).

USB boards (ESP32, Rune Link dongles) need an admin password, once. The installer explains it and
helps you make one if the Deck does not have one yet.

ADS-B (aircraft, with an RTL-SDR or HackRF): the installer offers it. To add it later, in Konsole:
  bash ~/.local/share/rune/setup/install-adsb.sh
(Rune puts that script there; War Rig > ADS-B shows the same command.)

Updates: Settings > Updates inside Rune. Remove Rune:
  bash ~/.local/share/rune-steamdeck/install-steamdeck.sh --remove
Something wrong? The log is in ~/.local/share/rune-steamdeck/rune.log
