/*
 * smoke.mjs — end-to-end checks in headless Chromium (playwright-core).
 *
 *  1. Runtime engine: load the committed sample course, verify templates,
 *     nav, and that sentence reveal advances as audio time advances.
 *  2. Authoring tool: load index.html, verify it boots, the live preview
 *     renders via the real runtime, the word counter reacts, and a full
 *     zip export contains the expected files with valid content.
 *
 * Run: node tests/smoke.mjs
 */
import { chromium } from 'playwright-core';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXECUTABLE = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';

let failures = 0;
function check(name, cond, extra) {
  const ok = !!cond;
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (ok || extra == null ? '' : ' — ' + extra));
  if (!ok) { failures++; }
}

// Minimal reader for our stored-method zip.
function listZip(buf) {
  const files = {};
  let i = 0;
  while (i + 4 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const compSize = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extraLen = buf.readUInt16LE(i + 28);
    const name = buf.slice(i + 30, i + 30 + nameLen).toString('utf8');
    const dataStart = i + 30 + nameLen + extraLen;
    const raw = buf.slice(dataStart, dataStart + compSize);
    files[name] = method === 0 ? raw : inflateRawSync(raw);
    i = dataStart + compSize;
  }
  return files;
}

const browser = await chromium.launch({
  executablePath: EXECUTABLE,
  args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox']
});
const ctx = await browser.newContext();
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); } });

