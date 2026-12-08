// Casual playtest driver. STEPS below are real pointer taps on the visible canvas.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';

const dir = resolve('.');
const shots = join(dir, 'out/playtest/casual'); mkdirSync(shots, { recursive: true });
function findPlaywright() {
  for (const r of [dir, '/', resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    if (existsSync(join(r, 'node_modules/playwright-core'))) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() }));
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
// Headless WebGL (no WebGPU): the only software setup here whose screenshots are not blank.
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required', ...JSON.parse(process.env.CHROME_EXTRA_ARGS || '[]')] });
const close = () => browser.close();
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 0.5 });
const page = await ctx.newPage();
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text()); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
await page.goto(`http://127.0.0.1:${server.address().port}/`, { timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 200000 });
log('running');
await page.waitForTimeout(3000);
log('state', await page.evaluate(() => document.documentElement.dataset.starhermit));
let n = 0;
const shot = async () => { const f = String(++n).padStart(2, '0') + '.png'; await page.screenshot({ timeout: 240000, path: join(shots, f) }); log('shot', f); };
// At a few frames per minute a quick tap is lost: hold each phase across rendered frames.
const frames = (k) => page.evaluate((k) => new Promise((r) => { const f = () => (k-- > 0 ? requestAnimationFrame(f) : r()); f(); }), k);
const tap = async (x, y, after = 1) => { await page.mouse.move(x, y); await frames(1); await page.mouse.down(); await frames(1); await page.mouse.up(); await frames(after); log('click', x, y); };
// Wait out the loading screen (a drawn scene makes a far bigger PNG).
while ((await page.screenshot({ timeout: 240000 })).length < 15000) await page.waitForTimeout(3000);
await frames(3); log('title drawn');
// STEPS: [x,y,waitMs?] taps, 's' screenshot
const DEFAULT = '[[500,342],"s",[422,260],"s"]';
const STEPS = JSON.parse(process.env.STEPS || DEFAULT);
for (const s of STEPS) { if (s === 's') await shot(); else await tap(...s); }
await shot();
await close(); server.close();
