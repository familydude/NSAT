/*
 * runtime.js — the exported course engine AND the authoring live preview.
 *
 * One engine, two entry points:
 *   - In an exported course, index.html sets nothing; the runtime reads the
 *     inline <script id="course-bundle"> JSON (or fetches pages.json).
 *   - In the authoring preview, the parent frame sets `window.__COURSE__`
 *     before this script runs.
 *
 * A "bundle" is:
 *   { pages: <pages.json object>,
 *     vtt:   { "<vtt.src>": "raw WEBVTT text" },   // inlined for offline use
 *     lottie:{ "<media.src>": <animationData> } }   // inlined for offline use
 *
 * Media/audio still load from their `src` paths (relative files, or blob URLs
 * in the preview). Only text-ish assets (VTT) and Lottie JSON are inlined so an
 * exported course works even when opened directly from disk (file://), where
 * fetch() is blocked.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ themes
  // Each theme is a set of CSS custom properties consumed below. --accent is
  // overridden per-course by course.accentColor.
  var THEMES = {
    'editorial-paper': {
      '--bg': '#f4f1ea', '--panel': '#fbfaf6', '--ink': '#211d17',
      '--muted': '#6d6558', '--accent': '#b1301f', '--line': '#ddd6c7',
      '--heading-font': 'Georgia, "Times New Roman", serif',
      '--body-font': 'Georgia, "Times New Roman", serif',
      '--drop-cap': '1'
    },
    'dark-instrument': {
      '--bg': '#0e1116', '--panel': '#161b22', '--ink': '#e6edf3',
      '--muted': '#8b949e', '--accent': '#39d0d8', '--line': '#2b333d',
      '--heading-font': '"SF Mono", "Roboto Mono", ui-monospace, monospace',
      '--body-font': 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
      '--drop-cap': '0'
    },
    'minimal-white': {
      '--bg': '#ffffff', '--panel': '#ffffff', '--ink': '#1a1a1a',
      '--muted': '#8a8a8a', '--accent': '#2f6df0', '--line': '#ececec',
      '--heading-font': 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
      '--body-font': 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
      '--drop-cap': '0'
    }
  };

  var CSS = [
    '.nsat-root{position:absolute;inset:0;display:flex;flex-direction:column;',
    '  background:var(--bg);color:var(--ink);font-family:var(--body-font);overflow:hidden}',
    '.nsat-stage{flex:1;position:relative;overflow:hidden}',
    '.nsat-page{position:absolute;inset:0;padding:5% 6%;box-sizing:border-box;',
    '  display:grid;gap:4%;opacity:0;transition:opacity .35s ease;pointer-events:none}',
    '.nsat-page.on{opacity:1;pointer-events:auto}',
    '.nsat-text{min-width:0;align-self:center;overflow:auto}',
    '.nsat-media{min-width:0;align-self:center;display:flex;align-items:center;justify-content:center;overflow:hidden}',
    '.nsat-media img,.nsat-media video{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px}',
    '.nsat-lottie{width:100%;height:100%;display:flex;align-items:center;justify-content:center}',
    '.nsat-lottie>div{width:100%;height:100%}',
    '.nsat-heading{font-family:var(--heading-font);color:var(--ink);margin:0 0 .5em;',
    '  font-size:clamp(20px,3.4vw,40px);line-height:1.15;font-weight:700}',
    '.nsat-subtitle{font-family:var(--heading-font);color:var(--muted);margin:0 0 1em;',
    '  font-size:clamp(15px,1.9vw,22px);font-weight:400}',
    '.nsat-body{font-size:clamp(15px,1.7vw,21px);line-height:1.55;color:var(--ink)}',
    // sentence reveal
    '.nsat-s{opacity:0;transform:translateY(4px);transition:opacity .4s ease-out,transform .4s ease-out}',
    '.nsat-s.rev{opacity:1;transform:none}',
    '.nsat-root.readonly .nsat-s{opacity:1;transform:none}',
    // drop cap for editorial theme
    '.nsat-root[data-dropcap="1"] .nsat-body.lead .nsat-s:first-child::first-letter{',
    '  float:left;font-family:var(--heading-font);font-size:3.1em;line-height:.78;',
    '  padding:.02em .08em 0 0;color:var(--accent)}',
    // layouts
    '.nsat-page[data-layout="text-left"]{grid-template-columns:1fr 1fr}',
    '.nsat-page[data-layout="text-right"]{grid-template-columns:1fr 1fr}',
    '.nsat-page[data-layout="text-right"] .nsat-text{order:2}',
    '.nsat-page[data-layout="split-even"]{grid-template-columns:1fr 1fr}',
    '.nsat-page[data-layout="media-hero"]{grid-template-rows:60% 1fr;grid-template-columns:1fr}',
    '.nsat-page[data-layout="media-hero"] .nsat-media{order:1}',
    '.nsat-page[data-layout="media-hero"] .nsat-text{order:2;text-align:center}',
    '.nsat-page[data-layout="text-only"]{grid-template-columns:minmax(0,760px);justify-content:center;text-align:left}',
    '.nsat-page[data-layout="title-card"]{grid-template-rows:1fr auto;grid-template-columns:1fr;',
    '  text-align:center;place-items:center}',
    '.nsat-page[data-layout="title-card"] .nsat-text{align-self:end}',
    '.nsat-page[data-layout="title-card"] .nsat-media{align-self:start;max-height:34%}',
    '.nsat-page[data-layout="title-card"] .nsat-heading{font-size:clamp(28px,5vw,58px)}',
    // captions
    '.nsat-caption{position:absolute;left:0;right:0;bottom:0;text-align:center;padding:10px 8%;',
    '  font-size:clamp(14px,1.7vw,19px);color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.55));',
    '  pointer-events:none;opacity:0}',
    '.nsat-caption.show{opacity:1}',
    // control bar
    '.nsat-bar{flex:0 0 auto;display:flex;align-items:center;gap:14px;padding:10px 18px;',
    '  background:var(--panel);border-top:1px solid var(--line)}',
    '.nsat-btn{appearance:none;border:1px solid var(--line);background:transparent;color:var(--ink);',
    '  width:40px;height:40px;border-radius:50%;cursor:pointer;font-size:16px;line-height:1;',
    '  display:flex;align-items:center;justify-content:center;flex:0 0 auto}',
    '.nsat-btn:hover{border-color:var(--accent);color:var(--accent)}',
    '.nsat-btn[disabled]{opacity:.35;cursor:default}',
    '.nsat-scrub{flex:1;height:4px;background:var(--line);border-radius:2px;cursor:pointer;position:relative}',
    '.nsat-fill{position:absolute;left:0;top:0;bottom:0;width:0;background:var(--accent);border-radius:2px}',
    '.nsat-count{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;min-width:52px;text-align:center}',
    '.nsat-toggle{font-size:12px;color:var(--muted);background:none;border:1px solid var(--line);',
    '  border-radius:14px;padding:5px 11px;cursor:pointer}',
    '.nsat-toggle.active{color:var(--accent);border-color:var(--accent)}',
    '.nsat-note{position:absolute;left:0;right:0;top:0;text-align:center;font-size:12px;color:var(--muted);',
    '  padding:4px;background:var(--panel);opacity:.9}'
  ].join('\n');

  // ------------------------------------------------------------- VTT parser
  // Small, self-contained; we never trust the browser TextTrack for reveal.
  function toSeconds(stamp) {
    var parts = stamp.trim().split(':');
    var s = 0;
    for (var i = 0; i < parts.length; i++) {
      s = s * 60 + parseFloat(parts[i].replace(',', '.'));
    }
    return s;
  }

  function parseVTT(text) {
    if (!text) { return []; }
    var lines = text.replace(/\r/g, '').split('\n');
    var cues = [];
    var i = 0;
    for (; i < lines.length; i++) {
      var line = lines[i];
      if (line.indexOf('-->') === -1) { continue; }
      var bits = line.split('-->');
      var start = toSeconds(bits[0]);
      var end = toSeconds((bits[1] || '').split(/\s+/)[0] || bits[1]);
      var buf = [];
      i++;
      for (; i < lines.length && lines[i].trim() !== ''; i++) {
        buf.push(lines[i]);
      }
      cues.push({ start: start, end: end, text: buf.join(' ').trim() });
    }
    return cues;
  }

  // Split body prose into sentences, keeping terminal punctuation. Abbreviation
  // handling is intentionally light — narration text is short and hand-written.
  function splitSentences(body) {
    if (!body) { return []; }
    var normalized = body.replace(/\s+/g, ' ').trim();
    if (!normalized) { return []; }
    var matches = normalized.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g);
    if (!matches) { return [normalized]; }
    return matches.map(function (s) { return s.trim(); }).filter(Boolean);
  }

  // ------------------------------------------------------------- fetch helper
  function loadText(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) { throw new Error('HTTP ' + r.status); }
      return r.text();
    });
  }

  // ------------------------------------------------------------------ engine
  function Runtime(bundle, mount, opts) {
    this.bundle = bundle;
    this.data = bundle.pages;
    this.opts = opts || {};
    this.pages = this.data.pages || [];
    this.theme = (this.data.course && this.data.course.theme) || 'minimal-white';
    this.accent = (this.data.course && this.data.course.accentColor) || null;
    this.policy = this.data.policy || { autoplay: true, minDwellSeconds: 0 };
    this.current = -1;
    this.readonly = false;
    this.captions = false;
    this.views = [];       // per-page render state
    this.mount = mount;
    this.onShow = this.opts.onShow || null;  // hook: called with page index on show
    this.startAt = this.opts.startAt || 0;   // resume location
  }

  Runtime.prototype.applyTheme = function () {
    var theme = THEMES[this.theme] || THEMES['minimal-white'];
    var root = this.root;
    Object.keys(theme).forEach(function (k) {
      if (k === '--drop-cap') { return; }
      root.style.setProperty(k, theme[k]);
    });
    if (this.accent) { root.style.setProperty('--accent', this.accent); }
    root.setAttribute('data-dropcap', theme['--drop-cap'] || '0');
  };

  Runtime.prototype.build = function () {
    var doc = this.mount.ownerDocument;
    var style = doc.createElement('style');
    style.textContent = CSS;
    doc.head.appendChild(style);

    var root = doc.createElement('div');
    root.className = 'nsat-root';
    root.tabIndex = 0;
    this.root = root;
    this.applyTheme();

    var stage = doc.createElement('div');
    stage.className = 'nsat-stage';
    this.stage = stage;
    root.appendChild(stage);

    var caption = doc.createElement('div');
    caption.className = 'nsat-caption';
    stage.appendChild(caption);
    this.captionEl = caption;

    this.buildBar(doc, root);
    this.mount.appendChild(root);

    var self = this;
    root.addEventListener('keydown', function (e) { self.onKey(e); });

    // Render every page up front (they stack; only one is visible).
    this.pages.forEach(function (page, i) { self.renderPage(doc, page, i); });

    var start = this.startAt || 0;
    if (start < 0 || start >= this.pages.length) { start = 0; }
    this.go(start);
  };

  Runtime.prototype.buildBar = function (doc, root) {
    var self = this;
    var bar = doc.createElement('div');
    bar.className = 'nsat-bar';

    function mk(cls, label, aria) {
      var b = doc.createElement('button');
      b.className = cls;
      b.textContent = label;
      b.setAttribute('aria-label', aria);
      return b;
    }

    this.prevBtn = mk('nsat-btn', '‹', 'Previous page');
    this.playBtn = mk('nsat-btn', '▶', 'Play or pause narration');
    this.nextBtn = mk('nsat-btn', '›', 'Next page');

    var scrub = doc.createElement('div');
    scrub.className = 'nsat-scrub';
    scrub.setAttribute('role', 'slider');
    scrub.setAttribute('aria-label', 'Narration progress');
    var fill = doc.createElement('div');
    fill.className = 'nsat-fill';
    scrub.appendChild(fill);
    this.fill = fill;

    this.countEl = doc.createElement('div');
    this.countEl.className = 'nsat-count';

    this.capBtn = doc.createElement('button');
    this.capBtn.className = 'nsat-toggle';
    this.capBtn.textContent = 'CC';
    this.roBtn = doc.createElement('button');
    this.roBtn.className = 'nsat-toggle';
    this.roBtn.textContent = 'Read';

    bar.appendChild(this.prevBtn);
    bar.appendChild(this.playBtn);
    bar.appendChild(this.nextBtn);
    bar.appendChild(scrub);
    bar.appendChild(this.countEl);
    bar.appendChild(this.capBtn);
    bar.appendChild(this.roBtn);
    root.appendChild(bar);

    this.prevBtn.addEventListener('click', function () { self.go(self.current - 1); });
    this.nextBtn.addEventListener('click', function () { self.go(self.current + 1); });
    this.playBtn.addEventListener('click', function () { self.togglePlay(); });
    this.capBtn.addEventListener('click', function () { self.toggleCaptions(); });
    this.roBtn.addEventListener('click', function () { self.toggleReadonly(); });
    scrub.addEventListener('click', function (e) {
      var v = self.views[self.current];
      if (!v || !v.audio) { return; }
      var rect = scrub.getBoundingClientRect();
      var ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      if (v.audio.duration) { v.audio.currentTime = ratio * v.audio.duration; }
    });
  };

  Runtime.prototype.renderPage = function (doc, page, index) {
    var self = this;
    var el = doc.createElement('div');
    el.className = 'nsat-page';
    el.setAttribute('data-layout', page.layout || 'text-only');

    var text = doc.createElement('div');
    text.className = 'nsat-text';

    var hasHeading = page.text && page.text.heading;
    if (hasHeading) {
      var h = doc.createElement('h2');
      h.className = 'nsat-heading';
      h.textContent = page.text.heading;
      text.appendChild(h);
    }
    if (page.text && page.text.subtitle) {
      var sub = doc.createElement('div');
      sub.className = 'nsat-subtitle';
      sub.textContent = page.text.subtitle;
      text.appendChild(sub);
    }

    var bodyEl = doc.createElement('p');
    bodyEl.className = 'nsat-body lead';
    var sentences = splitSentences(page.text ? page.text.body : '');
    var spans = [];
    sentences.forEach(function (sentence, si) {
      var span = doc.createElement('span');
      span.className = 'nsat-s';
      span.textContent = sentence + ' ';
      bodyEl.appendChild(span);
      spans.push(span);
    });
    text.appendChild(bodyEl);

    var hasMediaSlot = page.layout !== 'text-only';
    var mediaEl = null;
    var lottieAnim = null;
    if (hasMediaSlot && page.media && page.media.type) {
      mediaEl = doc.createElement('div');
      mediaEl.className = 'nsat-media';
      lottieAnim = this.renderMedia(doc, mediaEl, page.media);
    }

    // DOM order: media first only where the layout expects media on top/left
    // is handled via CSS `order`; keep source order text→media for reading.
    el.appendChild(text);
    if (mediaEl) { el.appendChild(mediaEl); }
    this.stage.appendChild(el);

    // audio element (kept out of the visual flow)
    var audio = null;
    if (page.audio && page.audio.src) {
      audio = doc.createElement('audio');
      audio.preload = 'auto';
      audio.src = page.audio.src;
      // optional visible captions track (independent of the reveal effect)
      el.appendChild(audio);
    }

    var view = {
      el: el, audio: audio, spans: spans, sentences: sentences,
      cues: [], cuesReady: false, maxTime: 0, ended: false,
      lottie: lottieAnim, mismatch: false
    };
    this.views[index] = view;

    // parse VTT (inline bundle preferred, else fetch)
    if (page.vtt && page.vtt.src) {
      var inline = this.bundle.vtt && this.bundle.vtt[page.vtt.src];
      if (inline != null) {
        this.attachCues(view, parseVTT(inline));
      } else {
        loadText(page.vtt.src).then(function (t) {
          self.attachCues(view, parseVTT(t));
        }).catch(function () {
          self.attachCues(view, []); // no cues -> reveal all
        });
      }
    } else {
      this.attachCues(view, []); // no timing -> reveal all immediately
    }

    if (audio) {
      audio.addEventListener('timeupdate', function () { self.onTime(index); });
      audio.addEventListener('ended', function () { self.onEnded(index); });
      audio.addEventListener('play', function () { self.updatePlayBtn(index); });
      audio.addEventListener('pause', function () { self.updatePlayBtn(index); });
      audio.addEventListener('loadedmetadata', function () { self.onTime(index); });
    }
  };

  Runtime.prototype.renderMedia = function (doc, host, media) {
    if (media.type === 'image') {
      var img = doc.createElement('img');
      img.src = media.src;
      img.alt = media.alt || '';
      host.appendChild(img);
      return null;
    }
    if (media.type === 'video') {
      var vid = doc.createElement('video');
      vid.src = media.src;
      vid.muted = true;         // invariant: media is always silent
      vid.defaultMuted = true;
      vid.loop = true;
      vid.playsInline = true;
      vid.setAttribute('aria-label', media.alt || '');
      host.appendChild(vid);
      vid.play().catch(function () {});
      return null;
    }
    if (media.type === 'lottie') {
      var box = doc.createElement('div');
      box.className = 'nsat-lottie';
      var inner = doc.createElement('div');
      box.appendChild(inner);
      host.appendChild(box);
      if (window.lottie) {
        var data = this.bundle.lottie && this.bundle.lottie[media.src];
        var cfg = {
          container: inner, renderer: 'svg', loop: true, autoplay: true
        };
        if (data) { cfg.animationData = data; } else { cfg.path = media.src; }
        try { return window.lottie.loadAnimation(cfg); } catch (e) { return null; }
      }
      return null;
    }
    return null;
  };

  Runtime.prototype.attachCues = function (view, cues) {
    view.cues = cues;
    view.cuesReady = true;
    // Reveal is monotonic; recompute against whatever time we've reached.
    if (cues.length === 0 || cues.length !== view.sentences.length) {
      // count mismatch (or no timing): reveal everything, non-destructively.
      view.mismatch = cues.length !== 0 && cues.length !== view.sentences.length;
      view.spans.forEach(function (s) { s.classList.add('rev'); });
    } else {
      this.applyReveal(view);
    }
  };

  Runtime.prototype.applyReveal = function (view) {
    if (this.readonly) {
      view.spans.forEach(function (s) { s.classList.add('rev'); });
      return;
    }
    var t = view.maxTime;
    for (var i = 0; i < view.spans.length; i++) {
      var cue = view.cues[i];
      if (cue && cue.start <= t + 0.001) {
        view.spans[i].classList.add('rev');
      }
    }
  };

  Runtime.prototype.onTime = function (index) {
    var view = this.views[index];
    if (!view || !view.audio) { return; }
    var t = view.audio.currentTime;
    if (t > view.maxTime) { view.maxTime = t; }  // monotonic high-water mark
    if (view.cuesReady && view.cues.length === view.sentences.length && view.cues.length) {
      this.applyReveal(view);
    }
    if (index === this.current) {
      var dur = view.audio.duration || 0;
      this.fill.style.width = dur ? (Math.min(1, t / dur) * 100) + '%' : '0%';
      if (this.captions) { this.updateCaption(view, t); }
    }
  };

  Runtime.prototype.updateCaption = function (view, t) {
    var active = '';
    for (var i = 0; i < view.cues.length; i++) {
      if (t >= view.cues[i].start && t <= view.cues[i].end) { active = view.cues[i].text; break; }
    }
    this.captionEl.textContent = active;
    this.captionEl.classList.toggle('show', !!active);
  };

  Runtime.prototype.onEnded = function (index) {
    var view = this.views[index];
    if (view) { view.ended = true; }
    if (index === this.current) { this.updatePlayBtn(index); }
  };

  Runtime.prototype.updatePlayBtn = function (index) {
    if (index !== this.current) { return; }
    var view = this.views[index];
    if (!view || !view.audio) { this.playBtn.textContent = '▶'; this.playBtn.disabled = true; return; }
    this.playBtn.disabled = false;
    if (view.ended && view.audio.paused) { this.playBtn.textContent = '↻'; }
    else if (view.audio.paused) { this.playBtn.textContent = '▶'; }
    else { this.playBtn.textContent = '⏸'; }
  };

  Runtime.prototype.togglePlay = function () {
    var view = this.views[this.current];
    if (!view || !view.audio) { return; }
    var audio = view.audio;
    if (audio.paused) {
      if (view.ended || audio.ended) {
        audio.currentTime = 0;
        view.ended = false;
        // replay re-reveals from the top; keep already-seen text (monotonic)
      }
      audio.play().catch(function () {});
    } else {
      audio.pause();
    }
  };

  Runtime.prototype.go = function (index) {
    if (index < 0 || index >= this.pages.length || index === this.current) {
      this.updateNav();
      return;
    }
    // pause the outgoing page's audio
    var prev = this.views[this.current];
    if (prev && prev.audio) { prev.audio.pause(); }

    this.current = index;
    for (var i = 0; i < this.views.length; i++) {
      this.views[i].el.classList.toggle('on', i === index);
    }
    var view = this.views[index];

    // Tracking hook: "shown = seen" fires the moment the page is displayed.
    if (this.onShow) { this.onShow(index); }

    this.captionEl.classList.remove('show');
    this.fill.style.width = '0%';
    this.updateNav();
    this.updatePlayBtn(index);

    // autoplay attempt (best effort; no error surfaced if blocked)
    if (this.policy.autoplay && view.audio && !this.readonly) {
      var self = this;
      view.audio.play().then(function () {
        self.updatePlayBtn(index);
      }).catch(function () {
        self.updatePlayBtn(index); // stays paused, button shows ▶
      });
    }
    if (this.readonly) { this.applyReveal(view); }
  };

  Runtime.prototype.updateNav = function () {
    this.prevBtn.disabled = this.current <= 0;
    this.nextBtn.disabled = this.current >= this.pages.length - 1;
    this.countEl.textContent = (this.current + 1) + ' / ' + this.pages.length;
  };

  Runtime.prototype.toggleCaptions = function () {
    this.captions = !this.captions;
    this.capBtn.classList.toggle('active', this.captions);
    if (!this.captions) { this.captionEl.classList.remove('show'); }
    else {
      var view = this.views[this.current];
      if (view && view.audio) { this.updateCaption(view, view.audio.currentTime); }
    }
  };

  Runtime.prototype.toggleReadonly = function () {
    this.readonly = !this.readonly;
    this.root.classList.toggle('readonly', this.readonly);
    this.roBtn.classList.toggle('active', this.readonly);
    if (this.readonly) {
      // reveal everything, hide audio affordance
      var v = this.views[this.current];
      if (v && v.audio) { v.audio.pause(); }
      this.playBtn.disabled = true;
    } else {
      this.updatePlayBtn(this.current);
    }
  };

  Runtime.prototype.onKey = function (e) {
    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      this.go(this.current + 1); e.preventDefault();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      this.go(this.current - 1); e.preventDefault();
    } else if (e.key === ' ' || e.key === 'Spacebar') {
      if (!this.readonly) { this.togglePlay(); e.preventDefault(); }
    }
  };

  // --------------------------------------------------------------- bootstrap
  function readBundle() {
    if (window.__COURSE__) { return Promise.resolve(window.__COURSE__); }
    var inline = document.getElementById('course-bundle');
    if (inline && inline.textContent.trim()) {
      return Promise.resolve(JSON.parse(inline.textContent));
    }
    // Last resort: fetch pages.json (works over http, e.g. inside an LMS).
    return loadText('pages.json').then(function (t) {
      return { pages: JSON.parse(t), vtt: {}, lottie: {} };
    });
  }

  // Build a runtime onto #nsat-app (or body) from a bundle. Returns the runtime.
  function mount(bundle, opts) {
    if (!bundle.vtt) { bundle.vtt = {}; }
    if (!bundle.lottie) { bundle.lottie = {}; }
    var host = document.getElementById('nsat-app') || document.body;
    var rt = new Runtime(bundle, host, opts || {});
    window.__NSAT_RUNTIME__ = rt;
    rt.build();
    return rt;
  }

  // Default bootstrap: no SCORM wiring. Used by the authoring preview and any
  // standalone open. The exported index.html sets __NSAT_NO_AUTOBOOT__ and
  // drives its own SCORM-aware boot instead.
  function boot() {
    readBundle().then(function (bundle) {
      mount(bundle, {});
    }).catch(function (err) {
      var m = document.getElementById('nsat-app') || document.body;
      m.textContent = 'Failed to load course: ' + err.message;
    });
  }

  // Expose parts for the exported index.html, the authoring tool, and tests.
  window.NSATRuntime = {
    parseVTT: parseVTT, splitSentences: splitSentences, THEMES: THEMES,
    Runtime: Runtime, readBundle: readBundle, mount: mount, boot: boot
  };

  if (!window.__NSAT_NO_AUTOBOOT__) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
})();
