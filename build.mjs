/*
 * build.mjs — assemble the self-contained authoring tool into ./index.html.
 *
 * The shipped app is a single HTML file with no build step and no network use.
 * This script is a developer convenience: it inlines the source pieces from
 * src/ (and the vendored lottie) into that one file. Exportable assets are
 * embedded as <script type="text/plain"> blocks so no JS-string escaping is
 * needed — the authoring code reads them back with .textContent at runtime.
 *
 * Run:  node build.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

const css = read('src/authoring.css');
const shell = read('src/authoring-shell.html');
const authoringJs = read('src/authoring.js');
const runtimeJs = read('src/runtime.js');
const scormJs = read('src/scorm-api.js');
const lottieJs = read('vendor/lottie_light.min.js');
const exportIndex = read('src/export-index.html');

// Guard: the JS assets (and the executed authoring script) must not contain a
// </script> sequence. The exported-index HTML legitimately does, so we escape
// its close tags to <\/script> — the HTML parser won't treat that as a close,
// and authoring.js reverses the escape before writing the export.
for (const [name, src] of Object.entries({ runtimeJs, scormJs, lottieJs, authoringJs })) {
  if (/<\/script/i.test(src)) {
    throw new Error(`Embedded asset ${name} contains a </script> sequence — would break inlining.`);
  }
}
const exportIndexSafe = exportIndex.replace(/<\/script>/gi, '<\\/script>');

const plain = (id, content) =>
  `<script type="text/plain" id="${id}">${content}</script>`;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Narrated Slide Authoring Tool</title>
  <style>
${css}
  </style>
</head>
<body>
${shell}

  <!-- Exportable assets, embedded verbatim (read via .textContent at runtime). -->
${plain('asset-scorm-js', scormJs)}
${plain('asset-runtime-js', runtimeJs)}
${plain('asset-lottie-js', lottieJs)}
${plain('asset-index-html', exportIndexSafe)}

  <script>
${authoringJs}
  </script>
</body>
</html>
`;

writeFileSync(join(root, 'index.html'), html);
console.log('Wrote index.html (' + Math.round(html.length / 1024) + ' KB)');
