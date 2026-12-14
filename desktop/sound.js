// Settings > Sound: this computer's audio output (PipeWire, through pactl): which output Rune's
// sounds and the Spectrum radio play on, its volume and mute. The cues themselves are made in the
// page (app/src/sound.ts).
const { execFile } = require('child_process');

// pactl reaches PipeWire through XDG_RUNTIME_DIR; a Rune started without it would get nothing.
const env = () => {
  const e = { ...process.env };
  if (!e.XDG_RUNTIME_DIR && typeof process.getuid === 'function') e.XDG_RUNTIME_DIR = `/run/user/${process.getuid()}`;
  return e;
};
function pactl(args) {
  return new Promise((resolve, reject) => {
    execFile('pactl', args, { env: env(), timeout: 5000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(err.code === 'ENOENT' ? 'pactl is not installed (pipewire-pulse / libpulse)' : String(stderr || err.message).trim()));
      else resolve(String(stdout));
    });
  });
}

async function outputs() {
  let list = [];
  try { list = JSON.parse(await pactl(['-f', 'json', 'list', 'sinks'])); } catch (e) { return { error: e.message, outputs: [] }; }
  let def = '';
  try { def = (await pactl(['get-default-sink'])).trim(); } catch { /* none */ }
  return {
    outputs: list.map((s) => {
      const vols = Object.values(s.volume || {}).map((v) => parseInt(String(v.value_percent), 10)).filter((n) => Number.isFinite(n));
      return { name: s.name, label: s.description || s.name, mute: !!s.mute, volume: vols.length ? Math.round(vols.reduce((a, b) => a + b, 0) / vols.length) : 0, default: s.name === def };
    }),
  };
}

function setup({ ipcMain, allowed }) {
  const guard = (fn) => async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); };
  const known = async (name) => { const o = await outputs(); if (!o.outputs.some((x) => x.name === name)) throw new Error('No such output'); return name; };
  ipcMain.handle('sound-outputs', guard(() => outputs()));
  ipcMain.handle('sound-default', guard(async (name) => { await pactl(['set-default-sink', await known(String(name))]); return outputs(); }));
  ipcMain.handle('sound-volume', guard(async (name, pct) => {
    const v = Math.max(0, Math.min(150, Math.round(Number(pct) || 0)));
    await pactl(['set-sink-volume', await known(String(name)), `${v}%`]);
    return outputs();
  }));
  ipcMain.handle('sound-mute', guard(async (name, on) => { await pactl(['set-sink-mute', await known(String(name)), on ? '1' : '0']); return outputs(); }));
}

module.exports = { setup };
