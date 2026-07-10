# Narrated Slide Authoring Tool — PLAN

A single-file, local, no-backend web app that authors **narrated two-column
slide courses** — pages of text + media, with the text fading in sentence by
sentence in sync with a narration audio track (timed by an imported `.vtt`
file). It **exports a folder** that drops straight into the companion **SCORM
1.2 Packager**, with no manual wiring.

Two tools, one seam: this tool *produces* course folders; the packager *wraps*
them in SCORM. Neither needs to know the other's internals. Every folder this
tool exports passes the packager's pre-flight checks by construction.

---

## Status

v1 built. The authoring tool is the self-contained `index.html` (assembled by
`build.mjs` from `src/`); the exported runtime is `src/runtime.js`, the SCORM
seam is `src/scorm-api.js`, and a hand-authored example lives in `sample/`. A
headless-Chromium smoke test (`npm test`) exercises the reveal engine, the six
templates, the word budgets, the full export, and the SCORM completion seam.
See `README.md` for usage. This document remains the spec of record and the
`pages.json` contract in §7 — keep it honest as the code evolves.

---

## 1. Scope

### In scope (v1)
- Author multi-page narrated courses in the browser, fully offline.
- Six layout templates; author picks one per page.
- Sentence-level text reveal driven by an **imported** VTT file per page.
- Three media types per page: image, video (silent), Lottie animation.
- Per-template word budgets, soft-enforced while editing, hard-blocked at export.
- 2–3 preset themes; per-course accent-color tweak.
- Live preview + "play through" of the current page.
- Save/load the whole project as `course.json`.
- Export a SCORM-ready folder (`index.html`, `runtime.js`, `scorm-api.js`,
  `pages.json`, `assets/`).

### Out of scope (v1) — named to prevent scope creep
- VTT editing / timing generation (import only).
- Audio recording or editing.
- Image or video editing.
- Quiz / assessment building.
- Theme *editor* beyond preset + accent color.
- Per-page minimum-dwell gating (built in but **disabled**; see §6).
- Word-level or hybrid reveal (sentence-level only in v1).

---

## 2. Architecture

- **Single HTML file**, same family as the packager. No backend, no build step,
  no network dependency at runtime. Should run by double-clicking the file.
- **Chromium-first** (Chrome/Edge) — matches the packager's browser assumptions
  (File System Access / `webkitdirectory`, `CompressionStream`).
- **State** lives in memory as one project object, serialized to/from
  `course.json`. Binary assets held in an in-memory asset table (filename →
  Blob), written into `assets/` only at export.
- **The exported runtime is reused as the authoring preview** (rendered in an
  iframe fed the current project). Build the runtime first; the preview is the
  payoff.

---

## 3. Layout templates (6)

Authors choose one per page from a named menu. Each has its own word budget.

| Template     | Composition                                             | Budget (words) |
|--------------|---------------------------------------------------------|:--------------:|
| Text-Left    | Heading + prose left, media panel right                 | 90             |
| Text-Right   | Mirror of Text-Left                                     | 90             |
| Media-Hero   | Media ~60% (top/left), short text beside/beneath        | 45             |
| Text-Only    | Single centered text column, no media slot              | 140            |
| Split-Even   | 50/50, media and text equal weight from the top         | 90             |
| Title-Card   | Big centered heading + subtitle, minimal body, small media | 25          |

Budgets are **placeholders** — tune once real content sits in the layouts. Do
**not** add a 7th template in v1; a 7th almost always means splitting one of
these, which is a v2 conversation.

Two-column layout is the default posture to **avoid scrolling**. The no-scroll
guarantee only holds if text-per-page is bounded — hence the word budgets. This
is a feature, not a limitation: narrated content wants short, numerous pages.

---

## 4. Reveal engine

Sentence-level, VTT-timed, robust across pause/seek/replay.

- On page enter, **parse the VTT ourselves** (~40-line parser). Do **not** rely
  on the browser `TextTrack` / cue events — they are flaky for non-subtitle
  (programmatic) use.
- Parsed cues: `[{ start, end, text }]`. Split the page body into sentences and
  match to cues **by order** (assume 1:1). On count mismatch: reveal everything
  immediately and record an export-time warning (see §8).
- Each sentence renders as a `<span>` starting at `opacity: 0`,
  `transform: translateY(4px)`, transitioning ~400ms ease-out to visible.
- Drive reveal off the audio `timeupdate` event (poll), **not** scheduled
  `setTimeout`s.
