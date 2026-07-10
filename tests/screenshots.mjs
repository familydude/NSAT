/* screenshots.mjs — capture the authoring tool and the learner runtime. */
import { chromium } from 'playwright-core';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] || join(repo, 'tests');
const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox']
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });

await page.goto(pathToFileURL(join(repo, 'index.html')).href);
await page.waitForFunction(() => {
  const f = document.getElementById('preview');
  return f && f.contentWindow && f.contentWindow.__NSAT_RUNTIME__;
}, null, { timeout: 6000 });
await page.waitForTimeout(400);
await page.screenshot({ path: join(out, 'authoring.png') });

await page.goto(pathToFileURL(join(repo, 'sample/index.html')).href);
await page.waitForFunction(() => window.__NSAT_RUNTIME__, null, { timeout: 5000 });
await page.evaluate(() => { const rt = window.__NSAT_RUNTIME__; rt.go(1); const v = rt.views[1]; v.audio.currentTime = 1.6; v.onTime && v.onTime(); });
await page.evaluate(() => { const rt = window.__NSAT_RUNTIME__; rt.views[1].maxTime = 1.6; rt.applyReveal(rt.views[1]); });
await page.waitForTimeout(500);
await page.setViewportSize({ width: 1000, height: 600 });
await page.screenshot({ path: join(out, 'runtime.png') });

await browser.close();
console.log('screenshots written to', out);
