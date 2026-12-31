// Bridge for the in-app serial port picker (Web Serial requestPort -> our own UI).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sigilDesktop', {
  onSerialPorts(cb) {
    const h = (_e, ports) => cb(ports);
    ipcRenderer.on('serial-ports', h);
    return () => ipcRenderer.removeListener('serial-ports', h);
  },
  chooseSerialPort(id) { ipcRenderer.send('serial-choose', String(id || '')); },
  holdSerial(on) { return ipcRenderer.invoke('serial-hold', !!on); },
});

// Rune desktop file helpers (flasher backups).
contextBridge.exposeInMainWorld('runeDesktop', {
  // Running on a Steam Deck: show controller buttons (L1, R1, B, X, Y) instead of keyboard keys.
  // Rune's version from desktop/package.json, e.g. '1.2.0'.
  version: (() => { try { return String(ipcRenderer.sendSync('app-version') || ''); } catch { return ''; } })(),
  steamDeck: (() => { try { return !!ipcRenderer.sendSync('steam-deck'); } catch { return false; } })(),
  // Running on a ClockworkPi uConsole: War Rig shows the uConsole's picture for this computer.
  uconsole: (() => { try { return !!ipcRenderer.sendSync('uconsole'); } catch { return false; } })(),
  // Open one of Rune's setup commands in a terminal: 'install-adsb', 'install-wifi' or 'install-lora' (desktop/terminal.js).
  runSetup(name) { return ipcRenderer.invoke('setup-run', String(name)); },
  // The text of a setup command ('install-adsb', 'install-wifi', 'install-lora'), to show and copy.
  setupCommand(name) { return ipcRenderer.invoke('setup-command', String(name)); },
  // Copy text to the clipboard: clicking a command on a page copies it.
  copy(text) { return ipcRenderer.invoke('copy-text', String(text)); },
  // Settings > Exit Rune: close Rune (desktop/main.js stops capture and the decoders first).
  quit() { return ipcRenderer.invoke('app-quit'); },
  backupDir() { return ipcRenderer.invoke('backup-dir'); },
  saveBackup(name, data) { return ipcRenderer.invoke('backup-save', String(name), data); },
  listBackups() { return ipcRenderer.invoke('backup-list'); },
  readBackup(name) { return ipcRenderer.invoke('backup-read', String(name)); },
  openBackups() { return ipcRenderer.invoke('backup-open'); },
  driveDir() { return ipcRenderer.invoke('drive-dir'); },
  driveAppend(name, text) { return ipcRenderer.invoke('drive-append', String(name), String(text)); },
  openDrives() { return ipcRenderer.invoke('drive-open'); },
  trackAppend(name, text) { return ipcRenderer.invoke('track-append', String(name), String(text)); },
  openTracks() { return ipcRenderer.invoke('track-open'); },
  subghzAppend(name, text) { return ipcRenderer.invoke('subghz-append', String(name), String(text)); },
  openSubghz() { return ipcRenderer.invoke('subghz-open'); },
  // LTE cells from sigil-scope boards (app/src/cells/store.ts).
  cellsAppend(name, text) { return ipcRenderer.invoke('cells-append', String(name), String(text)); },
  cellsUploadAppend(name, text) { return ipcRenderer.invoke('cells-upload-append', String(name), String(text)); },
  openCells() { return ipcRenderer.invoke('cells-open'); },
  // Stingray captures (app/src/hvnt3r): open the folder, or prep a capture for the EFF (write the
  // note beside the ZIP, open the folder, open Signal). dir is one of Rune's own capture folders.
  openStingrays() { return ipcRenderer.invoke('stingray-open'); },
  submitStingray(dir, note) { return ipcRenderer.invoke('stingray-submit', String(dir || ''), String(note || '')); },
  loraAppend(name, text) { return ipcRenderer.invoke('lora-append', String(name), String(text)); },
  openLora() { return ipcRenderer.invoke('lora-open'); },
  subghzSave(who, name, text) { return ipcRenderer.invoke('subghz-save', String(who), String(name), String(text)); },
  subghzPulled(who) { return ipcRenderer.invoke('subghz-pulled', String(who)); },
  boardLogSave(board, no, text) { return ipcRenderer.invoke('boardlog-save', String(board), Number(no), String(text)); },
  boardLogHave(board) { return ipcRenderer.invoke('boardlog-have', String(board)); },
  boardLogReceipts(board, no, sent) { return ipcRenderer.invoke('boardlog-receipts', String(board), Number(no), Array.isArray(sent) ? sent.map(String) : []); },
  boardLogMakeUpload(board, no) { return ipcRenderer.invoke('boardlog-make-upload', String(board), Number(no)); },
  boardLogMissed(board, no) { return ipcRenderer.invoke('boardlog-missed', String(board), Number(no), false); },
  boardLogBoards() { return ipcRenderer.invoke('boardlog-boards'); },
  sdcardFind() { return ipcRenderer.invoke('sdcard-find'); },
  sdcardPick() { return ipcRenderer.invoke('sdcard-pick'); },
  sdcardImport(dir, board) { return ipcRenderer.invoke('sdcard-import', String(dir), String(board)); },
  mergeSources() { return ipcRenderer.invoke('merge-sources'); },
  mergeRun(dirs) { return ipcRenderer.invoke('merge-run', Array.isArray(dirs) ? dirs.map(String) : []); },
  mergeApply(staging) { return ipcRenderer.invoke('merge-apply', String(staging)); },
  mergeDiscard(staging) { return ipcRenderer.invoke('merge-discard', String(staging)); },
  umbravoxSave(core, name, b64) { return ipcRenderer.invoke('umbravox-save', String(core), String(name), String(b64)); },
  umbravoxPulled(core) { return ipcRenderer.invoke('umbravox-pulled', String(core)); },
  umbravoxPlace(core, hint) { return ipcRenderer.invoke('umbravox-place', String(core), hint ?? null); },
  // SIGINT: every past wardrive log as columns (desktop/osint.js).
  osintLoad() { return ipcRenderer.invoke('osint-load'); },
  cellsHistory() { return ipcRenderer.invoke('cells-history'); },
  celldbLookup(ids) { return ipcRenderer.invoke('celldb-lookup', Array.isArray(ids) ? ids.map(String).slice(0, 2000) : []); },
  // Streets: street tiles (Overpass / Geofabrik regions), coverage and route planning (desktop/streets.js).
  streetsStatus() { return ipcRenderer.invoke('streets-status'); },
  streetsCatalog() { return ipcRenderer.invoke('streets-catalog'); },
  streetsSize(id) { return ipcRenderer.invoke('streets-size', String(id)); },
  streetsDownload(id) { return ipcRenderer.invoke('streets-download', String(id)); },
  streetsPause(id) { return ipcRenderer.invoke('streets-pause', String(id)); },
  streetsImport(id) { return ipcRenderer.invoke('streets-import', String(id)); },
  streetsDeleteFile(id) { return ipcRenderer.invoke('streets-delete-file', String(id)); },
  streetsForget(id) { return ipcRenderer.invoke('streets-forget', String(id)); },
  streetsEstimate(bbox) { return ipcRenderer.invoke('streets-estimate', bbox); },
  streetsFetch(bbox, refresh) { return ipcRenderer.invoke('streets-fetch', bbox, !!refresh); },
  streetsFetchStop() { return ipcRenderer.invoke('streets-fetch-stop'); },
  streetsCoverage(bbox) { return ipcRenderer.invoke('streets-coverage', bbox); },
  streetsPlan(o) { return ipcRenderer.invoke('streets-plan', o); },
  streetsGpx(plan) { return ipcRenderer.invoke('streets-gpx', plan); },
  streetsOpen() { return ipcRenderer.invoke('streets-open'); },
  runTrack(from, to) { return ipcRenderer.invoke('run-track', Number(from), Number(to)); },
  // Settings > Updates (desktop/updater.js).
  updateStatus() { return ipcRenderer.invoke('update-status'); },
  updateCheck() { return ipcRenderer.invoke('update-check'); },
  updateInstall() { return ipcRenderer.invoke('update-install'); },
  updateAuto(on) { return ipcRenderer.invoke('update-auto', !!on); },
  onUpdateEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('update-event', h);
    return () => ipcRenderer.removeListener('update-event', h);
  },
  // Avicide: phone portal (desktop/phoneportal.js) and camera records.
  // Profile (desktop/profile.js): username, counts for XP, each site's stats, your board pictures.
  profileGet() { return ipcRenderer.invoke('profile-get'); },
  profileSet(p) { return ipcRenderer.invoke('profile-set', { username: typeof p?.username === 'string' ? p.username : undefined, equipped: p?.equipped && typeof p.equipped === 'object' ? p.equipped : undefined }); },
  profileStats() { return ipcRenderer.invoke('profile-stats'); },
  profileSites(force) { return ipcRenderer.invoke('profile-sites', !!force); },
  profileArt() { return ipcRenderer.invoke('profile-art'); },
  profileArtOpen() { return ipcRenderer.invoke('profile-art-open'); },
  portalStart(o) { return ipcRenderer.invoke('portal-start', o); },
  portalStop() { return ipcRenderer.invoke('portal-stop'); },
  portalStatus() { return ipcRenderer.invoke('portal-status'); },
  avicideLoad() { return ipcRenderer.invoke('avicide-load'); },
  avicideSave(j) { return ipcRenderer.invoke('avicide-save', j); },
  avicidePhoto(name) { return ipcRenderer.invoke('avicide-photo', String(name)); },
  avicideExport(text) { return ipcRenderer.invoke('avicide-export', String(text)); },
  onPortalEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('portal-event', h);
    return () => ipcRenderer.removeListener('portal-event', h);
  },
  streetsRoute(from, to) { return ipcRenderer.invoke('streets-route', from, to); },
  streetsRouteVia(points) { return ipcRenderer.invoke('streets-route-via', points); },
  onStreetsEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('streets-event', h);
    return () => ipcRenderer.removeListener('streets-event', h);
  },
  notesLoad() { return ipcRenderer.invoke('notes-load'); },
  notesSave(text) { return ipcRenderer.invoke('notes-save', String(text)); },
  runSave(name, text) { return ipcRenderer.invoke('run-save', String(name), String(text)); },
  runList() { return ipcRenderer.invoke('run-list'); },
  runData(name) { return ipcRenderer.invoke('run-data', String(name)); },
  runDelete(name) { return ipcRenderer.invoke('run-delete', String(name)); },
  runExport(name, text) { return ipcRenderer.invoke('run-export', String(name), String(text)); },
  openRuns() { return ipcRenderer.invoke('run-open'); },
});

