// Capture the three screenshots the judge sees: the board, the top-ranked protocol's detail, and a
// category-filtered board. Chromium comes from the image at /opt/meta-chromium/chrome (or CHROME_PATH),
// with the image's WebGL policy file when present; otherwise Playwright's own installed browser is used.
//
//   node scripts/shoot.mjs
//
// The output directory out/ must already hold out/dashboard/ and out/data.js (run main.ts first).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('/home/hatch/workspace/tools/node_modules/playwright-core');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, 'out');
const shotsDir = join(root, 'screenshots');
const boardFile = join(outDir, 'board.json');
const pageUrl = pathToFileURL(join(outDir, 'dashboard', 'index.html')).href;
const MAX_BYTES = 512 * 1024;
const TARGET_BYTES = 350_000;
const QUALITIES = [92, 88, 84, 80, 76, 72, 68, 64];

const POLICY = '/var/lib/hatch-browser/rootfs-base/usr/share/hatch/chromium/webgl-allowed-domains.txt';
let executablePath = process.env.CHROME_PATH ?? '/opt/meta-chromium/chrome';
const args = ['--no-sandbox', '--hide-scrollbars', '--force-color-profile=srgb'];
if (existsSync(POLICY)) {
  const sha = createHash('sha256').update(readFileSync(POLICY)).digest('hex');
  args.push(`--hatch-webgl-allowed-domains-file=${POLICY}`, `--hatch-webgl-allowed-domains-sha256=${sha}`);
}
if (!existsSync(executablePath)) executablePath = chromium.executablePath();

if (!existsSync(boardFile)) {
  process.stderr.write('shoot: no out/board.json; run main.ts first\n');
  process.exit(1);
}
mkdirSync(shotsDir, { recursive: true });

const board = JSON.parse(readFileSync(boardFile, 'utf8'));
const rows = Array.isArray(board) ? board : board.rows;
const top = rows.slice().sort((a, b) => a.rank - b.rank)[0];
if (!top) {
  process.stderr.write('shoot: out/board.json has no rows\n');
  process.exit(1);
}

const views = [
  { name: '1-board.jpg', url: pageUrl },
  { name: '2-detail.jpg', url: `${pageUrl}?slug=${encodeURIComponent(top.slug)}` },
  { name: '3-filtered.jpg', url: `${pageUrl}?watchlist=1&sort=multiple` },
];

const browser = await chromium.launch({ executablePath, headless: true, args });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
page.on('pageerror', (err) => process.stderr.write(`shoot: page error: ${err.message}\n`));

for (const view of views) {
  await page.goto(view.url, { waitUntil: 'load' });
  await page.waitForSelector('tbody tr', { timeout: 15000 });
  await page.waitForTimeout(200);
  let bytes = null;
  let quality = QUALITIES[0];
  for (const q of QUALITIES) {
    const buf = await page.screenshot({ type: 'jpeg', quality: q, fullPage: false });
    if (buf.length <= TARGET_BYTES) { bytes = buf; quality = q; break; }
    if (q === QUALITIES[QUALITIES.length - 1]) { bytes = buf; quality = q; }
  }
  const target = join(shotsDir, view.name);
  writeFileSync(target, bytes);
  const size = statSync(target).size;
  process.stdout.write(`shoot: ${view.name} ${size} bytes, quality ${quality}, viewport 1440x1000\n`);
  if (size > MAX_BYTES) process.stderr.write(`shoot: ${view.name} is over 512 KiB\n`);
}

await browser.close();

// Remove the starter's placeholder PNGs so the dossier holds only the new screenshots.
for (const stale of ['1-board.png', '2-detail.png', '3-filtered.png']) {
  const path = join(shotsDir, stale);
  if (existsSync(path)) { unlinkSync(path); process.stdout.write(`shoot: removed stale ${stale}\n`); }
}
