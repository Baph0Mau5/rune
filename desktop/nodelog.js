// Biscuit node traffic, both directions, appended to ~/.cache/rune-biscuit.log (for checking the node protocol).
const fs = require('fs');
const path = require('path');
const os = require('os');
const FILE = path.join(os.homedir(), '.cache', 'rune-biscuit.log');
const NODE = /NODE|node|CMD:reboot|RSP:reboot/;
function nodeLog(dir, address, line) {
  if (!NODE.test(String(line))) return;
  try { fs.appendFileSync(FILE, `${new Date().toISOString()} ${address} ${dir} ${String(line).slice(0, 400)}\n`); } catch { /* best effort */ }
}
module.exports = { nodeLog };