// This computer's GPS through gpsd (desktop/gpsd.js).
contextBridge.exposeInMainWorld('runeGpsd', {
  get() { return ipcRenderer.invoke('gpsd-get'); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('gpsd-event', h);
    return () => ipcRenderer.removeListener('gpsd-event', h);
  },
});

// Rune's own capture on this computer (desktop/capture.js).
contextBridge.exposeInMainWorld('runeCapture', {
  get() { return ipcRenderer.invoke('capture-get'); },
  run(on, which) { return ipcRenderer.invoke('capture-run', !!on, which ? { wifi: !!which.wifi, sdr: !!which.sdr, ble: !!which.ble } : null); },
  btRoles() { return ipcRenderer.invoke('bt-roles-get'); },
  setBtRoles(roles) { return ipcRenderer.invoke('bt-roles-set', { board: roles.board, scan: roles.scan, avoidReset: roles.avoidReset }); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('capture-event', h);
    return () => ipcRenderer.removeListener('capture-event', h);
  },
});

// This computer's Wi-Fi adapters and SDRs (desktop/radios.js).
contextBridge.exposeInMainWorld('runeRadios', {
  get() { return ipcRenderer.invoke('radios-get'); },
  localSigil() { return ipcRenderer.invoke('local-sigil'); },
  kismet(on) { return ipcRenderer.invoke('kismet-run', !!on); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('radios-event', h);
    return () => ipcRenderer.removeListener('radios-event', h);
  },
});

