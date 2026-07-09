/*
 * build-sample.mjs — assemble a hand-authored example course in sample/.
 *
 * Mirrors what the app's Export does, so sample/ is a real, openable course:
 * open sample/index.html in Chrome to see the finished learner experience.
 * Assets are produced by tests/make-fixtures.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(repo, p), 'utf8');

const runtime = read('vendor/lottie_light.min.js') + '\n' + read('src/runtime.js');
const scorm = read('src/scorm-api.js');
const tpl = read('src/export-index.html');
const vttText = read('sample/assets/narration.vtt');

const pagesJson = {
  schemaVersion: 1,
  course: {
    title: 'A Narrated Slide Course',
    theme: 'editorial-paper',
    accentColor: '#b1301f',
    outputName: 'sample-course'
  },
  policy: { autoplay: true, minDwellSeconds: 0 },
  pages: [
    {
      id: 'p-intro',
      title: 'Title',
      layout: 'title-card',
      text: { heading: 'A Narrated Slide Course', subtitle: 'Text that fades in with the voice', body: '' },
      media: { type: 'image', src: 'assets/slide.png', alt: 'Teal placeholder card' }
    },
    {
      id: 'p-body',
      title: 'How reveal works',
      layout: 'text-left',
      text: {
        heading: 'How the reveal works',
        subtitle: '',
        body: 'The first sentence appears right away. Then the second one fades in. Finally the third completes the page.'
      },
      media: { type: 'image', src: 'assets/slide.png', alt: 'Teal placeholder image' },
      audio: { src: 'assets/narration.wav' },
      vtt: { src: 'assets/narration.vtt' }
    }
  ]
};

const bundle = { pages: pagesJson, vtt: { 'assets/narration.vtt': vttText }, lottie: {} };
const indexHtml = tpl
  .replace('__COURSE_TITLE__', pagesJson.course.title)
  .replace('__COURSE_BUNDLE__', JSON.stringify(bundle).replace(/</g, '\\u003c'));

writeFileSync(join(repo, 'sample/index.html'), indexHtml);
writeFileSync(join(repo, 'sample/runtime.js'), runtime);
writeFileSync(join(repo, 'sample/scorm-api.js'), scorm);
writeFileSync(join(repo, 'sample/pages.json'), JSON.stringify(pagesJson, null, 2));
console.log('sample/ course written');
