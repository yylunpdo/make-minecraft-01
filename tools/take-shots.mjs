// Capture the four submission screenshots from the real game: the title, the twist (a build with
// nothing under it, drifting up), an anchored keelstone build, and the win screen. Each view is the
// live page at ?shot=..., driven by headless Chromium with SwiftShader so it needs no display.
import { chromium } from '/home/hatch/workspace/makefun/node_modules/playwright-core/index.mjs';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHELL = '/home/hatch/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
const here = fileURLToPath(new URL('..', import.meta.url));
const BASE = process.env.REEF_URL ?? 'http://127.0.0.1:8080';
const QUALITY = Number(process.env.REEF_QUALITY ?? 82);

const shots = [
  { name: '1-title', query: 'title' },
  { name: '2-float', query: 'float' },
  { name: '3-anchor', query: 'anchor' },
  { name: '4-win', query: 'win' },
];

const browser = await chromium.launch({
  executablePath: SHELL,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(180000);
const problems = [];
page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });

for (const shot of shots) {
  await page.goto(`${BASE}/?shot=${shot.query}&seed=1337`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__reefrise?.ready === true, null, { timeout: 180000 });
  // Let the camera settle, the ambient particles rise and the first meshes finish.
  await page.waitForTimeout(2200);
  const file = join(here, 'screenshots', `${shot.name}.jpg`);
  await page.screenshot({ path: file, type: 'jpeg', quality: QUALITY, timeout: 180000 });
  const bytes = statSync(file).size;
  console.log(`${shot.name}.jpg ${(bytes / 1024).toFixed(0)} KiB${bytes > 262144 ? ' — TOO BIG' : ''}`);
}
console.log(problems.length ? problems.slice(0, 10).join('\n') : 'no page errors');
await browser.close();