// This computer's LoRa receiver (desktop/lora.js).
contextBridge.exposeInMainWorld('runeLora', {
  get() { return ipcRenderer.invoke('lora-get'); },
  run(on) { return ipcRenderer.invoke('lora-run', !!on); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('lora-event', h);
    return () => ipcRenderer.removeListener('lora-event', h);
  },
});

// Settings > Sound (desktop/sound.js): this computer's audio outputs.
contextBridge.exposeInMainWorld('runeSound', {
  outputs() { return ipcRenderer.invoke('sound-outputs'); },
  setDefault(name) { return ipcRenderer.invoke('sound-default', String(name)); },
  setVolume(name, pct) { return ipcRenderer.invoke('sound-volume', String(name), Number(pct)); },
  setMute(name, on) { return ipcRenderer.invoke('sound-mute', String(name), !!on); },
});

// Settings > Log storage (desktop/storage.js): where the Rune folder lives.
contextBridge.exposeInMainWorld('runeStorage', {
  state() { return ipcRenderer.invoke('storage-state'); },
  choose() { return ipcRenderer.invoke('storage-choose'); },
  use(dir) { return ipcRenderer.invoke('storage-use', String(dir)); },
  reset() { return ipcRenderer.invoke('storage-reset'); },
  copy() { return ipcRenderer.invoke('storage-copy'); },
  open(which) { return ipcRenderer.invoke('storage-open', which === 'pending' ? 'pending' : 'active'); },
  restart() { return ipcRenderer.invoke('storage-restart'); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('storage-event', h);
    return () => ipcRenderer.removeListener('storage-event', h);
  },
});