- **Reveal is a monotonic function of the maximum `currentTime` reached**, not
  the instantaneous time. Consequences (all intended):
  - Pausing never un-reveals text the reader is already ahead on.
  - Scrubbing backward does not hide already-revealed sentences.
  - Scrubbing forward past un-narrated text reveals it (can't trap the learner).
  - This matches the permissive "shown = seen" completion policy (§6) — one
    coherent, forgiving stance throughout.

---

## 5. Media

One media slot per page (except Text-Only, which has none).

- **Image** — trivial. On import, **warn** if `> 2 MB` or `> 2000px` wide, with a
  one-click "downscale to fit" (non-destructive to the original file on disk;
  the tool stores the downscaled copy).
- **Video** — rendered **`muted` always**. Invariant: *narration audio is the
  voice of every page; media is always silent.* A talking-head video is handled
  by extracting its audio to the narration MP3 and letting the video play muted.
  One code path, predictable.
- **Lottie** — needs `lottie-web` (~250 KB min). **Vendor one copy** that ships
  in every exported course. `.json` goes in `assets/`. Autoplay + loop by
  default; narration-synced playback is a v2 idea.

---

## 6. Tracking (SCORM integration)

Deliberately simple and permissive.

- **Shown = seen.** `SCORM.pages.mark(i)` fires the moment a page's DOM is on
  screen — no dwell, no audio-% gate, no forced Next.
- Resume via `SCORM.setLocation(i)`; restore via `SCORM.restorePages()` /
  `SCORM.getLocation()` on load.
- Completion fires `SCORM.setComplete()` when
  `SCORM.pages.count() === totalPages`.
- **Known trade:** a learner can rapid-click through and complete in seconds.
  Accepted for the movie-like, forgiving experience.
- **Escape hatch, built but disabled:** a per-page `minDwellSeconds` policy in
  `course.json` (default `0`). If a compliance regime later requires it, flip
  the value — no code change to the reveal or nav logic.

The exported `index.html` wires `SCORM.init()` on load and `SCORM.setComplete()`
at course end, so all four packager pre-flight checks pass automatically.

---

## 7. `pages.json` schema — the compatibility contract

This is the durable interface. Once real courses exist against it, changing it
breaks them. Stamp `schemaVersion` and migrate deliberately in future versions.
Field names below are the contract — name carefully now.

```jsonc
{
  "schemaVersion": 1,

  "course": {
    "title": "string",
    "theme": "editorial-paper | dark-instrument | minimal-white",
    "accentColor": "#RRGGBB",
    "outputName": "string"            // folder / zip base name
  },

  "policy": {
    "autoplay": true,                 // attempt autoplay on page enter
    "minDwellSeconds": 0              // 0 = disabled (see §6)
  },

  "pages": [
    {
      "id": "string",                 // stable unique id (not the index)
      "title": "string",              // author-facing + <title>/heading use
      "layout": "text-left | text-right | media-hero | text-only | split-even | title-card",

      "text": {
        "heading": "string",
        "subtitle": "string",         // used mainly by title-card
        "body": "string"              // plain/markdown; split into sentences at runtime
      },

      "media": {                      // omit or null for text-only
        "type": "image | video | lottie",
        "src": "assets/filename.ext",
        "alt": "string"               // accessibility; images/video
      },

      "audio": {
        "src": "assets/narration-NN.mp3"
      },

      "vtt": {
        "src": "assets/narration-NN.vtt"
        // cues are parsed at runtime, not stored here
      }
    }
  ]
}
```

Notes:
- `id` is stable and **not** the array index, so reordering pages never breaks
  resume bookmarks or references.
- `theme` is an enum of preset ids; `accentColor` is the only per-course visual
  tweak in v1.
- Author-only `notes` (if added) live in `course.json`, **not** in the exported
  `pages.json`.

---

## 8. Word budgets & validation

- **Soft cap while editing:** live word counter per page; turns **amber**
  approaching the template budget, **red** at/over. Author can keep typing.
- **Hard block at export:** if any page exceeds its budget, export is refused
  with a list ("2 pages over budget: 03, 07").
- **Export-time warnings** (allow, but surface):
  - VTT cue count ≠ sentence count on a page.
  - Missing audio/VTT on a page that has body text.
  - Oversized image not downscaled.
  - Media type mismatched to a template with no media slot (text-only).

Budgets are per-template (§3), not one flat number.

---

## 9. Themes

- Ship **2–3 presets**, authored to feel genuinely distinct so there's a real
  foundation to extend later:
  - `editorial-paper` — the paper-and-ink editorial look (serif, drop caps,
    rubric-red accent). Matches the existing paged demo.
  - `dark-instrument` — dark, technical, mono-accented (the packager's look).
  - `minimal-white` — quiet, high-whitespace, sans-serif.
- **Per-course control is limited to `accentColor`** in v1. Font/layout-metric
  swaps beyond the presets are a theme-*editor* product — out of scope.
- Each theme is a set of CSS custom properties consumed by both the runtime and
  the live preview.

---

## 10. Autoplay + audio UX

Behavior of the single play/pause/replay control:

- **Page enter →** runtime calls `audio.play()`. Allowed: audio starts, button
  shows ⏸. Blocked by browser policy: audio stays paused, button shows ▶, **no
  error shown** to the learner.
- **Click while playing →** pause; reveal freezes; button ▶. Revealed text
  **stays revealed** (§4 monotonic rule).
- **Click while paused →** play; reveal resumes from `currentTime`; button ⏸.
- **Audio ends →** button ↻ (replay); click restarts audio and re-reveals.
- **Next page →** autoplay attempted again (usually succeeds in-tab after the
  first user gesture on page 1).
- **Minimal scrubber:** a thin progress line with a fill, no numeric readout —
  ambient, movie-like. Lets a learner rewind a missed sentence.
- No playback-speed control in v1.

Optional: persist an "autoplay next page" learner preference. Nice-to-have, not
required for v1.

---

## 11. Accessibility

- Full transcript exists as **real text in the DOM**, only visually hidden
  (opacity) until revealed — screen readers get everything; Ctrl+F works.
- **Read-only mode** toggle: reveal all text immediately, hide audio controls —
  for fast readers or silent devices.
- Captions remain available as an option (the same VTT rendered normally on a
  `<track>`), independent of the reveal effect.
- Media `alt` text carried in the schema (§7).
- Keyboard navigation between pages (arrow keys), play/pause via space when the
  player is focused.

---

## 12. Authoring UI

```
┌────────────────────────────────────────────────────────────┐
│  Course title            [Save JSON] [Load JSON] [Export]   │
├────────┬───────────────────────────────────┬───────────────┤
│ Pages  │                                   │ Inspector     │
│        │        LIVE PREVIEW               │ Layout: ▾     │
│ ▸ 01   │        (current page as the       │ Title: ___    │
│ ● 03   │         learner will see it,      │ Body:  ___    │
│ ▸ 04   │         at target aspect ratio)   │  86/90 words  │
│ + Add  │        [▶ play through]           │ Media: [drop] │
│        │                                   │ Audio: [drop] │
│        │                                   │ VTT:   [drop] │
└────────┴───────────────────────────────────┴───────────────┘
```

- **Pages panel:** list with reorder (drag), add / duplicate / delete. Reorder
  must preserve `id` (§7).
- **Preview:** renders the current page via the real runtime in an iframe, at a
  fixed aspect ratio (~16:9, ~900px) so authors see what learners see.
- **"Play through":** plays the current page's audio and runs the reveal —
  per-page (simpler; sufficient for v1).
- **Inspector:** template picker, text fields with live word counter, and
  drop-zones for media / audio / VTT.
- **Changing a page's template → warn and allow.** Text may now exceed budget or
  media aspect may not fit; surface it, but it's the author's call. The preview
  must render out-of-bounds content gracefully, never crash.

---

## 13. Export

Produces a folder (the packager's input):

```
my-course/
├── index.html      # bootstraps runtime, loads pages.json, wires SCORM
├── runtime.js      # paged runtime + reveal engine + vendored lottie-web
├── scorm-api.js    # dropped in ready (from the packager project)
├── pages.json      # authored data (schema §7)
└── assets/
    ├── narration-01.mp3
    ├── narration-01.vtt
    ├── slide-01.jpg
    └── ...
```

- `index.html` includes `scorm-api.js`, calls `SCORM.init()` and, at course end,
  `SCORM.setComplete()` — so the packager's four checks pass by construction.
- Export may also offer a **zip** download for convenience, but the folder-of-
  files is the canonical output that feeds the packager.

---

## 14. Build order

Build the **runtime first**, before the authoring UI. From day one you can
hand-write a `pages.json`, open the export in a browser, and see the finished
learner experience. Every later step only makes authoring more comfortable — the
output is already real.

1. **Data model + `course.json` round-trip.** The foundation. Small.
2. **Runtime** (exported course engine): reveal engine, six templates, audio
   UX, SCORM wiring, accessibility. The meaty part (~500–700 lines). Test
   against a hand-authored `pages.json`.
3. **Authoring UI shell:** pages panel, inspector, save/load. No preview yet.
4. **Live preview:** embed the runtime in an iframe fed the current project.
   (This is why the runtime comes first — the preview *is* the runtime.)
5. **Export:** bundle runtime + assets + `scorm-api.js` + `index.html` into the
   output folder (and optional zip).
6. **Polish:** word-count pressure, export warnings, keyboard shortcuts,
   scrubber, autoplay-next preference, read-only mode.

---

## 15. Open items to revisit (not blocking v1)

- Tune per-template word budgets against real content.
- Decide whether to persist the learner "autoplay next" preference, and where
  (can't use localStorage inside some LMS frames reliably — consider
  `suspend_data` budget first).
- Word-level / hybrid reveal as a possible v2 (would need forced-alignment
  tooling or runtime word-distribution across a sentence's cue).
- Narration-synced Lottie playback (v2).
- Optional per-page `minDwellSeconds` UI, if compliance ever requires it.

---

## Companion project

This tool's output is consumed by the **SCORM 1.2 Packager** (separate repo /
folder): a single-file local web app that wraps a content folder into a valid
SCORM 1.2 zip (single SCO, completion tracking). The shared runtime helper is
`scorm-api.js`. Keep the seam clean: this tool never emits SCORM; the packager
never parses pages.
