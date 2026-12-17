// Screenshots of Rune's web build for checking a change: drive headless Chrome over CDP, optionally seed a
// theme, click through by visible text, screenshot. Serve a web export first (npx expo export --platform web,
// then python3 -m http.server 8765 -d app/dist). Usage: node tools/shot.mjs out.png [themeJsonFile|-] [text to click]...
// Steps: @wait<ms>, @reload, @key:<Key>, @eval:<js> (prints the value), @file:<path> (the next file chooser gets it). RUNE_URL overrides the address.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [out, themeFile, ...clicks] = process.argv.slice(2);
const port = 9333 + Math.floor(Math.random() * 500);
const prof = mkdtempSync(join(tmpdir(), 'rune-shot-'));
const chrome = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--window-size=1600,900', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 50; i++) {
  try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const p = l.find((x) => x.type === 'page'); if (p) { ws = new WebSocket(p.webSocketDebuggerUrl); break; } } catch {}
  await sleep(200);
}
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pend = new Map(); const logs = [];
let fileFor = null;
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data);
  if (d.method === 'Page.fileChooserOpened' && fileFor) { send('DOM.setFileInputFiles', { files: [fileFor], backendNodeId: d.params.backendNodeId }); fileFor = null; } if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 300));
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') logs.push('ERR ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300)); });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: process.env.RUNE_URL || 'http://localhost:8765/' });
await sleep(1500);
if (themeFile && themeFile !== '-') { await ev(`localStorage.setItem('rune.theme', ${JSON.stringify(readFileSync(themeFile, 'utf8'))}); true`); await send('Page.reload'); await sleep(1500); }
await sleep(2500);
const key = async (k, code) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: k === 'Enter' ? 13 : 0 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code }); };
await key('Enter', 'Enter'); await sleep(1200);
for (const c of clicks) {
  if (c.startsWith('@wait')) { await sleep(+c.slice(5)); continue; }
  if (c.startsWith('@file:')) { fileFor = c.slice(6); await send('Page.setInterceptFileChooserDialog', { enabled: true }); continue; }
  if (c.startsWith('@reload')) { await send('Page.reload'); await sleep(3500); await key('Enter', 'Enter'); await sleep(1200); continue; }
  if (c.startsWith('@eval:')) { logs.push('EVAL ' + JSON.stringify(await ev(c.slice(6)))); continue; }
  if (c.startsWith('@key:')) { await key(c.slice(5), c.slice(5)); await sleep(500); continue; }
  const rect = await ev(`(() => { const want = ${JSON.stringify(c)}; const all = [...document.querySelectorAll('div,span')].filter(e => e.offsetParent !== null && e.textContent.trim() === want);
    const el = all.sort((a,b)=>a.querySelectorAll('*').length-b.querySelectorAll('*').length)[0]; if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 }; })()`);
  if (!rect) { logs.push('NOT FOUND: ' + c); continue; }
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  await sleep(700);
}
await sleep(800);
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
console.log(logs.slice(0, 15).join('\n') || 'no errors');
ws.close(); chrome.kill();
