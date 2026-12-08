// Desktop mouse driver (headed WebGL2 under xvfb). STEPS="x,y;x,y,q" NAME= VW= VH=
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';

const args = [];
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const gpuChrome = existsSync(join(dir, '..', 'tools', 'gpu-chrome.mjs')) ? join(dir, '..', 'tools', 'gpu-chrome.mjs') : join(homedir(), 'games/tools/gpu-chrome.mjs');
const { launchChrome } = await import(gpuChrome);
const { browser, gpu, close } = await launchChrome(chromium);
// Software WebGPU frames screenshot blank, so use WebGL2 in headed Chromium (run under xvfb-run).
await close();
const extra = JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]');
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: false, env: { ...process.env, LIBGL_ALWAYS_SOFTWARE: '1', GALLIUM_DRIVER: 'llvmpipe' },
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--disable-gpu-watchdog', '--disable-features=WebGPU', ...extra] });
const page = await b.newPage({ viewport: { width: +(process.env.VW || 1280), height: +(process.env.VH || 720) }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
page.on('crash', () => console.log('PAGE CRASHED', Math.round(process.uptime()) + 's'));
const OUT = join(dir, 'out/playtest', process.env.NAME || 'desktop'); mkdirSync(OUT, { recursive: true });
await page.goto(url, { timeout: 120000 }); await page.waitForTimeout(30000);
await page.evaluate(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => setTimeout(() => raf(cb), 700); });
let n = 0; const t0 = Date.now();
const shot = async (label) => { const f = String(++n).padStart(2, '0'); await page.screenshot({ path: join(OUT, f + '.png'), scale: 'css', timeout: 200000 }); console.log('shot', f, label, Math.round((Date.now() - t0) / 1000) + 's'); };
// Hold each click across a few of the slow software frames.
const tap = async (x, y, wait = 12000) => { await page.mouse.move(x, y); await page.waitForTimeout(1200); await page.mouse.down(); await page.waitForTimeout(1200); await page.mouse.up(); await page.waitForTimeout(wait); };
await shot('start');
for (const s of (process.env.STEPS ?? '').split(';').filter(Boolean)) { const [x, y, q] = s.split(','); if (x === 'w') { await page.mouse.move(640, 400); await page.mouse.wheel(0, +y); await page.waitForTimeout(8000); } else await tap(+x, +y, q ? 5000 : 12000); if (!q) await shot(s); }
await b.close(); server.close(); process.exit(0);