// SIGINT > Mesh (desktop/mesh.js): Meshtastic / MeshCore channel messages through this computer's LoRa radio.
contextBridge.exposeInMainWorld('runeMesh', {
  state() { return ipcRenderer.invoke('mesh-state'); },
  send(protocol, channel, text) { return ipcRenderer.invoke('mesh-send', String(protocol), String(channel), String(text)); },
  set(patch) { return ipcRenderer.invoke('mesh-set', patch); },
  read(protocol, channel, time) { return ipcRenderer.invoke('mesh-read', String(protocol), String(channel), Number(time)); },
  clear(protocol, channel) { return ipcRenderer.invoke('mesh-clear', String(protocol), String(channel)); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('mesh-event', h);
    return () => ipcRenderer.removeListener('mesh-event', h);
  },
});

// API keys (desktop/keys.js): kept in the system keyring; the page only sees whether each is set.
contextBridge.exposeInMainWorld('runeKeys', {
  list() { return ipcRenderer.invoke('keys-list'); },
  set(slot, field, value) { return ipcRenderer.invoke('keys-set', String(slot), String(field), String(value ?? '')); },
  remove(slot) { return ipcRenderer.invoke('keys-remove', String(slot)); },
  endpoint(e) { return ipcRenderer.invoke('keys-endpoint', { id: e.id ? String(e.id) : undefined, name: String(e.name ?? ''), url: String(e.url ?? ''), header: String(e.header ?? ''), sends: String(e.sends ?? '') }); },
  test(slot) { return ipcRenderer.invoke('keys-test', String(slot)); },
  // WarDrift sign-in: the password goes to WarDrift once; only the session is kept (keys.js).
  wardriftSession() { return ipcRenderer.invoke('keys-wardrift-session'); },
  wardriftSignIn(user, pass) { return ipcRenderer.invoke('keys-wardrift-signin', String(user ?? ''), String(pass ?? '')); },
  wardriftSignOut() { return ipcRenderer.invoke('keys-wardrift-signout'); },
});

// ADS-B: aircraft from this computer's SDRs through dump1090-fa (desktop/adsb.js).
// What the RTL-SDR does: 'subghz' (rtl_433) or 'adsb' (dump1090); desktop/sdrrole.js.
contextBridge.exposeInMainWorld('runeSdrRole', {
  get() { return ipcRenderer.invoke('sdr-role-get'); },
  set(role) { return ipcRenderer.invoke('sdr-role-set', role === 'subghz' ? 'subghz' : 'adsb'); },
});

