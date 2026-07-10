/*
 * authoring.js — the authoring tool. Runs in the single-file index.html.
 *
 * Holds the whole project in memory as one object plus an asset table
 * (id -> Blob). Serializes to/from course.json (assets embedded as base64 so
 * the file is the whole project). The live preview and the export both reuse
 * the exact same runtime that ships in an exported course.
 */
(function () {
  'use strict';

  // ---- constants -----------------------------------------------------------
  var BUDGETS = {
    'text-left': 90, 'text-right': 90, 'media-hero': 45,
    'text-only': 140, 'split-even': 90, 'title-card': 25
  };
  var THEME_ACCENTS = {
    'editorial-paper': '#b1301f',
    'dark-instrument': '#39d0d8',
    'minimal-white': '#2f6df0'
  };

  // Exportable assets, embedded as <script type="text/plain"> blocks so no
  // string escaping is needed. lottie is prepended to the runtime on export.
  var RUNTIME_SRC = document.getElementById('asset-runtime-js').textContent;
  var SCORM_SRC = document.getElementById('asset-scorm-js').textContent;
  var LOTTIE_SRC = document.getElementById('asset-lottie-js').textContent;
  // close tags were escaped to <\/script> for safe inlining — restore them.
  var CLOSE_SCRIPT = '<' + '/script>';
  var INDEX_TPL = document.getElementById('asset-index-html').textContent.replace(/<\\\/script>/gi, CLOSE_SCRIPT);
  var RUNTIME_BUNDLE_SRC = LOTTIE_SRC + '\n' + RUNTIME_SRC;

  // A blob URL for (lottie + runtime), reused by every preview. Loading it in
  // this page (autoboot disabled) also gives us NSATRuntime.parseVTT /
  // splitSentences for validation — the exact logic the runtime uses.
  var runtimeBlobURL = URL.createObjectURL(new Blob([RUNTIME_BUNDLE_SRC], { type: 'text/javascript' }));

  // ---- state ---------------------------------------------------------------
  var project = defaultProject();
  var assets = new Map();   // id -> { name, mime, blob, url, text?, json?, oversized? }
  var selectedId = project.pages[0].id;
  var previewTimer = null;

  function uid() {
    return 'x' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  }

  function defaultProject() {
    var p = newPage();
    p.layout = 'title-card';
    p.title = 'Welcome';
    p.text.heading = 'Your course title';
    p.text.subtitle = 'A narrated slide course';
    return {
      schemaVersion: 1,
      course: {
        title: 'Untitled Course', theme: 'editorial-paper',
        accentColor: '#b1301f', outputName: 'my-course'
      },
      policy: { autoplay: true, minDwellSeconds: 0 },
      pages: [p],
      notes: {}
    };
  }

  function newPage() {
    return {
      id: uid(), title: 'New Page', layout: 'text-left',
      text: { heading: '', subtitle: '', body: '' },
      media: null, audio: null, vtt: null
    };
  }

  function selectedPage() {
    return project.pages.find(function (p) { return p.id === selectedId; }) || project.pages[0];
  }

  // ---- word count ----------------------------------------------------------
  function countWords(page) {
    var t = page.text || {};
    var s = [t.heading, t.subtitle, t.body].filter(Boolean).join(' ');
    var m = s.trim().match(/\S+/g);
    return m ? m.length : 0;
  }
  function budgetFor(page) { return BUDGETS[page.layout] || 140; }

  // ---- asset handling ------------------------------------------------------
  function detectKind(file) {
    var name = (file.name || '').toLowerCase();
    if (file.type.indexOf('image/') === 0) { return 'image'; }
    if (file.type.indexOf('video/') === 0) { return 'video'; }
    if (file.type.indexOf('audio/') === 0) { return 'audio'; }
    if (file.type === 'application/json' || name.slice(-5) === '.json') { return 'lottie'; }
    if (name.slice(-4) === '.vtt') { return 'vtt'; }
    if (name.slice(-4) === '.mp3') { return 'audio'; }
    return 'file';
  }

  function addAsset(blob, name, mime) {
    var id = uid();
    var entry = { name: name, mime: mime || blob.type || '', blob: blob, url: URL.createObjectURL(blob) };
    assets.set(id, entry);
    return { id: id, entry: entry };
  }

  // Read side-channel text/json for VTT and Lottie so preview/validation are sync.
  function hydrateAssetText(id) {
    var a = assets.get(id);
    if (!a) { return Promise.resolve(); }
    var lower = (a.name || '').toLowerCase();
    if (lower.slice(-4) === '.vtt') {
      return a.blob.text().then(function (t) { a.text = t; });
    }
    if (lower.slice(-5) === '.json') {
      return a.blob.text().then(function (t) { try { a.json = JSON.parse(t); } catch (e) {} });
    }
    return Promise.resolve();
  }

  // Image guardrail: warn + offer downscale when large.
  function checkImage(id) {
    var a = assets.get(id);
    if (!a || a.mime.indexOf('image/') !== 0) { return Promise.resolve(); }
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        var big = a.blob.size > 2 * 1024 * 1024 || img.naturalWidth > 2000;
        a.oversized = big;
        a._w = img.naturalWidth; a._h = img.naturalHeight;
        if (big) {
          confirmModal(
            'Large image',
            'This image is ' + Math.round(a.blob.size / 1024) + ' KB and ' +
            img.naturalWidth + 'px wide. Downscale to fit (max 2000px)?',
            'Downscale', 'Keep original',
            function (yes) {
              if (yes) { downscale(id, img).then(resolve); } else { resolve(); }
            }
          );
        } else { resolve(); }
      };
      img.onerror = function () { resolve(); };
      img.src = a.url;
    });
  }

  function downscale(id, img) {
    return new Promise(function (resolve) {
      var a = assets.get(id);
      var maxW = 2000;
      var scale = Math.min(1, maxW / img.naturalWidth);
      var w = Math.round(img.naturalWidth * scale);
      var h = Math.round(img.naturalHeight * scale);
      var c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      c.toBlob(function (blob) {
        if (blob) {
          URL.revokeObjectURL(a.url);
          a.blob = blob; a.url = URL.createObjectURL(blob); a.oversized = false;
          a._w = w; a._h = h;
          schedulePreview(); render();
        }
        resolve();
      }, 'image/jpeg', 0.85);
    });
  }

  function assetExt(entry) {
    var n = (entry.name || '').toLowerCase();
    var dot = n.lastIndexOf('.');
    if (dot > -1) { return n.slice(dot + 1); }
    var m = entry.mime;
    if (m.indexOf('image/') === 0) { return m.slice(6) === 'jpeg' ? 'jpg' : m.slice(6); }
    if (m.indexOf('video/') === 0) { return m.slice(6); }
    if (m.indexOf('audio/') === 0) { return 'mp3'; }
    return 'bin';
  }

  // ---- course.json round-trip ----------------------------------------------
  function blobToBase64(blob) {
    return new Promise(function (resolve) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = fr.result;
        resolve(s.slice(s.indexOf(',') + 1));
      };
      fr.readAsDataURL(blob);
    });
  }
  function base64ToBlob(b64, mime) {
    var bin = atob(b64);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { arr[i] = bin.charCodeAt(i); }
    return new Blob([arr], { type: mime || '' });
  }

  function saveProject() {
    var usedIds = collectUsedAssetIds();
    var proms = [];
    var out = { _assets: {} };
    usedIds.forEach(function (id) {
      var a = assets.get(id);
      if (!a) { return; }
      proms.push(blobToBase64(a.blob).then(function (b64) {
        out._assets[id] = { name: a.name, mime: a.mime, data: b64 };
      }));
    });
    Promise.all(proms).then(function () {
      out.schemaVersion = project.schemaVersion;
      out.course = project.course;
      out.policy = project.policy;
      out.pages = project.pages;
      out.notes = project.notes || {};
      var blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
      downloadBlob(blob, (project.course.outputName || 'course') + '.course.json');
      toast('Saved ' + usedIds.length + ' asset(s) into course.json', 'ok');
    });
  }

  function collectUsedAssetIds() {
    var ids = new Set();
    project.pages.forEach(function (p) {
      if (p.media && p.media.assetId) { ids.add(p.media.assetId); }
      if (p.audio && p.audio.assetId) { ids.add(p.audio.assetId); }
      if (p.vtt && p.vtt.assetId) { ids.add(p.vtt.assetId); }
    });
    return Array.from(ids);
  }

  function loadProject(json) {
    var data;
    try { data = JSON.parse(json); }
    catch (e) { toast('Not valid JSON: ' + e.message, 'err'); return; }
    // rebuild asset table
    assets.forEach(function (a) { URL.revokeObjectURL(a.url); });
    assets = new Map();
    var hydra = [];
    if (data._assets) {
      Object.keys(data._assets).forEach(function (id) {
        var rec = data._assets[id];
        var blob = base64ToBlob(rec.data, rec.mime);
        var entry = { name: rec.name, mime: rec.mime, blob: blob, url: URL.createObjectURL(blob) };
        assets.set(id, entry);
        hydra.push(hydrateAssetText(id));
      });
    }
    project = {
      schemaVersion: data.schemaVersion || 1,
      course: Object.assign({ title: '', theme: 'editorial-paper', accentColor: '#b1301f', outputName: 'my-course' }, data.course || {}),
      policy: Object.assign({ autoplay: true, minDwellSeconds: 0 }, data.policy || {}),
      pages: (data.pages && data.pages.length) ? data.pages : [newPage()],
      notes: data.notes || {}
    };
    selectedId = project.pages[0].id;
    Promise.all(hydra).then(function () { fullRefresh(); toast('Loaded course.json', 'ok'); });
  }

  // ---- resolve a page for the runtime (preview/export) ---------------------
  // In preview, srcs are blob URLs; in export, srcs are assets/<name> paths.
  function resolvePage(page, srcMap) {
    var out = {
      id: page.id, title: page.title, layout: page.layout,
      text: {
        heading: page.text.heading || '',
        subtitle: page.text.subtitle || '',
        body: page.text.body || ''
      }
    };
    if (page.layout !== 'text-only' && page.media && page.media.assetId && assets.has(page.media.assetId)) {
      out.media = { type: page.media.type, src: srcMap.media(page.media.assetId), alt: page.media.alt || '' };
    }
    if (page.audio && page.audio.assetId && assets.has(page.audio.assetId)) {
      out.audio = { src: srcMap.audio(page.audio.assetId) };
    }
    if (page.vtt && page.vtt.assetId && assets.has(page.vtt.assetId)) {
      out.vtt = { src: srcMap.vtt(page.vtt.assetId) };
    }
    return out;
  }

  function previewBundle(page) {
    var vtt = {}, lottie = {};
    var srcMap = {
      media: function (id) {
        var a = assets.get(id);
        if (a.json) { lottie[a.url] = a.json; }
        return a.url;
      },
      audio: function (id) { return assets.get(id).url; },
      vtt: function (id) {
        var a = assets.get(id);
        if (a.text != null) { vtt[a.url] = a.text; }
        return a.url;
      }
    };
    var resolved = resolvePage(page, srcMap);
    return {
      __preview: true,
      pages: { schemaVersion: 1, course: project.course, policy: project.policy, pages: [resolved] },
      vtt: vtt, lottie: lottie
    };
  }

  // ---- live preview --------------------------------------------------------
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 220);
  }

  function renderPreview() {
    var frameEl = document.getElementById('preview');
    if (!frameEl) { return; }
    var page = selectedPage();
    var bundle = previewBundle(page);
    var json = JSON.stringify(bundle).replace(/</g, '\\u003c');
    var html = [
      '<!DOCTYPE html><html><head><meta charset="utf-8">',
      '<style>html,body{margin:0;height:100%}#nsat-app{position:fixed;inset:0}</style></head>',
      '<body><div id="nsat-app"></div>',
      '<script>window.__COURSE__=' + json + ';<\/script>',
      '<script src="' + runtimeBlobURL + '"><\/script>',
      '</body></html>'
    ].join('');
    frameEl.srcdoc = html;
  }

  function playThrough() {
    // Re-render then nudge the runtime to (re)start audio for this page.
    renderPreview();
    var frame = document.getElementById('preview');
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      try {
        var rt = frame.contentWindow.__NSAT_RUNTIME__;
        if (rt) {
          var v = rt.views[rt.current];
          if (v && v.audio) { v.audio.currentTime = 0; v.ended = false; v.audio.play().catch(function () {}); }
          clearInterval(iv);
        }
      } catch (e) { /* frame not ready */ }
      if (tries > 25) { clearInterval(iv); }
    }, 80);
  }

  // ---- rendering the authoring UI ------------------------------------------
  function fullRefresh() { renderPageList(); renderInspector(); renderCourseFields(); schedulePreview(); }
  function render() { renderPageList(); renderInspector(); }

  function renderCourseFields() {
    document.getElementById('course-title').value = project.course.title;
    document.getElementById('in-theme').value = project.course.theme;
    document.getElementById('in-accent').value = project.course.accentColor;
    document.getElementById('in-accent-hex').value = project.course.accentColor;
    document.getElementById('in-output').value = project.course.outputName;
    document.getElementById('in-autoplay').checked = !!project.policy.autoplay;
  }

  function renderPageList() {
    var list = document.getElementById('page-list');
    list.innerHTML = '';
    project.pages.forEach(function (page, i) {
      var li = document.createElement('li');
      li.className = 'page-item' + (page.id === selectedId ? ' sel' : '');
      li.draggable = true;
      li.dataset.id = page.id;
      var over = countWords(page) > budgetFor(page);
      li.innerHTML =
        '<span class="grip">⠿</span>' +
        '<span class="num">' + pad(i + 1) + '</span>' +
        '<span class="pt"></span>' +
        '<span class="lyt">' + page.layout.replace('-', ' ') + '</span>' +
        (over ? '<span class="warn-dot" title="Over word budget">●</span>' : '');
      li.querySelector('.pt').textContent = page.title || '(untitled)';
      li.addEventListener('click', function () { selectedId = page.id; render(); schedulePreview(); });
      wireDrag(li);
      list.appendChild(li);
    });
  }

  function renderInspector() {
    var page = selectedPage();
    setVal('in-layout', page.layout);
    setVal('in-title', page.title);
    setVal('in-heading', page.text.heading);
    setVal('in-subtitle', page.text.subtitle);
    setVal('in-body', page.text.body);
    setVal('in-alt', page.media ? (page.media.alt || '') : '');

    var wc = countWords(page), budget = budgetFor(page);
    var el = document.getElementById('wordcount');
    el.textContent = wc + ' / ' + budget + ' words';
    el.className = 'wordcount' + (wc > budget ? ' red' : (wc >= budget * 0.85 ? ' amber' : ''));

    // media field hidden for text-only
    document.getElementById('media-field').style.display = page.layout === 'text-only' ? 'none' : '';
    renderDropzone('dz-media', page.media && page.media.assetId);
    renderDropzone('dz-audio', page.audio && page.audio.assetId);
    renderDropzone('dz-vtt', page.vtt && page.vtt.assetId);

    // VTT / sentence hint
    var hint = document.getElementById('vtt-hint');
    hint.textContent = ''; hint.className = 'hint';
    if (page.vtt && page.vtt.assetId && assets.get(page.vtt.assetId) && assets.get(page.vtt.assetId).text != null) {
      var cues = window.NSATRuntime.parseVTT(assets.get(page.vtt.assetId).text);
      var sents = window.NSATRuntime.splitSentences(page.text.body || '');
      if (cues.length !== sents.length) {
        hint.textContent = cues.length + ' cues vs ' + sents.length + ' sentences — reveal will show all at once.';
        hint.className = 'hint warn';
      } else {
        hint.textContent = cues.length + ' cues match ' + sents.length + ' sentences.';
      }
    }
  }

  function renderDropzone(elId, assetId) {
    var dz = document.getElementById(elId);
    if (assetId && assets.has(assetId)) {
      var a = assets.get(assetId);
      dz.innerHTML = '<span class="fname">' + escapeHtml(a.name) + '</span>' +
        (a.oversized ? ' <span class="hint warn">(large)</span>' : '') +
        '<span class="clear" data-clear="' + elId + '">✕</span>';
      dz.querySelector('.clear').addEventListener('click', function (e) {
        e.stopPropagation(); clearAsset(dz.dataset.kind); });
    } else {
      dz.textContent = dz.dataset.kind === 'media' ? 'Drop or click to add media' :
        (dz.dataset.kind === 'audio' ? 'Drop or click to add audio' : 'Drop or click to add VTT');
    }
  }

  // ---- inspector edits -----------------------------------------------------
  function bindInputs() {
    on('course-title', 'input', function (v) { project.course.title = v; renderPageList(); schedulePreview(); });
    on('in-theme', 'change', function (v) {
      project.course.theme = v;
      // nudge accent to the theme default only if it still matches an old default
      schedulePreview();
    });
    on('in-accent', 'input', function (v) { project.course.accentColor = v; setVal('in-accent-hex', v); schedulePreview(); });
    on('in-accent-hex', 'input', function (v) {
      if (/^#[0-9a-fA-F]{6}$/.test(v)) { project.course.accentColor = v; setVal('in-accent', v); schedulePreview(); }
    });
    on('in-output', 'input', function (v) { project.course.outputName = v.trim() || 'my-course'; });
    document.getElementById('in-autoplay').addEventListener('change', function (e) {
      project.policy.autoplay = e.target.checked; schedulePreview();
    });

    on('in-layout', 'change', function (v) {
      var page = selectedPage();
      var over = countWords(page) > (BUDGETS[v] || 140);
      page.layout = v;
      if (over) { toast('Heads up: text may exceed the ' + v + ' budget or media may not fit. Allowed — your call.', ''); }
      fullRefresh();
    });
    on('in-title', 'input', function (v) { selectedPage().title = v; renderPageList(); });
    on('in-heading', 'input', function (v) { selectedPage().text.heading = v; updateWordCount(); renderPageList(); schedulePreview(); });
    on('in-subtitle', 'input', function (v) { selectedPage().text.subtitle = v; updateWordCount(); schedulePreview(); });
    on('in-body', 'input', function (v) { selectedPage().text.body = v; updateWordCount(); renderInspector(); schedulePreview(); });
    on('in-alt', 'input', function (v) { var p = selectedPage(); if (p.media) { p.media.alt = v; schedulePreview(); } });
  }

  function updateWordCount() {
    var page = selectedPage(), wc = countWords(page), budget = budgetFor(page);
    var el = document.getElementById('wordcount');
    el.textContent = wc + ' / ' + budget + ' words';
    el.className = 'wordcount' + (wc > budget ? ' red' : (wc >= budget * 0.85 ? ' amber' : ''));
  }

  // ---- dropzones -----------------------------------------------------------
  function wireDropzones() {
    ['dz-media', 'dz-audio', 'dz-vtt'].forEach(function (id) {
      var dz = document.getElementById(id);
      var kind = dz.dataset.kind;
      dz.addEventListener('click', function () { pickFile(kind); });
      dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('over'); });
      dz.addEventListener('dragleave', function () { dz.classList.remove('over'); });
      dz.addEventListener('drop', function (e) {
        e.preventDefault(); dz.classList.remove('over');
        if (e.dataTransfer.files[0]) { acceptFile(kind, e.dataTransfer.files[0]); }
      });
    });
  }

  function pickFile(kind) {
    var input = document.createElement('input');
    input.type = 'file';
    if (kind === 'media') { input.accept = 'image/*,video/*,.json,application/json'; }
    else if (kind === 'audio') { input.accept = 'audio/*,.mp3'; }
    else { input.accept = '.vtt,text/vtt'; }
    input.addEventListener('change', function () { if (input.files[0]) { acceptFile(kind, input.files[0]); } });
    input.click();
  }

  function acceptFile(kind, file) {
    var page = selectedPage();
    var added = addAsset(file, file.name, file.type);
    var chain = hydrateAssetText(added.id);
    if (kind === 'media') {
      var mtype = detectKind(file);
      if (mtype === 'audio' || mtype === 'vtt' || mtype === 'file') {
        toast('That looks like a ' + mtype + ', not media. Use the right slot.', 'err');
        return;
      }
      page.media = { type: mtype, assetId: added.id, alt: (page.media && page.media.alt) || '' };
      chain = chain.then(function () { return checkImage(added.id); });
    } else if (kind === 'audio') {
      page.audio = { assetId: added.id };
    } else if (kind === 'vtt') {
      page.vtt = { assetId: added.id };
    }
    chain.then(function () { render(); schedulePreview(); });
  }

  function clearAsset(kind) {
    var page = selectedPage();
    if (kind === 'media') { page.media = null; }
    else if (kind === 'audio') { page.audio = null; }
    else if (kind === 'vtt') { page.vtt = null; }
    render(); schedulePreview();
  }

  // ---- page operations -----------------------------------------------------
  function addPage() {
    var p = newPage();
    var idx = project.pages.findIndex(function (x) { return x.id === selectedId; });
    project.pages.splice(idx + 1, 0, p);
    selectedId = p.id; fullRefresh();
  }
  function duplicatePage() {
    var src = selectedPage();
    var copy = JSON.parse(JSON.stringify(src));
    copy.id = uid();
    copy.title = src.title + ' copy';
    // assets are shared by id — fine, they are immutable blobs
    var idx = project.pages.findIndex(function (x) { return x.id === selectedId; });
    project.pages.splice(idx + 1, 0, copy);
    selectedId = copy.id; fullRefresh();
  }
  function deletePage() {
    if (project.pages.length === 1) { toast('A course needs at least one page.', 'err'); return; }
    var idx = project.pages.findIndex(function (x) { return x.id === selectedId; });
    project.pages.splice(idx, 1);
    selectedId = project.pages[Math.max(0, idx - 1)].id;
    fullRefresh();
  }

  // drag reorder — preserves page ids
  var dragId = null;
  function wireDrag(li) {
    li.addEventListener('dragstart', function () { dragId = li.dataset.id; });
    li.addEventListener('dragover', function (e) { e.preventDefault(); li.classList.add('drag-over'); });
    li.addEventListener('dragleave', function () { li.classList.remove('drag-over'); });
    li.addEventListener('drop', function (e) {
      e.preventDefault(); li.classList.remove('drag-over');
      var targetId = li.dataset.id;
      if (!dragId || dragId === targetId) { return; }
      var from = project.pages.findIndex(function (p) { return p.id === dragId; });
      var to = project.pages.findIndex(function (p) { return p.id === targetId; });
      var moved = project.pages.splice(from, 1)[0];
      project.pages.splice(to, 0, moved);
      dragId = null; renderPageList();
    });
  }

  // ---- export --------------------------------------------------------------
  function validateForExport() {
    var blocking = [], warnings = [];
    project.pages.forEach(function (page, i) {
      var num = pad(i + 1);
      if (countWords(page) > budgetFor(page)) {
        blocking.push('Page ' + num + ' (' + page.layout + '): ' +
          countWords(page) + '/' + budgetFor(page) + ' words');
      }
      var hasBody = !!(page.text.body && page.text.body.trim());
      var a = page.audio && assets.get(page.audio.assetId);
      var v = page.vtt && assets.get(page.vtt.assetId);
      if (hasBody && !a) { warnings.push('Page ' + num + ': body text but no narration audio'); }
      if (hasBody && !v) { warnings.push('Page ' + num + ': body text but no VTT timing'); }
      if (v && v.text != null && hasBody) {
        var cues = window.NSATRuntime.parseVTT(v.text).length;
        var sents = window.NSATRuntime.splitSentences(page.text.body).length;
        if (cues !== sents) { warnings.push('Page ' + num + ': ' + cues + ' cues vs ' + sents + ' sentences'); }
      }
      if (page.media && assets.get(page.media.assetId) && assets.get(page.media.assetId).oversized) {
        warnings.push('Page ' + num + ': oversized image not downscaled');
      }
      if (page.layout === 'text-only' && page.media && page.media.assetId) {
        warnings.push('Page ' + num + ': media set on a text-only layout (will be dropped)');
      }
    });
    return { blocking: blocking, warnings: warnings };
  }

  function buildExportFiles() {
    var vtt = {}, lottie = {};
    var assetFiles = {};   // path -> blob
    var pagesOut = [];

    project.pages.forEach(function (page, i) {
      var num = pad(i + 1);
      var srcMap = {
        media: function (id) {
          var a = assets.get(id);
          var path = 'assets/media-' + num + '.' + assetExt(a);
          assetFiles[path] = a.blob;
          if (a.json) { lottie[path] = a.json; }
          return path;
        },
        audio: function (id) {
          var a = assets.get(id);
          var path = 'assets/narration-' + num + '.' + assetExt(a);
          assetFiles[path] = a.blob;
          return path;
        },
        vtt: function (id) {
          var a = assets.get(id);
          var path = 'assets/narration-' + num + '.vtt';
          assetFiles[path] = a.blob;
          if (a.text != null) { vtt[path] = a.text; }
          return path;
        }
      };
      pagesOut.push(resolvePage(page, srcMap));
    });

    var pagesJson = {
      schemaVersion: 1,
      course: {
        title: project.course.title,
        theme: project.course.theme,
        accentColor: project.course.accentColor,
        outputName: project.course.outputName
      },
      policy: { autoplay: !!project.policy.autoplay, minDwellSeconds: project.policy.minDwellSeconds || 0 },
      pages: pagesOut
    };

    var bundle = { pages: pagesJson, vtt: vtt, lottie: lottie };
    var indexHtml = INDEX_TPL
      .replace('__COURSE_TITLE__', escapeHtml(project.course.title || 'Course'))
      .replace('__COURSE_BUNDLE__', JSON.stringify(bundle).replace(/</g, '\\u003c'));

    var files = {};
    files['index.html'] = indexHtml;
    files['runtime.js'] = RUNTIME_BUNDLE_SRC;
    files['scorm-api.js'] = SCORM_SRC;
    files['pages.json'] = JSON.stringify(pagesJson, null, 2);
    Object.keys(assetFiles).forEach(function (p) { files[p] = assetFiles[p]; });
    return files;
  }

  function startExport() {
    var v = validateForExport();
    if (v.blocking.length) {
      showModal('<h2>Export blocked</h2>' +
        '<p>These pages exceed their word budget. Trim them and try again:</p>' +
        '<ul class="block-list">' + v.blocking.map(li).join('') + '</ul>' +
        '<div class="buttons"><button class="action" data-close>Close</button></div>');
      return;
    }
    var warnHtml = v.warnings.length
      ? '<p>Warnings (export is allowed):</p><ul class="warn-list">' + v.warnings.map(li).join('') + '</ul>'
      : '<p>No warnings. Everything checks out.</p>';
    var canFolder = !!window.showDirectoryPicker;
    showModal('<h2>Export course</h2>' + warnHtml +
      '<p>Output folder name: <strong>' + escapeHtml(project.course.outputName) + '</strong></p>' +
      '<div class="buttons">' +
      '<button class="action" data-close>Cancel</button>' +
      (canFolder ? '<button class="action" id="exp-folder">Write to folder…</button>' : '') +
      '<button class="action primary" id="exp-zip">Download .zip</button>' +
      '</div>');
    if (canFolder) { document.getElementById('exp-folder').addEventListener('click', exportToFolder); }
    document.getElementById('exp-zip').addEventListener('click', exportToZip);
  }

  function exportToZip() {
    closeModal();
    var files = buildExportFiles();
    filesToBlobs(files).then(function (entries) {
      var zip = makeZip(entries);
      downloadBlob(zip, (project.course.outputName || 'course') + '.zip');
      toast('Exported ' + entries.length + ' files as ' + project.course.outputName + '.zip', 'ok');
    });
  }

  function exportToFolder() {
    closeModal();
    var files = buildExportFiles();
    window.showDirectoryPicker().then(function (dirHandle) {
      return writeFilesToDir(dirHandle, files);
    }).then(function (n) {
      toast('Wrote ' + n + ' files to the chosen folder.', 'ok');
    }).catch(function (e) {
      if (e && e.name === 'AbortError') { return; }
      toast('Folder export failed: ' + (e && e.message), 'err');
    });
  }

  function writeFilesToDir(dirHandle, files) {
    var paths = Object.keys(files);
    var chain = Promise.resolve();
    paths.forEach(function (path) {
      chain = chain.then(function () { return writeOne(dirHandle, path, files[path]); });
    });
    return chain.then(function () { return paths.length; });
  }

  function writeOne(dirHandle, path, content) {
    var parts = path.split('/');
    var fname = parts.pop();
    var dirP = Promise.resolve(dirHandle);
    parts.forEach(function (seg) {
      dirP = dirP.then(function (d) { return d.getDirectoryHandle(seg, { create: true }); });
    });
    return dirP.then(function (d) {
      return d.getFileHandle(fname, { create: true });
    }).then(function (fh) {
      return fh.createWritable();
    }).then(function (w) {
      return w.write(content).then(function () { return w.close(); });
    });
  }

  // Convert string/blob file map into [{name, data:Uint8Array}] for the zip.
  function filesToBlobs(files) {
    var paths = Object.keys(files);
    return Promise.all(paths.map(function (path) {
      var content = files[path];
      var blob = (content instanceof Blob) ? content : new Blob([content]);
      return blob.arrayBuffer().then(function (buf) {
        return { name: path, data: new Uint8Array(buf) };
      });
    }));
  }

  // ---- minimal ZIP writer (store method + CRC32) ---------------------------
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) { c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); }
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(u8) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) { c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function makeZip(entries) {
    var enc = new TextEncoder();
    var chunks = [];       // body (local headers + data)
    var central = [];
    var offset = 0;

    function u16(n) { return [n & 0xFF, (n >>> 8) & 0xFF]; }
    function u32(n) { return [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF]; }

    entries.forEach(function (e) {
      var nameBytes = enc.encode(e.name);
      var crc = crc32(e.data);
      var size = e.data.length;
      var local = [].concat(
        u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(size), u32(size), u16(nameBytes.length), u16(0)
      );
      chunks.push(new Uint8Array(local));
      chunks.push(nameBytes);
      chunks.push(e.data);

      var cen = [].concat(
        u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
        u32(crc), u32(size), u32(size),
        u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset)
      );
      central.push(new Uint8Array(cen));
      central.push(nameBytes);

      offset += local.length + nameBytes.length + size;
    });

    var centralStart = offset;
    var centralSize = 0;
    central.forEach(function (c) { centralSize += c.length; });
    var end = [].concat(
      u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
      u32(centralSize), u32(centralStart), u16(0)
    );

    var all = chunks.concat(central).concat([new Uint8Array(end)]);
    return new Blob(all, { type: 'application/zip' });
  }

  // ---- small helpers -------------------------------------------------------
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function li(s) { return '<li>' + escapeHtml(s) + '</li>'; }
  function setVal(id, v) { var el = document.getElementById(id); if (el && el.value !== v) { el.value = v == null ? '' : v; } }
  function on(id, ev, fn) { document.getElementById(id).addEventListener(ev, function (e) { fn(e.target.value); }); }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function downloadBlob(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  var toastTimer = null;
  function toast(msg, kind) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = ''; }, 4200);
  }

  function showModal(html) {
    document.getElementById('modal').innerHTML = html;
    document.getElementById('modal-back').classList.add('show');
    Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) {
      b.addEventListener('click', closeModal);
    });
  }
  function closeModal() { document.getElementById('modal-back').classList.remove('show'); }

  function confirmModal(title, body, yesLabel, noLabel, cb) {
    showModal('<h2>' + escapeHtml(title) + '</h2><p>' + escapeHtml(body) + '</p>' +
      '<div class="buttons"><button class="action" id="cm-no">' + escapeHtml(noLabel) + '</button>' +
      '<button class="action primary" id="cm-yes">' + escapeHtml(yesLabel) + '</button></div>');
    document.getElementById('cm-yes').addEventListener('click', function () { closeModal(); cb(true); });
    document.getElementById('cm-no').addEventListener('click', function () { closeModal(); cb(false); });
  }

  // ---- boot ----------------------------------------------------------------
  function init() {
    bindInputs();
    wireDropzones();
    document.getElementById('btn-add').addEventListener('click', addPage);
    document.getElementById('btn-dup').addEventListener('click', duplicatePage);
    document.getElementById('btn-del').addEventListener('click', deletePage);
    document.getElementById('btn-save').addEventListener('click', saveProject);
    document.getElementById('btn-export').addEventListener('click', startExport);
    document.getElementById('btn-replay').addEventListener('click', playThrough);
    document.getElementById('file-load').addEventListener('change', function (e) {
      var f = e.target.files[0];
      if (f) { f.text().then(loadProject); e.target.value = ''; }
    });
    document.getElementById('modal-back').addEventListener('click', function (e) {
      if (e.target.id === 'modal-back') { closeModal(); }
    });
    fullRefresh();
  }

  // Load the runtime helpers into this page (autoboot disabled) so validation
  // reuses the shipped parseVTT / splitSentences, then start the app.
  window.__NSAT_NO_AUTOBOOT__ = true;
  var s = document.createElement('script');
  s.src = runtimeBlobURL;
  s.onload = init;
  document.head.appendChild(s);
})();
