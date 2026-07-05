# HyperFrames Reel Pipeline — Design Spec

**Date:** 2026-07-04
**Status:** Approved — ready for implementation plan
**Approach:** A (thin swap — keep Node orchestrator, replace render layer with HyperFrames, add dashboard + batch queue)

---

## 1. Goal

Convert the existing single-video Instagram Reel / YouTube Short pipeline into a batch system that:

- Renders many reels unattended from a queue of user-written scripts.
- Uses HyperFrames (HTML/GSAP) for the render layer (replaces Remotion).
- Uses GSAP motion-graphics backgrounds (drops Pexels stock footage).
- Ships a local dashboard for queueing, triggering, monitoring, and reviewing reels.
- Stays 100% free where possible; ElevenLabs remains until user chooses to swap for Kokoro (local, free) via a `.env` toggle — zero code change.
- Never auto-posts. Outputs MP4 + caption/hashtag sidecar for manual upload to Instagram Reels and YouTube Shorts.

## 2. Non-goals

- Auto-posting to Instagram/YouTube APIs.
- Auto-generating scripts (user writes them).
- Multi-user, auth, or remote hosting. Local single-user only.
- Editing captured footage (no `embedded-captions` matte occlusion — reels are faceless).
- Migrating away from ElevenLabs during this project (deferred; `.env` toggle makes the swap trivial later).

## 3. Setup — completed

Verified in the current environment:

- `hyperframes` engine v0.7.31 installed (`node_modules/hyperframes` present).
- `ffmpeg` 8.1.2 on PATH.
- HyperFrames agent skills installed under `.agents/skills/` (includes `hyperframes-core`, `hyperframes-media`, `faceless-explainer`, `motion-graphics`, `remotion-to-hyperframes`, etc.).
- Node v25.2.1. whisper-cli + ggml models remain on disk but are unused by the new pipeline (hyperframes-media's audio engine handles transcription). Kept out of scope for cleanup; can be deleted later.

No further installs required.

## 4. Architecture

### 4.1 Directory layout

```
pipeline-input/
  queue/                    NEW — batch input
    001-technology/
      script.txt            Telugu script (voiceover)
      caption.txt           transliterated Latin-Telugu caption
    002-ai-future/
      ...
  bgm/                      NEW — multiple royalty-free tracks; picker rotates
    ambient.mp3
    tech.mp3
    ...
  .env                      unchanged (ELEVENLABS_API_KEY, GEMINI_API_KEY, optional HEYGEN_API_KEY)

pipeline-work/              NEW — per-run scratch, gitignored
  <date>/<id>/
    voiceover.wav
    voiceover.words.json    word-level timings (from HeyGen native OR chained whisper)
    theme.json              Gemini strict pick: {theme, palette, motion}
    audio_meta.json         hyperframes-media output
    index.html              generated composition
    assets/                 hyperframes assets folder (audio, bgm)

pipeline-output/            existing — final deliverables
  <date>/
    001-technology.mp4
    001-technology.txt      sidecar: title + caption + hashtags
    log.jsonl               per-render row (dashboard reads this)

scripts/
  render.mjs                REWRITTEN — orchestrator (batch queue walker)
  server.mjs                NEW — dashboard backend (Node http, zero deps)
  themes/                   NEW — 7 GSAP composition templates
    neural-grid.html
    data-stream.html
    circuit-flow.html
    cosmic-ai.html
    code-editor.html
    minimal-mono.html
    city-pulse.html
    _shared/                shared CSS/JS partials
  lib/                      NEW — orchestrator modules (see 4.3)
    gemini-theme.mjs
    build-composition.mjs
    caption-timing.mjs
    audio.mjs
    sidecar.mjs
    log.mjs

src/                        DELETED — Remotion tree (Root.tsx, Reel.tsx, KenBurnsBackground.tsx, Captions.tsx, utils/)
                            EXCEPT utils/wordTiming.ts + utils/fitText.ts logic ported into scripts/lib/caption-timing.mjs

index.html                  UPDATED — dashboard frontend (see 4.6)

docs/superpowers/specs/     this spec lives here
```

### 4.2 Per-item pipeline

For each `queue/<id>/`:

```
A. loadEnv                  read .env  (unchanged from current render.mjs)
B. audio.mjs                run hyperframes-media audio engine
                            script.txt → voiceover.wav + word timings + BGM ref
                            provider chain: HeyGen → ElevenLabs → Kokoro
                            replaces old steps B (ElevenLabs raw), C (whisper.cpp), D (clean-timestamps)
C. gemini-theme.mjs         strict-pick 1 of 7 themes from script text
                            validate → retry → keyword fallback → theme.json
D. build-composition.mjs    read theme template + word timings + caption.txt
                            emit pipeline-work/<date>/<id>/index.html
                            symlink/copy assets into work dir
E. hyperframes render       `npx hyperframes render` → pipeline-output/<date>/<id>.mp4
F. sidecar.mjs              write <id>.txt: title, caption, hashtags
G. log.mjs                  append row to pipeline-output/<date>/log.jsonl
```

Between items: continue on failure. One bad script does not stop the batch. Failures are logged with `status: "failed"` and error text; dashboard shows them in the failed filter.

### 4.3 Orchestrator modules (`scripts/lib/`)

Each module is small, pure where possible, and unit-testable without the full pipeline.

**`audio.mjs`** — thin wrapper around `.agents/skills/hyperframes-media/scripts/audio.mjs`.
- Build an `audio_request.json`: `{ provider: auto, lines: [{id: "voice", text: <script>}], bgm: {mode: "none"} }` (BGM handled locally, see 4.7).
- Spawn the engine, wait, read `audio_meta.json`.
- Return `{voicePath, words, durationSec}`.
- BGM is picked separately from `pipeline-input/bgm/` — see 4.7. We do not use HeyGen BGM retrieval (needs credential) or MusicGen (heavy local dep).

**`gemini-theme.mjs`** — strict theme classifier. See §5.

**`build-composition.mjs`** — codegen. Reads `scripts/themes/<theme>.html` (a template with `{{PLACEHOLDER}}` markers), injects word timings, caption text chunks, duration, BGM path, voiceover path. Emits `pipeline-work/<date>/<id>/index.html` per hyperframes-core rules (§6).

**`caption-timing.mjs`** — port of `src/utils/wordTiming.ts` and `src/utils/fitText.ts` logic. Given transliterated `caption.txt` + Telugu word timings, produce word chunks with `{text, startSec, endSec, fontSize}` sized to safe-zone constraints.

**`sidecar.mjs`** — write `<id>.txt` with title (derived from script first line), caption text, hashtag set. Hashtags come from `theme.json` (each theme has a curated hashtag list) plus generic reel/short tags.

**`log.mjs`** — append-only JSONL. Fields: `{date, id, topic, caption, theme, status, durationSec, error?, mp4Path, sidecarPath}`. Dashboard reads this.

### 4.4 Batch orchestrator (`scripts/render.mjs`)

Rewritten. Walks `pipeline-input/queue/` sorted by folder name (numeric prefix drives order). Skips items already in today's `log.jsonl` with `status: "posted"` or `"posted-manual"` (idempotent re-runs). Runs items sequentially — audio.mjs and hyperframes render are both single-process-heavy; concurrency adds complexity without helping wall-time.

For each item, emits SSE-friendly stage events (see 4.6): `queued`, `audio-start`, `audio-done`, `theme-picked`, `composing`, `rendering`, `done|failed`. When run standalone (`npm run render`), stages log to stdout. When run under `server.mjs`, stages stream to the dashboard.

CLI flags:
- `--only <id>` — render one queue item.
- `--dry-run` — do everything except the hyperframes render call.
- `--force` — ignore idempotency, re-render.

### 4.5 Dashboard backend (`scripts/server.mjs`)

- Node built-in `http`. **Zero new npm dependencies.**
- Binds `127.0.0.1:5178`. Local-only, no auth.
- SSE stream for live progress.

**Endpoints:**

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | serve `index.html` |
| GET | `/api/queue` | list `pipeline-input/queue/*` items |
| POST | `/api/queue` | body `{id, script, caption}` → write files under `queue/<id>/` |
| DELETE | `/api/queue/:id` | remove queue item (only if not yet rendered) |
| POST | `/api/render` | body `{id?}` → spawn `render.mjs [--only <id>]` in child process; returns `{runId}` |
| GET | `/api/runs/:runId/events` | Server-Sent Events stream of pipeline stages |
| GET | `/api/log` | read all `pipeline-output/**/log.jsonl` rows |
| GET | `/api/reels/:date/:id.mp4` | stream MP4 with `Range` support (for `<video>` scrubbing) |
| GET | `/api/reels/:date/:id.txt` | return sidecar text |

**SSE event shape:** `{ts, id, stage, status: "start"|"done"|"error", detail?}`. Dashboard renders per-stage progress and appends to a log panel.

### 4.6 Dashboard frontend (`index.html` — updated)

Keep the existing ReelFlow visual design (Cormorant Garamond + Inter, cream/orange palette, sidebar navigation). Replace the dead sheet.best data path with `/api/*` calls. Rewire pages:

- **Dashboard** — stats from `/api/log` (total, success, failed, last render). Remove the endpoint input; add a "Render queue" button.
- **Automations** — replaces the aspirational stage list. Now shows: (a) live SSE feed of active run(s), stage-by-stage; (b) last N runs from log.
- **Content Library** — list `/api/log` rows, filter by `status`, thumbnail = poster frame or theme swatch, actions: `Play` (opens modal with `<video>` from `/api/reels/...`), `Copy caption` (from sidecar).
- **Analytics** — keep the Chart.js charts, drive from `/api/log`. Removes references to `reach` — we don't have real reach data without posting; charts show render volume, per-theme distribution, avg duration.
- **Settings** — surface env-var status (which TTS provider is active based on which key is set), BGM folder, disk usage of `pipeline-work/` + `pipeline-output/`, "Clear scratch" button.
- **Queue (new nav item)** — form: `id`, `script.txt` textarea, `caption.txt` textarea, `[Add to queue]`. Below it: current queue folders with `[Render just this]` and `[Remove]` per row, plus `[Render all]` at top.

Chart.js stays — CDN, no build step. All new JS is vanilla, no framework.

### 4.7 BGM handling

`pipeline-input/bgm/` holds 1+ user-supplied royalty-free tracks. Picker: hash of `(theme, id)` → track index (deterministic per-item, so re-renders are stable). Volume 0.15 at track level. Fade in 0.5s, fade out 1.0s driven by the composition timeline (GSAP tween on `<audio>` `volume`).

BGM lives in the composition (see §6.1 template), NOT in the hyperframes-media audio request — that is why §4.3 sets `bgm.mode: "none"` in the audio_request. We keep BGM ownership local to avoid depending on HeyGen retrieval (needs credential) or MusicGen (heavy local dep).

**Plan-phase verification:** confirm the correct HyperFrames attribute name for per-track volume on `<audio>` (used as `data-volume="0.15"` in §6.1). If the attribute differs (e.g. `data-vol`, `data-mix-volume`), update the template; if there is none, use a GSAP `set` at t=0 to establish base volume before the fade tween.

**Optional post-render enhancement** (kept out of MVP): after hyperframes renders `<id>.mp4`, run one ffmpeg pass with `sidechaincompress` to duck BGM under voice. This is a nice-to-have; the composition-time BGM volume of 0.15 already reads as clean under narration. Documented for post-MVP.

## 5. Strict Gemini theme picker

Non-negotiable requirement: theme selection must be accurate and never crash the pipeline.

### 5.1 Closed set (7 themes)

Fixed enum. Each theme maps 1:1 to a `scripts/themes/<theme>.html` template.

| Theme id | Palette | Motion primitive | Fits |
|---|---|---|---|
| `neural-grid` | deep blue / cyan | pulsing node network | AI, ML, neural nets, robots, general intelligence |
| `data-stream` | green / black | matrix rain, scrolling glyphs | data, privacy, hacking, security, cryptography |
| `circuit-flow` | teal / amber | animated PCB traces, chip glow | hardware, chips, IoT, devices, mobile, gadgets |
| `cosmic-ai` | purple / magenta | particle nebula, orbital rings | future tech, AGI, big-picture, space, "amazing" tone |
| `code-editor` | slate / mono | scrolling syntax-highlighted code | programming, apps, dev, software, frameworks |
| `minimal-mono` | warm grey | soft gradient drift, subtle shapes | general tech, productivity, tips, tutorials (default) |
| `city-pulse` | night blue / neon | bokeh light streaks, city glow | smart city, 5G, connectivity, transport, urban tech |

### 5.2 Prompt (verbatim)

```
You are a classifier. Read the Telugu tech script below.

Return EXACTLY ONE theme id from this list. Return only the id — no punctuation, no markdown, no explanation, no quotes.

neural-grid | data-stream | circuit-flow | cosmic-ai | code-editor | minimal-mono | city-pulse

Rules:
- AI / machine learning / robots / intelligence   → neural-grid
- data / privacy / hacking / security / crypto    → data-stream
- hardware / chips / IoT / devices / mobile       → circuit-flow
- future / AGI / space / "amazing tech" tone      → cosmic-ai
- programming / apps / software / dev / code      → code-editor
- general tech / productivity / tips / tutorial   → minimal-mono
- smart city / 5G / connectivity / transport      → city-pulse

Return only the id.

Script:
"""
{{SCRIPT}}
"""
```

Model: `gemini-2.5-flash` (fast + cheap; classification does not need pro). `generationConfig.temperature: 0` for determinism. `generationConfig.maxOutputTokens: 10` (theme ids are ≤ 12 chars — bounds runaway output).

### 5.3 Validation + retry

1. Trim response, lowercase, strip surrounding quotes / backticks / whitespace.
2. Test against the 7-item enum.
3. On mismatch: retry once with a stricter reminder appended: `Your last answer "<value>" was invalid. Return exactly one id from the list, no other characters.`
4. On second mismatch: **fallback** (see 5.4). Never throw.

### 5.4 Deterministic keyword fallback

Local dictionary `scripts/lib/theme-keywords.json`. Keyword → theme mapping. Match script + caption text against keyword sets, pick the theme with the highest count. On tie or zero matches: `minimal-mono` (safe default). Log fallback usage in the run log so we can monitor Gemini reliability over time.

### 5.5 Output

Writes `pipeline-work/<date>/<id>/theme.json`:
```json
{
  "theme": "neural-grid",
  "palette": {"bg": "#0a1428", "accent": "#4ac6ff", "text": "#e8f4ff"},
  "hashtags": ["#AI", "#TechTelugu", "#MachineLearning", ...],
  "pickedBy": "gemini" | "fallback",
  "attempts": 1
}
```

Palette + hashtags live in `scripts/lib/themes.json` (single source of truth for both the picker and composition builder).

## 6. HyperFrames composition rules (encoded in every template)

From `hyperframes-core/SKILL.md` — every template MUST comply. Enforced by the composition builder and pre-render `npx hyperframes lint`.

- **Standalone form:** root `<div data-composition-id="reel" data-width="1080" data-height="1920" data-start="0" data-duration="{{SECONDS}}">` directly in `<body>`. Never wrapped in `<template>`.
- **Root explicitly sized in px** (silent layout bug otherwise). Every ancestor down to any `height:100%` element has resolved height.
- **Full-bleed background on an absolute child**, never on the root itself (root `background` renders black in the compositor). Pattern:
  ```html
  <div id="reel-bg" class="clip" data-start="0" data-duration="{{SECONDS}}" data-track-index="0"
       style="position:absolute;inset:0;background:{{BG_COLOR}}"></div>
  ```
- **One paused timeline** per composition:
  ```js
  const tl = gsap.timeline({paused: true});
  // ...all tweens here, all offsets in seconds...
  window.__timelines["reel"] = tl;
  ```
  Built synchronously at page load. Timeline key equals the root `data-composition-id`. Render duration is driven by root `data-duration`, not timeline length.
- **`<video>` and `<audio>` are direct children of the root**, never inside a sub-composition wrapper. Framework owns playback.
- **Determinism bans**: no `Date.now()`, no unseeded `Math.random()`, no network, no input-state, no `repeat: -1`. Any randomness (particle positions, node placements) uses a seeded PRNG with seed derived from `id` — deterministic per queue item.
- **Animatable properties only** (opacity, transform, colour). Never `display` / `visibility`. No `gsap.set` on later-scene clips.
- **No `<br>` in body text.** Line breaks via CSS `white-space` or natural wrap.
- **Every `id` unique** across the assembled page.

Every template file passes `npx hyperframes lint && npx hyperframes validate` before it can be committed.

### 6.1 Template skeleton (all 7 share this)

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js"></script>
  <style>
    html, body { margin:0; padding:0; width:1080px; height:1920px; background:#000; }
    #reel { position:relative; width:1080px; height:1920px; overflow:hidden;
            font-family: 'Inter', system-ui, sans-serif; }
    /* per-theme styles */
  </style>
</head>
<body>
<div id="reel" data-composition-id="reel" data-width="1080" data-height="1920"
     data-start="0" data-duration="{{DURATION_SEC}}">

  <!-- absolute-child bg (theme-specific SVG/canvas motion) -->
  <div id="reel-bg" class="clip" data-start="0" data-duration="{{DURATION_SEC}}"
       data-track-index="0"
       style="position:absolute;inset:0;background:{{BG_COLOR}}">
    {{THEME_BG_MARKUP}}
  </div>

  <!-- caption rail -->
  <div id="reel-captions" class="clip" data-start="0" data-duration="{{DURATION_SEC}}"
       data-track-index="10"
       style="position:absolute;left:7.5%;right:7.5%;bottom:14%;text-align:center;">
    {{CAPTION_SPANS}}  <!-- one <span> per word, id-tagged for GSAP -->
  </div>

  <!-- voiceover + bgm (direct children of root, framework owns playback) -->
  <audio src="{{VOICE_PATH}}"  data-start="0" data-track-index="20"></audio>
  <audio src="{{BGM_PATH}}"    data-start="0" data-track-index="21" data-volume="0.15"></audio>
</div>

<script>
(function(){
  const tl = gsap.timeline({paused: true});
  const seed = {{SEED}};

  // theme-specific background motion (deterministic, uses seed)
  {{THEME_TIMELINE_JS}}

  // caption highlight — data baked in at build time
  const words = {{WORDS_JSON}};  // [{id, startSec, endSec}, ...]
  words.forEach(w => {
    tl.to(`#${w.id}`, {color: "{{ACCENT}}", scale: 1.05, duration: 0.05}, w.startSec)
      .to(`#${w.id}`, {color: "{{TEXT}}",   scale: 1.00, duration: 0.05}, w.endSec);
  });

  // whole-video fade
  tl.fromTo("#reel", {opacity: 0}, {opacity: 1, duration: 0.5}, 0);
  tl.to("#reel", {opacity: 0, duration: 0.7}, "{{DURATION_SEC}} - 0.7");

  // bgm fade in / out
  tl.fromTo("audio[data-track-index='21']", {volume: 0}, {volume: 0.15, duration: 0.5}, 0);
  tl.to  ("audio[data-track-index='21']", {volume: 0, duration: 1.0}, "{{DURATION_SEC}} - 1.0");

  window.__timelines["reel"] = tl;
})();
</script>
</body>
</html>
```

The 7 theme files differ only in `{{THEME_BG_MARKUP}}` (SVG/canvas nodes) and `{{THEME_TIMELINE_JS}}` (GSAP background motion), plus palette. Structure, caption rail, audio, and fade logic are shared.

## 7. Package.json changes

Scripts:
- `render` — unchanged name, new orchestrator (`node scripts/render.mjs`).
- `dashboard` — **NEW**, `node scripts/server.mjs` then open `http://127.0.0.1:5178`.
- `render:one` — **NEW**, alias for `node scripts/render.mjs --only`.

Dependencies: `hyperframes` already added. **No other new runtime dependencies** (server + orchestrator use Node built-ins only). Dev-only: none new.

Remove: `remotion`, `@remotion/*`, `react`, `react-dom`, `@types/react`. These leave with the `src/*.tsx` deletion.

## 8. Idempotency, failure, and observability

- **Idempotency:** `log.jsonl` is the source of truth. A queue item with a completed row for today's date is skipped unless `--force`.
- **Partial failure:** each stage catches, logs, and moves on. `pipeline-work/<date>/<id>/` preserved on failure for debugging. Success wipes work dir at end of run to save disk (configurable via `KEEP_WORK=1`).
- **Observability:** every run writes to `log.jsonl` + SSE stream. Dashboard's Automations page is the operational console.
- **Determinism:** same script + same theme + same BGM track + same voice = same MP4. Seed derived from `id`.

## 9. Security / posture

- Local single-user; server binds `127.0.0.1` only.
- No auth, no CSRF — tolerable because localhost-bound.
- `.env` never served, never logged. Sidecar txt files never contain secrets.
- Dashboard fetches only through `/api/*` — no CORS enabled, no external write endpoints.

## 10. Testing

- **Unit:** `caption-timing.mjs`, `gemini-theme.mjs` (mock fetch), `sidecar.mjs`, `log.mjs`.
- **Integration:** one end-to-end run with a small script (~15 s output) and stub voice to keep API cost low.
- **Composition validation:** every template runs `npx hyperframes lint && validate && inspect` in CI-lite (a `npm run themes:check` script).

## 11. Out of scope for this spec

Explicitly deferred (each its own future cycle):

- Auto-posting to IG/YT APIs.
- Kokoro migration (already trivially enabled by removing `ELEVENLABS_API_KEY`).
- ffmpeg sidechain-duck BGM enhancement.
- LLM-authored scripts (user writes them).
- Multi-language support (Telugu-only).
- Cloud rendering / remote workers.

## 12. Open decisions

None. All forks were settled in brainstorming:

- Approach: A (thin swap).
- Framework: HyperFrames.
- Runtime: headless templated batch.
- Backgrounds: GSAP motion graphics (no Pexels).
- Script source: user-written batch queue.
- Voice: stays ElevenLabs; toggle later via `.env`.
- Posting: manual (auto-generate + drop sidecars).
- Frontend: full control panel (queue + trigger + monitor + play).
- Backend: Node built-in `http`, zero new deps.
- Gemini: 7-theme closed enum, temp 0, retry + keyword fallback.
