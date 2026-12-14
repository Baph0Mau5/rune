// Rune's setup commands, and opening one in a terminal window for the person to run.
// The page only names a command ('install-adsb', 'install-wifi'); the command itself is built here,
// so the page can never run anything else. The terminal shows the command and runs it when Enter is
// pressed (sudo asks for the password there), then waits so the result can be read.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { setupDir } = require('./setupdir');
const { spawnClean } = require('./cleanspawn');

// Shell-quote a path, keeping a leading ~/ so the shell still expands it.
const q = (s) => (/^[\w@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const qp = (p) => (p.startsWith('~/') ? `~/${q(p.slice(2))}` : q(p));

const COMMANDS = {
  'install-adsb': () => `bash ${qp(`${setupDir()}/install-adsb.sh`)}`,
  'install-wifi': () => `sudo bash ${qp(`${setupDir()}/uconsole/install-wifi.sh`)}`,
  // Installs or updates the LoRa service (LoRa Tunnel + rune_lora.py in /opt/rune-lora) and restarts it.
  'install-lora': () => `sudo bash ${qp(`${setupDir()}/uconsole/install-lora.sh`)}`,
};
const command = (name) => { const f = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null; if (!f) throw new Error(`unknown setup command ${name}`); return f(); };

// Run inside the terminal: $1 is the command.
const SCRIPT = [
  'printf "\\n  Rune setup:\\n\\n    %s\\n\\n" "$1"',
  'read -rp "  Press Enter to run it, or close this window to cancel. " _',
  'echo; eval "$1"; s=$?; echo',
  'if [ "$s" = 0 ]; then echo "  Done. You can close this window."; else echo "  It stopped with an error ($s)."; fi',
  'read -rp "  Press Enter to close. " _',
].join('; ');

// Terminal apps, the Steam Deck's (Konsole) first; each gets [program, ...argv] to run.
const TERMINALS = [
  ['konsole', (a) => ['-e', ...a]],
  ['gnome-terminal', (a) => ['--', ...a]],
  ['kgx', (a) => ['--', ...a]],
  ['ptyxis', (a) => ['--', ...a]],
  ['xfce4-terminal', (a) => ['-x', ...a]],
  ['mate-terminal', (a) => ['-x', ...a]],
  ['lxterminal', (a) => ['-e', ...a]],
  ['tilix', (a) => ['-e', ...a]],
  ['alacritty', (a) => ['-e', ...a]],
  ['kitty', (a) => a],
  ['foot', (a) => a],
  ['ghostty', (a) => ['-e', ...a]],
  ['wezterm', (a) => ['start', '--', ...a]],
  ['x-terminal-emulator', (a) => ['-e', ...a]],
  ['xterm', (a) => ['-e', ...a]],
];

// The environment a terminal should get: without what an AppImage adds for Rune itself.
function cleanEnv() {
  const env = { ...process.env };
  const appdir = env.APPDIR;
  for (const k of ['LD_LIBRARY_PATH', 'LD_PRELOAD', 'APPDIR', 'APPIMAGE', 'ARGV0', 'OWD', 'CHROME_DESKTOP', 'ELECTRON_RUN_AS_NODE', 'GDK_BACKEND']) delete env[k];
  if (appdir) env.PATH = String(env.PATH || '').split(':').filter((d) => d && !d.startsWith(appdir)).join(':');
  return env;
}
const onPath = (bin, env) => String(env.PATH || '').split(':').some((d) => {
  try { fs.accessSync(path.join(d, bin), fs.constants.X_OK); return true; } catch { return false; }
});

function openInTerminal(cmd) {
  const env = cleanEnv();
  const argv = ['bash', '-c', SCRIPT, 'rune', cmd];
  // $TERMINAL first when it names one of the known ones (its arguments are known too).
  const pref = path.basename(String(env.TERMINAL || '').split(/\s+/)[0] || '');
  const list = [...TERMINALS.filter(([b]) => b === pref), ...TERMINALS.filter(([b]) => b !== pref)];
  for (const [bin, args] of list) {
    if (!onPath(bin, env)) continue;
    const p = spawnClean(bin, args(argv), { env, cwd: require('os').homedir(), detached: true, stdio: 'ignore' });
    p.on('error', () => {});
    p.unref();
    return bin;
  }
  throw new Error(`No terminal app found. Open one and run: ${cmd}`);
}

// On Wayland, Electron may only set the clipboard right after a real input event; wl-copy (Hyprland,
// Sway, KDE: the data-control protocol) sets it either way. Elsewhere, or without wl-copy: Electron's.
function copyText(text, clipboard) {
  const env = cleanEnv();
  if (process.env.WAYLAND_DISPLAY && onPath('wl-copy', env)) {
    return new Promise((resolve) => {
      const p = spawnClean('wl-copy', [], { env, stdio: ['pipe', 'ignore', 'ignore'] });
      p.on('error', () => { clipboard.writeText(text); resolve(true); });
      p.on('exit', (code) => { if (code !== 0) clipboard.writeText(text); resolve(true); });
      p.stdin.end(text);
    });
  }
  clipboard.writeText(text);
  return true;
}

function setup({ ipcMain, allowed, clipboard }) {
  // The command's text, for the page to show (and copy) before anything runs.
  ipcMain.handle('setup-command', (e, name) => { if (!allowed(e)) throw new Error('not allowed'); return command(String(name)); });
  // Copy a command the page shows to the clipboard (clicking it), to paste into a terminal.
  ipcMain.handle('copy-text', (e, text) => {
    if (!allowed(e)) throw new Error('not allowed');
    const t = String(text);
    if (!t || t.length > 4000) throw new Error('nothing to copy');
    return copyText(t, clipboard);
  });
  ipcMain.handle('setup-run', (e, name) => {
    if (!allowed(e)) throw new Error('not allowed');
    const cmd = command(String(name));
    return { terminal: openInTerminal(cmd), command: cmd };
  });
}

module.exports = { setup, command, openInTerminal };
