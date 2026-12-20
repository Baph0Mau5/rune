// Starting a program that outlives the moment (a terminal window, wl-copy serving the clipboard)
// without handing it Rune's open files. Chromium leaves many of its descriptors inheritable (the GPU,
// input devices, session files, the DevTools port), and a background program keeps them open after
// Rune quits: a leftover wl-copy held the DevTools port, so the next Rune could not open it. bash
// closes everything above stdin/stdout/stderr, then becomes the program.
const { spawn } = require('child_process');

const CLOSE_THEN_EXEC = 'for f in /proc/$$/fd/*; do n=${f##*/}; if [ "$n" -gt 2 ] 2>/dev/null; then eval "exec $n>&-"; fi; done; exec "$@"';

/** spawn(cmd, args, opts), with only stdin, stdout and stderr passed on. */
function spawnClean(cmd, args = [], opts = {}) {
  // Windows has no /proc or bash, and Node already keeps Rune's handles out of children there.
  if (process.platform === 'win32') return spawn(cmd, args, opts);
  return spawn('/bin/bash', ['-c', CLOSE_THEN_EXEC, 'rune', cmd, ...args], opts);
}

module.exports = { spawnClean };