contextBridge.exposeInMainWorld('runeAdsb', {
  run(on) { return ipcRenderer.invoke('adsb-run', !!on); },
  status() { return ipcRenderer.invoke('adsb-status'); },
  upload() { return ipcRenderer.invoke('adsb-upload'); },
  uploadState() { return ipcRenderer.invoke('adsb-upload-state'); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('adsb-event', h);
    return () => ipcRenderer.removeListener('adsb-event', h);
  },
});

// SIGINT > Uploads: the logs each service still lacks, and sending them (desktop/uploads.js).
// SIGINT > Spectrum: the RTL-SDR waterfall and tuner (spectrum.js).
contextBridge.exposeInMainWorld('runeSpectrum', {
  state() { return ipcRenderer.invoke('spectrum-state'); },
  run(on) { return ipcRenderer.invoke('spectrum-run', !!on); },
  set(patch) { return ipcRenderer.invoke('spectrum-set', patch); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('spectrum-event', h);
    return () => ipcRenderer.removeListener('spectrum-event', h);
  },
});
contextBridge.exposeInMainWorld('runeUploads', {
  state() { return ipcRenderer.invoke('uploads-state'); },
  run(only) { return ipcRenderer.invoke('uploads-run', only ? String(only) : null); },
  adsb() { return ipcRenderer.invoke('uploads-adsb'); },
  accounts(force) { return ipcRenderer.invoke('uploads-accounts', !!force); },
  autoGet() { return ipcRenderer.invoke('uploads-auto-get'); },
  autoSet(patch) { return ipcRenderer.invoke('uploads-auto-set', patch); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('uploads-event', h);
    return () => ipcRenderer.removeListener('uploads-event', h);
  },
});

// Bluetooth link to Sigil boards (desktop/ble.js).
contextBridge.exposeInMainWorld('runeBle', {
  scan(on) { return ipcRenderer.invoke('ble-scan', !!on); },
  list() { return ipcRenderer.invoke('ble-list'); },
  connect(address) { return ipcRenderer.invoke('ble-connect', String(address)); },
  disconnect(address, forget) { return ipcRenderer.invoke('ble-disconnect', String(address), !!forget); },
  send(address, line) { return ipcRenderer.invoke('ble-send', String(address), String(line)); },
  // Drop a board's link but keep it remembered (on), or connect it again (off).
  park(address, on) { return ipcRenderer.invoke('ble-park', String(address), !!on); },
  passkey(code) { return ipcRenderer.invoke('ble-passkey', code == null ? '' : String(code)); },
  auto() { return ipcRenderer.invoke('ble-auto'); },
  parked() { return ipcRenderer.invoke('ble-parked'); },
  links() { return ipcRenderer.invoke('ble-links'); },
  runeLink() { return ipcRenderer.invoke('runelink-info'); },
  runeLinkAssign(address, mac) { return ipcRenderer.invoke('runelink-assign', String(address), mac ? String(mac) : null); },
  runeLinkBalance() { return ipcRenderer.invoke('runelink-balance'); },
  runeLinkMode(port, to) { return ipcRenderer.invoke('runelink-mode', String(port), String(to)); },
  onEvent(cb) {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('ble-event', h);
    return () => ipcRenderer.removeListener('ble-event', h);
  },
});

// Over-the-air updates for sigil-sense boards (ota.js). Progress arrives as {type:'ota'} on runeBle's events.
contextBridge.exposeInMainWorld('runeOta', {
  images() { return ipcRenderer.invoke('ota-images'); },
  start(address, board, via, net) { return ipcRenderer.invoke('ota-start', String(address), String(board), via === 'wifi' ? 'wifi' : 'ble', net || null); },
  cancel(address) { return ipcRenderer.invoke('ota-cancel', String(address)); },
  jobs() { return ipcRenderer.invoke('ota-jobs'); },
  info() { return ipcRenderer.invoke('ota-info'); },
});