try {
  // ---------------------------------------------------------------- Runtime
  console.log('Runtime engine (sample course):');
  await page.goto(pathToFileURL(join(repo, 'sample/index.html')).href);
  await page.waitForFunction(() => window.__NSAT_RUNTIME__ && window.__NSAT_RUNTIME__.views.length === 2, null, { timeout: 5000 });

  check('two pages rendered', await page.$$eval('.nsat-page', (e) => e.length) === 2);
  check('page 1 is a title-card', await page.$eval('.nsat-page.on', (e) => e.getAttribute('data-layout')) === 'title-card');
  check('editorial theme drop-cap flag set', await page.$eval('.nsat-root', (e) => e.getAttribute('data-dropcap')) === '1');

  // navigate to page 2
  await page.evaluate(() => window.__NSAT_RUNTIME__.go(1));
  await page.waitForFunction(() => window.__NSAT_RUNTIME__.current === 1);
  check('page 2 is text-left', await page.$eval('.nsat-page.on', (e) => e.getAttribute('data-layout')) === 'text-left');
  const sentenceCount = await page.$eval('.nsat-page.on .nsat-body', (e) => e.querySelectorAll('.nsat-s').length);
  check('body split into 3 sentences', sentenceCount === 3, 'got ' + sentenceCount);

  const revealedAtStart = await page.$$eval('.nsat-page.on .nsat-s.rev', (e) => e.length);
  check('no sentence revealed before playback', revealedAtStart === 0, 'got ' + revealedAtStart);

  // drive audio and watch reveal grow monotonically
  await page.evaluate(() => {
    const rt = window.__NSAT_RUNTIME__;
    const v = rt.views[1];
    v.audio.currentTime = 0; v.audio.play();
  });
  await page.waitForFunction(() => {
    return document.querySelectorAll('.nsat-page.on .nsat-s.rev').length >= 1;
  }, null, { timeout: 6000 });
  check('reveal begins during playback', true);

  await page.waitForFunction(() => {
    return document.querySelectorAll('.nsat-page.on .nsat-s.rev').length === 3;
  }, null, { timeout: 8000 });
  check('all sentences revealed by end of audio', true);

  // monotonic: pause + seek back keeps them revealed
  await page.evaluate(() => { const v = window.__NSAT_RUNTIME__.views[1]; v.audio.pause(); v.audio.currentTime = 0; });
  await page.waitForTimeout(200);
  check('scrub back does not un-reveal (monotonic)', await page.$$eval('.nsat-page.on .nsat-s.rev', (e) => e.length) === 3);

  // read-only reveals all immediately on a fresh page
  await page.evaluate(() => { window.__NSAT_RUNTIME__.go(0); window.__NSAT_RUNTIME__.toggleReadonly(); });
  check('read-only mode active', await page.$eval('.nsat-root', (e) => e.classList.contains('readonly')));

  check('no runtime console/page errors', errors.length === 0, errors.join(' | '));

  // ---------------------------------------------------------------- Authoring
  console.log('Authoring tool + export pipeline:');
  errors.length = 0;
  await page.goto(pathToFileURL(join(repo, 'index.html')).href);
  await page.waitForFunction(() => document.getElementById('page-list') && document.getElementById('page-list').children.length >= 1, null, { timeout: 5000 });
  check('authoring UI boots with a page', true);

  // preview iframe boots the real runtime
  await page.waitForFunction(() => {
    const f = document.getElementById('preview');
    return f && f.contentWindow && f.contentWindow.__NSAT_RUNTIME__;
  }, null, { timeout: 6000 });
  check('live preview renders via the runtime', true);

  // typing body updates word counter and turns red when over budget (title-card=25)
  await page.fill('#in-heading', '');
  await page.fill('#in-subtitle', '');
  await page.fill('#in-body', 'word '.repeat(40).trim());
  await page.waitForFunction(() => document.getElementById('wordcount').textContent.indexOf('40 /') === 0, null, { timeout: 5000 });
  check('word counter reflects typed body', true);
  check('over-budget counter turns red', await page.$eval('#wordcount', (e) => e.classList.contains('red')));

  // reset body so export is not blocked, and set a clean course
  await page.fill('#in-body', 'A short intro sentence.');
  await page.selectOption('#in-layout', 'text-only');
  await page.fill('#course-title', 'Smoke Test Course');
  await page.fill('#in-output', 'smoke-course');

  // export via zip and capture the download
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    (async () => {
      await page.click('#btn-export');
      await page.waitForSelector('#exp-zip');
      await page.click('#exp-zip');
    })()
  ]);
  const tmp = join(repo, 'tests', '_out.zip');
  await download.saveAs(tmp);
  const { readFileSync, rmSync } = await import('node:fs');
  const zip = listZip(readFileSync(tmp));
  rmSync(tmp);
  const names = Object.keys(zip);
  check('zip has index.html', names.includes('index.html'));
  check('zip has runtime.js', names.includes('runtime.js'));
  check('zip has scorm-api.js', names.includes('scorm-api.js'));
  check('zip has pages.json', names.includes('pages.json'));

  const idx = zip['index.html'] ? zip['index.html'].toString('utf8') : '';
  check('index.html references scorm-api.js', idx.includes('scorm-api.js'));
  check('index.html calls SCORM.init(', idx.includes('SCORM.init('));
  check('index.html calls SCORM.setComplete(', idx.includes('SCORM.setComplete('));

  let pj = null;
  try { pj = JSON.parse(zip['pages.json'].toString('utf8')); } catch (e) {}
  check('pages.json is valid schema v1', pj && pj.schemaVersion === 1);
  check('pages.json course title carried through', pj && pj.course.title === 'Smoke Test Course');
  check('exported page has no media on text-only layout', pj && !pj.pages[0].media);

  check('no authoring console/page errors', errors.length === 0, errors.join(' | '));

  // ---------------------------------------------------------------- SCORM seam
  console.log('SCORM completion (mock LMS):');
  errors.length = 0;
  const scormSrc = readFileSync(join(repo, 'src/scorm-api.js'), 'utf8');
  const runtimeSrc = readFileSync(join(repo, 'vendor/lottie_light.min.js'), 'utf8') + '\n' +
    readFileSync(join(repo, 'src/runtime.js'), 'utf8');
  const pagesJson = JSON.parse(readFileSync(join(repo, 'sample/pages.json'), 'utf8'));
  // Completion tracking needs no assets; strip them so nothing is fetched
  // under the about:blank origin this harness runs in.
  pagesJson.pages.forEach((p) => { delete p.media; delete p.audio; delete p.vtt; });
  const bundle = { pages: pagesJson, vtt: {}, lottie: {} };
  const mock = `window.API = { data:{},
    LMSInitialize(){this.data['x-init']='1';return 'true';},
    LMSFinish(){return 'true';},
    LMSGetValue(k){return this.data[k]||'';},
    LMSSetValue(k,v){this.data[k]=String(v);return 'true';},
    LMSCommit(){return 'true';},
    LMSGetLastError(){return '0';}, LMSGetErrorString(){return '';}, LMSGetDiagnostic(){return '';} };`;
  const harness = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
    <div id="nsat-app"></div>
    <script>${mock}</script>
    <script>${scormSrc}</script>
    <script>window.__NSAT_NO_AUTOBOOT__=true;</script>
    <script>${runtimeSrc}</script>
    <script>
      var BUNDLE = ${JSON.stringify(bundle).replace(/</g, '\\u003c')};
      var total = BUNDLE.pages.pages.length;
      SCORM.init(total); SCORM.restorePages();
      NSATRuntime.mount(BUNDLE, { startAt: SCORM.getLocation()||0, onShow: function(i){
        SCORM.pages.mark(i); SCORM.setLocation(i);
        if (SCORM.pages.count() >= total) { SCORM.setComplete(); }
      }});
    </scr` + `ipt></body></html>`;
  await page.setContent(harness);
  await page.waitForFunction(() => window.__NSAT_RUNTIME__, null, { timeout: 5000 });
  check('LMS initialized', await page.evaluate(() => window.API.data['x-init'] === '1'));
  check('status incomplete after first page', await page.evaluate(() => window.API.data['cmi.core.lesson_status'] === 'incomplete'));
  await page.evaluate(() => window.__NSAT_RUNTIME__.go(1));
  await page.waitForFunction(() => window.API.data['cmi.core.lesson_status'] === 'completed', null, { timeout: 5000 });
  check('status completed after all pages seen', true);
  check('resume location recorded', await page.evaluate(() => window.API.data['cmi.core.lesson_location'] === '1'));
  check('no SCORM console/page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  console.error('FATAL', e);
  failures++;
} finally {
  await browser.close();
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : '\n' + failures + ' CHECK(S) FAILED');
process.exit(failures === 0 ? 0 : 1);
