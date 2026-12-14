// Rune's setup scripts (setup/ in the repo), at a path a person can type in a terminal later.
//   git checkout:        <repo>/setup
//   deb / rpm / pacman:  /opt/Rune/resources/setup (stays put)
//   AppImage:            its files live in a mount that moves on every start, so the folder is
//                        copied once per start to ~/.local/share/rune/setup and shown from there.
const fs = require('fs');
const os = require('os');
const path = require('path');

let dir = null;   // for display: may start with ~
function setupDir() {
  if (dir) return dir;
  const { app } = require('electron');
  if (!app.isPackaged) return (dir = path.join(__dirname, '..', 'setup'));
  const own = path.join(process.resourcesPath, 'setup');
  if (!process.env.APPIMAGE) return (dir = own);
  const stable = path.join(os.homedir(), '.local', 'share', 'rune', 'setup');
  try {
    fs.rmSync(stable, { recursive: true, force: true });
    fs.cpSync(own, stable, { recursive: true });
    dir = '~/.local/share/rune/setup';
  } catch { dir = own; }
  return dir;
}

module.exports = { setupDir };
