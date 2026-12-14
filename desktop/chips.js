// Chip names for this computer's radios, shared by radios.js (Wi-Fi) and ble.js (Bluetooth).
// USB products often call themselves "Wireless_Device", and BlueZ names adapters after the
// hostname ("Tank", "Tank #2"), so both look the chip up by its bus IDs instead.
const fs = require('fs');
const path = require('path');

const USB = {
  '0e8d:7961': 'MediaTek MT7921AU', '0e8d:7612': 'MediaTek MT7612U', '0e8d:7925': 'MediaTek MT7925U',
  '0e8d:7610': 'MediaTek MT7610U', '0cf3:9271': 'Atheros AR9271', '0bda:8812': 'Realtek RTL8812AU',
  '0bda:881a': 'Realtek RTL8812AU', '2357:0120': 'TP-Link Archer T2U (MT7610U)', '0bda:b812': 'Realtek RTL8812BU',
  '0bda:c820': 'Realtek RTL8821CU', '8087:0032': 'Intel AX210', '8087:0026': 'Intel AX201', '0a12:0001': 'CSR8510',
  '0bda:8771': 'Realtek RTL8761B', '2357:0604': 'TP-Link UB500 (RTL8761B)',
};
// SDIO Wi-Fi (vendor 02D0 = Broadcom/Cypress/Infineon): Raspberry Pi and CM boards.
const SDIO = { '02d0:4345': 'Broadcom BCM43455', '02d0:a9a6': 'Broadcom BCM43438', '02d0:a94d': 'Broadcom BCM43439', '02d0:4324': 'Broadcom BCM43241' };

const read = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return null; } };

/** USB vendor:product of the device a sysfs node belongs to (walks up from an interface). */
function usbId(dev) {
  for (let d = dev, i = 0; d && d !== '/' && i < 6; d = path.dirname(d), i++) {
    const v = read(path.join(d, 'idVendor')), p = read(path.join(d, 'idProduct'));
    if (v && p) return { id: `${v}:${p}`.toLowerCase(), product: read(path.join(d, 'product')), maker: read(path.join(d, 'manufacturer')) };
  }
  return null;
}

/** The built-in SDIO Wi-Fi chip, if any (its Bluetooth half is the serial-attached adapter). */
function sdioWifiChip() {
  let names = [];
  try { names = fs.readdirSync('/sys/class/net'); } catch { return null; }
  for (const n of names) {
    const m = (read(`/sys/class/net/${n}/device/modalias`) || '').match(/^sdio:c\w\wv(\w{4})d(\w{4})/i);
    if (m) { const id = `${m[1]}:${m[2]}`.toLowerCase(); return SDIO[id] || `SDIO Wi-Fi ${id}`; }
  }
  return null;
}

/** Chip name for a sysfs device node (Wi-Fi interface device or Bluetooth hci device). */
function chipName(dev, kind) {
  if (/\/usb\d/.test(dev)) {
    const u = usbId(dev);
    return u ? USB[u.id] || [u.maker, u.product].filter((x) => x && !/^wireless_device$/i.test(x)).join(' ') || `USB ${u.id}` : null;
  }
  const sdio = (read(path.join(dev, 'modalias')) || '').match(/^sdio:c\w\wv(\w{4})d(\w{4})/i);
  if (sdio) { const id = `${sdio[1]}:${sdio[2]}`.toLowerCase(); return SDIO[id] || `SDIO Wi-Fi ${id}`; }
  // Serial-attached Bluetooth (UART): on Pi/CM boards the Bluetooth half of the SDIO Wi-Fi combo chip.
  if (kind === 'bt' && /serial/.test(dev)) return sdioWifiChip() || 'built-in Bluetooth';
  return null;
}

module.exports = { chipName, usbId, USB };
