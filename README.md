# Narrated Slide Authoring Tool

A single-file, local, no-backend web app that authors **narrated two-column
slide courses** — pages of text + media, with the text fading in sentence by
sentence in sync with a narration audio track (timed by an imported `.vtt`
file). It **exports a folder** that drops straight into the companion **SCORM
1.2 Packager**, with no manual wiring.

See [`PLAN.md`](PLAN.md) for the full specification and the durable
`pages.json` schema contract.

## Use it

Open **`index.html`** in Chrome or Edge — double-click it, no server, no build,
no network. That single file is the whole authoring tool (it embeds the runtime,
the SCORM helper, and a vendored copy of lottie-web that ship in every export).

In the tool:

- **Pages panel** (left): add / duplicate / delete / drag-reorder pages.
  Reordering preserves each page's stable `id`.
- **Live preview** (center): the current page rendered by the *real* runtime,
  at 16:9. **Play through** plays the page's narration and runs the reveal.
- **Inspector** (right): theme + accent color, layout template, text fields with
  a live word counter (amber near the budget, red over it), and drop-zones for
  media / audio / VTT.
- **Save JSON / Load JSON**: round-trips the entire project — assets included —
  as a single `course.json`.
- **Export…**: writes a SCORM-ready folder (or a `.zip`). Export is **blocked**
  if any page is over its word budget, and **surfaces warnings** (cue/sentence
  mismatch, missing audio/VTT, oversized images, media on a text-only layout).

## What an export contains

```
my-course/
├── index.html      # bootstraps the runtime, wires SCORM.init()/setComplete()
├── runtime.js      # paged runtime + reveal engine + vendored lottie-web
├── scorm-api.js    # the shared SCORM 1.2 seam
├── pages.json      # authored data (schema — see PLAN.md §7)
└── assets/         # narration-NN.mp3/.vtt, media-NN.*
```

`index.html` also inlines the course data plus each page's VTT text and any
Lottie JSON, so an exported course runs even when opened directly from disk
(`file://`, where `fetch()` is blocked) as well as inside an LMS over HTTP.

## Repository layout

| Path | What it is |
|------|------------|
| `index.html` | **Built deliverable** — the self-contained authoring tool |
| `src/runtime.js` | Exported course engine: VTT parser, reveal, 6 templates, audio UX, themes, a11y |
| `src/scorm-api.js` | SCORM 1.2 helper (`SCORM` global) |
| `src/export-index.html` | Template for an exported course's `index.html` |
| `src/authoring.*` | Authoring UI shell, styles, and logic |
| `vendor/lottie_light.min.js` | Vendored lottie-web (bundled into `runtime.js` on export) |
| `build.mjs` | Inlines `src/` + vendor into `index.html` |
| `sample/` | A hand-authored example course — open `sample/index.html` |
| `tests/` | Fixture generator, sample builder, and the Chromium smoke test |

## Develop

The shipped app needs no build to *run*. `build.mjs` is a developer convenience
that assembles the single file from the readable `src/` pieces.

```bash
npm install            # dev-only: playwright-core for the smoke test
npm run build          # regenerate index.html from src/
npm test               # build + fixtures + sample + headless Chromium smoke test
```

`npm test` verifies the reveal engine (sentence reveal tracks audio time and is
monotonic), the six templates, the live preview, the word-budget counter, the
full zip export, and the SCORM completion seam against a mock LMS.

## Scope

This is **v1** per `PLAN.md`. It imports VTT (does not author timing), plays
media silently (narration is the only voice), tracks completion permissively
("shown = seen"), and ships three distinct themes with a per-course accent
color. The companion **SCORM 1.2 Packager** wraps an exported folder into a
SCORM zip; this tool never emits SCORM itself — the seam is `scorm-api.js`.
