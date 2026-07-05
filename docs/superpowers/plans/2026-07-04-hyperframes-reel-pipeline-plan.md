# HyperFrames Reel Pipeline — Implementation Plan

**Date:** 2026-07-04
**Spec:** `docs/superpowers/specs/2026-07-04-hyperframes-reel-pipeline-design.md` (approved)
**Status:** Draft — awaiting approval

Execution rules: tasks run in order within a phase; phases run in order. Every task ends with a verification step that must pass before the next task starts. Failures within a task are fixed in place, not deferred. No task is "done" with a TODO left in code.

---

## Plan-phase verifications (resolved)

1. **`data-volume` attribute (spec §4.7 flag).** Confirmed real. `hyperframes-core/references/variables-and-media.md`: `data-volume` is the static baseline volume for `<audio>`; fades/ducking must animate `volume` on the GSAP timeline, not swap `data-volume`. The spec's §6.1 template already does exactly this (baseline `data-volume="0.15"` + `fromTo`/`to` volume tweens). **No template change needed.**
2. **Audio engine contract.** `hyperframes-media/SKILL.md` confirms: request `{provider?, lang?, speed?, lines:[{id,text}], bgm:{mode}}`, output `audio_meta.json` with `voices:[{id, path, duration_s, words}]` and `total_duration_s`. `bgm.mode:"none"` is a documented mode. Spec §4.3 `audio.mjs` return shape maps directly: `voicePath ← voices[0].path`, `words ← voices[0].words`, `durationSec ← voices[0].duration_s`.
3. **NEW ISSUE — `npx hyperframes` fails in the sandbox VM.** `sharp` was installed with darwin binaries; the linux VM can't load it. Fix in Task 0.1 before anything else, or all lint/validate/render verification is blocked.
4. **NEW ISSUE — `fitText.ts` depends on `@remotion/layout-utils` `measureText`** (DOM-based), which leaves with Remotion. The zero-dep port (Task 1.3) replaces it with a baked character-advance-width metrics table for the caption font stack, generated once (Task 1.2) and checked visually (Task 2.5).

## Spec clarification (pinned here, not a spec change)

Spec §4.4 says skip items whose log row has `status: "posted"` or `"posted-manual"`, but §4.2/§8 describe the pipeline writing success/failure rows. Pinned status enum for `log.jsonl`:

- `rendered` — pipeline completed the item (mp4 + sidecar exist).
- `failed` — any stage errored; row carries `error` text.
- `posted-manual` — set only by the user from the dashboard's Content Library ("Mark posted" action, added to Task 4.4) after they upload manually. Never set by the pipeline.

Idempotent skip triggers on `rendered` **or** `posted-manual` for the run's output-date folder. `--force` overrides both.

**Idempotency-key wording (pinned):** the `(date, id)` pair is the skip key, where `date` is the **output-folder date** (`pipeline-output/<date>/log.jsonl`), NOT wall-clock "today". A render started at 23:59 and finished at 00:01 lands in a single (run-assigned) output folder; the skip check reads that same folder's `log.jsonl`, never re-derives `date` from `new Date()` at read time. `findRow(date, id)` thus matches on the literal `date` string field stored in each row, which always equals the output-folder name. This keeps a late-finishing batch from splitting across two folders and keeps idempotency well-defined.

---

## Pinned deviations from spec (documentation-only; spec text retained verbatim for traceability)

| # | Spec reference | Plan adopts | Reason |
|---|---|---|---|
| D1 | §4.3 (`audio.mjs` module name) | `scripts/lib/tts-engine.mjs` | Avoids filename collision with the upstream `.agents/skills/hyperframes-media/scripts/audio.mjs` it spawns (Task 1.7). |
| D2 | §4.1 (`voiceover.words.json`) | Wrapper writes back `voices[0].words` as `voiceover.words.json` alongside `audio_meta.json` | Engine emits one consolidated `audio_meta.json`; spec lists a separate `words.json` file. Both files present — runtime reads from the in-memory tuple, the on-disk `words.json` exists purely for spec conformance + offline debugging (Task 1.7). |
| D3 | §4.4 (skip on `posted`\|`posted-manual`) | Skip on `rendered`\|`posted-manual` | A `failed` row must not block re-render without `--force`; first `failed` then re-run should re-attempt automatically (Task 3.1). |

---

## Phase 0 — Environment and scaffolding

### Task 0.1 — Make the HyperFrames CLI runnable in the working environment

**Problem:** `npx hyperframes --help` currently throws (`sharp` darwin-only binaries in `node_modules`).

**Steps:**
1. `npm install --include=optional --os=linux --cpu=x64 sharp` (adds linux binaries alongside darwin — does not break the host Mac install).
2. If hyperframes needs its own browser/ffmpeg probes, run `npx hyperframes doctor` (or equivalent self-check from `hyperframes-cli` skill docs) and resolve.

**Verify:** `npx hyperframes --version` prints 0.7.31; `npx hyperframes lint --help` exits 0.

### Task 0.2 — Directory scaffolding + gitignore + sample fixtures

**Steps:**
1. Create `pipeline-input/queue/`, `pipeline-input/bgm/`, `pipeline-work/`, `scripts/lib/`, `scripts/themes/_shared/`, `tests/`.
2. Add `.gitignore` entries: `pipeline-work/`, `node_modules/`, `.env`.
3. **Clear legacy single-input debris from old Remotion pipeline.** Before seeding the new queue structure, move all loose files currently in `pipeline-input/` (root-level: `background.png`, `background_*.mp4`, `bgm.mp3`, `caption.txt`, `clean-word-timestamps.json`, `num-clips.txt`, `ref_audio.wav`, `script.txt`, `voiceover.mp3`, `word-timestamps.json`) into a sibling `pipeline-input/legacy/` directory. Do NOT delete them yet — they may be debugging references. The plan's Phase 5.1 will delete `src/` and `remotion.config.ts`; at that point `legacy/` can be removed too (add a cleanup note to Task 5.1). This step ensures the queue walker (Task 3.1, which globs `pipeline-input/queue/*`) does not confuse root-level debris with queue items, and that the spec's §4.1 directory layout is strict. Also move `pipeline-output/2026-07-03.mp4` to `pipeline-output/legacy/`.
4. Seed fixture queue item `pipeline-input/queue/000-fixture/` with a short (~15 s spoken) Telugu `script.txt` + transliterated `caption.txt` — this is the standing test article for every later task.
5. Drop at least one royalty-free track into `pipeline-input/bgm/` (user supplies; if none available yet, generate a 60 s silent-ish ambient wav with ffmpeg as a stand-in and mark it `STANDIN-` prefixed).

**Verify:** `ls pipeline-input/` shows only `queue/`, `bgm/`, `legacy/`, and `.DS_Store`; `ls pipeline-output/` shows only `legacy/`; `git status` does not list `pipeline-work/`.

### Task 0.3 — Test harness

**Steps:** wire `node:test` (built-in, zero deps). `npm test` → `node --test tests/`. Empty smoke test passes.

**Verify:** `npm test` exits 0.

---

## Phase 1 — Library modules (`scripts/lib/`) — pure logic, no rendering

Order chosen so each module's consumer lands after it. Every task: write unit test first, then implement, then `npm test`.

### Task 1.1 — `log.mjs`

Append-only JSONL writer + reader. API: `appendRow(dateDir, row)`, `readAllRows()` (walks `pipeline-output/**/log.jsonl`), `findRow(date, id)`. Row fields per spec §4.3: `{date, id, topic, caption, theme, status, durationSec, error?, mp4Path, sidecarPath}` with `status` from the pinned enum.

**Verify:** unit tests — append creates file + parent dirs, rows round-trip, malformed lines are skipped with a warning not a crash (dashboard must never 500 on a truncated line).

### Task 1.2 — Font metrics table (`scripts/lib/font-metrics.json` + generator)

One-off generator `scripts/lib/gen-font-metrics.mjs`: renders the caption font stack (Inter 700 fallback chain from spec §6.1) in a headless page via the hyperframes toolchain (or a tiny puppeteer-free trick: `npx hyperframes inspect` on a probe composition that prints `canvas.measureText` widths for the printable ASCII range + Latin-Telugu transliteration characters actually used in captions). Output: `{fontFamily, weight, unitsPerEm-normalized advance width per codepoint, defaultWidth}`.

**Rationale:** replaces `@remotion/layout-utils.measureText` with zero runtime deps and keeps font-size decisions at build time (deterministic — spec §6 bans runtime measurement affecting layout).

**Feasibility probe (do this FIRST, time-boxed 30 min):** before implementing the generator, confirm that `npx hyperframes inspect` (or any documented hyperframes CLI subcommand) can execute arbitrary JS in the loaded composition and surface `console.log` / `canvas.measureText` output to stdout. Check `hyperframes-cli/SKILL.md` for the exact subcommand that returns evaluated JS results (`inspect`, `snapshot`, or a `--eval` flag if present). If yes → implement the generator the primary way.

**Fallback if the probe fails (automatic, no planning re-entry):** commit a pre-baked `font-metrics.json` produced by one offline `measureText` run against a real headless Chrome (using `npx puppeteer` installed as a *dev-only, one-shot* dependency just for this generator run — generator self-deletes puppeteer from `package.json` after producing the table, or runs in a sibling scratch dir that never touches the project's `package.json`). Document in the generator header how the table was produced and the date / Chromium version, so a future maintainer can regenerate. The plan accepts the pre-baked table as the deterministic baseline; `caption-timing.mjs` (Task 1.3) consumes it identically either way.

**Verify:** generator writes the table (or fallback pre-baked table is committed with provenance header); spot-check 5 characters against a browser `measureText` within 2%. If the probe succeeded, generator is re-runnable; if it fell back, generator documents the regeneration procedure.

### Task 1.3 — `caption-timing.mjs` (port of `wordTiming.ts` + `fitText.ts`)

Port, preserving behaviors:
- **Positional alignment** of caption words to spoken-word timings, with the existing `ALIGNMENT_MISMATCH_TOLERANCE` guard → proportional character-weight fallback when word counts drift (logic from `src/utils/wordTiming.ts`).
- **Punctuation pause weights** (convert the frame table to seconds; old pipeline was 30 fps → `.`=0.2 s, `;`/`:`≈0.133 s, `,`/`—`=0.1 s).
- **Chunking**: 4 words per chunk, bottom-third style, font size stepped down from 72 to min 32 in steps of 4 until chunk fits 85% of 1080 px — width now computed from Task 1.2 metrics.
- **Units change:** seconds everywhere, no frames (HyperFrames offsets are seconds).
- Input: `caption.txt` text + `words` array (`[{word, start, end}]` seconds) from `audio_meta.json`. Output: chunks `[{text, words:[{text, id, startSec, endSec}], fontSize, startSec, endSec}]` with generated unique span ids (`w-<idx>`).

**Verify:** unit tests — aligned path, mismatch-fallback path, punctuation pauses, font-size step-down on a deliberately long chunk, id uniqueness.

### Task 1.4 — `themes.json` + `theme-keywords.json` (data)

`scripts/lib/themes.json`: the 7 themes from spec §5.1, each `{id, palette:{bg, accent, text}, hashtags:[...]}` — single source of truth for picker + composition builder + sidecar. `scripts/lib/theme-keywords.json`: keyword → theme sets covering the §5.2 rule table (include Telugu keywords for common tech terms, since scripts are Telugu — transliterate the obvious ones).

**Verify:** JSON parses; a schema-check unit test asserts all 7 ids present, palettes are valid hex, every keyword maps to a valid theme id.

### Task 1.5 — `gemini-theme.mjs`

Per spec §5: verbatim prompt, `gemini-2.5-flash`, `temperature: 0`, `maxOutputTokens: 10`; normalize (trim/lowercase/strip quotes+backticks); enum check; one retry with the stricter reminder; then keyword fallback (`theme-keywords.json`, highest count over script+caption, ties/zero → `minimal-mono`). Writes `theme.json` with `{theme, palette, hashtags, pickedBy, attempts}`. **Never throws** — network errors also route to fallback with `pickedBy: "fallback"`.

**Verify:** unit tests with mocked `fetch` — clean pick (attempts:1), garbage→retry→clean (attempts:2), garbage×2→fallback, fetch throws→fallback, tie→minimal-mono. Plus one live smoke test against the real API with the fixture script (skipped when `GEMINI_API_KEY` unset).

### Task 1.6 — `sidecar.mjs`

Title from script first line (trimmed, ≤100 chars), caption body, hashtags = theme's curated list + generic reel/short tags. Writes `<id>.txt`.

**Verify:** unit test — output contains title/caption/hashtag sections, no secrets, handles empty caption gracefully.

### Task 1.7 — `tts-engine.mjs` (engine wrapper)

> **Filename deviation from spec §4.3 (pinned):** spec calls this module `audio.mjs`, but `.agents/skills/hyperframes-media/scripts/audio.mjs` is the upstream engine it spawns. Two files named `audio.mjs` in the same project (one in `scripts/lib/`, one in `.agents/skills/.../scripts/`) is an IDE-jump bug surface and a maintenance smell. **The wrapper is renamed `scripts/lib/tts-engine.mjs`.** Spec text is not load-bearing on the filename — only on the contract `{voicePath, words, durationSec}` — so this is a documentation-only deviation, flagged here. Spec §4.3 entry `audio.mjs` is interpretively `tts-engine.mjs` from this plan forward; no spec rewrite required.

Thin wrapper per spec §4.3: build `audio_request.json` `{provider: "auto", lang: "te", lines:[{id:"voice", text:<script>}], bgm:{mode:"none"}}`, spawn `node .agents/skills/hyperframes-media/scripts/audio.mjs --request ... --hyperframes <workdir> --out audio_meta.json`, await exit, parse output, return `{voicePath, words, durationSec}`. Non-zero exit or missing `voices[0]` → typed error (caught by orchestrator, item marked `failed`).

Also here: **BGM picker** — `pickBgm(theme, id)`: stable hash of `(theme + id)` mod track count over sorted `pipeline-input/bgm/*` listing. Deterministic per item (spec §4.7).

**TTS cache:** before spawning the engine, if the work dir already holds `audio_meta.json` + voice file and a stored hash of `script.txt` matches, reuse them and skip the engine call. Costs one hash file; saves ElevenLabs credits on every re-run during development (pair with `KEEP_WORK=1`). Cache is per work dir, so normal cleaned runs are unaffected.

**Spec §4.1 reconciliation (pinned):** spec lists `voiceover.words.json` as a distinct work-dir entry ("word-level timings from HeyGen native OR chained whisper"). The upstream engine writes one consolidated `audio_meta.json` that contains the same `words` array. Rather than carry a redundant second file, this wrapper writes the `voices[0].words` field back out (verbatim copy, not a re-derivation) as `voiceover.words.json` next to the voiceover, so any tooling that reads the spec-named file works unchanged. `audio_meta.json` is the engine-native artefact and is kept too; `voiceover.words.json` is a one-line write of its `words` subset. The runtime contract inside this project always reads from the return tuple `{voicePath, words, durationSec}` — neither file is parsed twice — so the duplicated file is purely a spec-conformance / debuggability affordance.

**Verify:** unit test with a stub engine script (writes canned `audio_meta.json`); BGM picker determinism test (same input → same track, distribution over ≥2 tracks). Then one **live** run against the real engine with the fixture script (uses whichever TTS provider `.env` enables) — confirm `voiceover` file + non-empty `words` + `voiceover.words.json` present.

---

## Phase 2 — Theme templates + composition builder

### Task 2.1 — Shared partials (`scripts/themes/_shared/`)

Extract from spec §6.1 skeleton: `base.css` (reset, root sizing, caption-rail styles), `caption-rail.js` fragment (word-highlight tween loop), `fades.js` fragment (whole-video + BGM fades), `seeded-prng.js` (mulberry32 or similar, seed from item id). These are build-time includes concatenated by the composition builder — not runtime imports.

**Verify:** files exist; PRNG unit test — same seed → same sequence.

### Task 2.2 — Reference template: `minimal-mono.html`

Full skeleton per spec §6.1 with `{{PLACEHOLDER}}` markers, plus this theme's `{{THEME_BG_MARKUP}}` (soft gradient drift, subtle shapes) and `{{THEME_TIMELINE_JS}}`. Must satisfy every §6 rule (standalone root, px-sized, bg on absolute child, one paused timeline keyed `reel`, audio as direct root children, determinism, animatable-props only, no `<br>`, unique ids).

**Verify:** hand-fill placeholders with fixture values into a scratch copy → `npx hyperframes lint && npx hyperframes validate` pass → `npx hyperframes inspect` (or a 2 s render) shows background + captions visually sane.

### Task 2.3 — `build-composition.mjs`

Codegen: read `scripts/themes/<theme>.html`, splice `_shared` fragments, replace all placeholders (`DURATION_SEC`, `BG_COLOR`, `ACCENT`, `TEXT`, `SEED`, `VOICE_PATH`, `BGM_PATH`, `CAPTION_SPANS`, `WORDS_JSON`, `THEME_*` already in file). Copy voice + picked BGM into `pipeline-work/<date>/<id>/assets/` and reference relatively. Emit `index.html`. Fails loudly if any `{{...}}` marker survives substitution (regex sweep post-build — catches template drift).

**Verify:** unit test with fixture chunks — output contains zero `{{` occurrences, spans match chunk word count, ids unique; `npx hyperframes lint` on the emitted file passes.

### Task 2.4 — Remaining 6 templates

`neural-grid`, `data-stream`, `circuit-flow`, `cosmic-ai`, `code-editor`, `city-pulse` — each differs only in bg markup + bg timeline JS + palette hook (spec §6.1). All background motion seeded via `seeded-prng.js`; no `repeat: -1` (compute repeats from `{{DURATION_SEC}}` at build time).

**Verify:** `npm run themes:check` (new script: builds each template with fixture data → lint + validate all 7) passes. This is a **manual pre-merge gate**, not continuous integration: this project has no CI runner (`Is directory a git repo: no`); the human executor runs `npm run themes:check` before declaring each phase / template done. The script name `themes:check` is retained for future CI hookup, but the plan calls it what it is — a manual checklist step.

### Task 2.5 — Visual QA pass

Render 3–4 s of each theme with the fixture item (`--dry-run` off, short duration override). Check: caption legibility on every palette, no overflow on the longest fixture chunk (validates Task 1.2 metrics), safe-zone (captions at bottom 14%, inside 7.5% side margins), background motion reads well at 1080×1920.

**Verify:** 7 short MP4s reviewed; defects fixed in the offending template before phase close.

---

## Phase 3 — Batch orchestrator (`scripts/render.mjs` rewrite)

### Task 3.1 — Orchestrator core

Rewrite per spec §4.2/§4.4: walk `pipeline-input/queue/` sorted by name; per item run stages A–G via the Phase 1/2 modules; sequential execution; per-item try/catch → `failed` row + continue; idempotent skip per the pinned status rule; work-dir cleanup on success unless `KEEP_WORK=1`; preserve work dir on failure.

**Output-date assignment (pinned per the spec-clarification block):** `date` is assigned **once at run start** (run-assigned folder name, `YYYY-MM-DD`). All items in a single `render.mjs` invocation write into `pipeline-output/<run-date>/` and into that folder's `log.jsonl`. The skip check reads the same folder, never re-derives `date` at read time. `findRow(runDate, id)` matches on the literal `date` string field stored in each row.

**Stage events:** emit `{ts, id, stage, status, detail?}` for `queued | audio-start | audio-done | theme-picked | composing | rendering | done | failed`. Transport: when env `RENDER_EVENTS=jsonl`, print one JSON line per event to stdout (machine channel for server.mjs); otherwise pretty-print human logs. CLI flags: `--only <id>`, `--dry-run` (skip stage E render call only), `--force`.

**Partial-failure cleanup policy (pinned):** before stage E (render), if `pipeline-output/<run-date>/<id>.mp4` or `<id>.txt` already exists from a prior partial run, **move them to `<id>.mp4.partial-prev` / `<id>.txt.partial-prev`** (timestamp-suffixed if the previous-partial also exists) rather than overwrite. This keeps the determinism spot-check and the log honest: a fresh render always produces fresh artifacts, and a forensic trail of the partial is one rename away. On successful completion of stage F + G, the `.partial-prev` siblings are deleted (the new render is canonical). On a second failure, the newest `.partial-prev` is the one kept.

Keep the existing `loadEnv()` from the current `render.mjs` (only surviving code).

**Verify:** `node scripts/render.mjs --only 000-fixture --dry-run` — all stages except render fire, work dir contains `voiceover`, `theme.json`, `index.html`, log row written with the dry-run marker; second run without `--force` skips; `--force` re-runs.

### Task 3.2 — End-to-end single render

`node scripts/render.mjs --only 000-fixture` for real. Confirm `pipeline-output/<date>/000-fixture.mp4` plays: voiceover audible, BGM at 0.15 under it with fade in/out, captions highlight in sync (spot-check 3 words against timings), whole-video fade, sidecar txt present, log row `rendered`.

**Verify:** manual playback review + `ffprobe` duration matches `durationSec` ±0.5 s.

### Task 3.3 — Batch behavior + failure containment

Add a second queue item with a deliberately broken script (empty file) → run full batch. Broken item logs `failed` with error text; good item still renders; exit code reflects partial failure (non-zero but batch completed).

**Verify:** log.jsonl shows one `failed` + one `rendered`/skip; broken item's work dir preserved.

---

## Phase 4 — Dashboard

### Task 4.1 — `server.mjs` backend

Node built-in `http`, bind `127.0.0.1:5178`, zero deps. Endpoints per spec §4.5 table. Implementation notes:
- `POST /api/render` spawns `render.mjs` with `RENDER_EVENTS=jsonl`, parses stdout lines, buffers per `runId`, fans out to SSE subscribers on `/api/runs/:runId/events` (replay buffered events on connect, then live).
- `GET /api/reels/:date/:id.mp4` — parse `Range`, respond 206 with correct `Content-Range` (required for `<video>` scrubbing).
- Path traversal guard on every param (`id`, `date` validated against `^[\w-]+$`).
- `DELETE /api/queue/:id` refuses (409) if a log row exists for the id.
- `.env` never read by any endpoint except key-presence booleans for Settings (`{elevenlabs: true, heygen: false, gemini: true}` — names only, never values).

**SSE buffer lifecycle (pinned):**
- Per `runId`, events are buffered in an in-memory array on the server.
- On subscriber connect, replay all buffered events for that `runId`, then switch to live.
- **Buffer retention:** buffer persists for **5 minutes after the run's terminal event** (`done` or `failed`). After that, the buffer is dropped and the `runId` is forgotten. A subscriber connecting after expiry receives a single sentinel event `{ts, id?, stage:"expired", status:"error", detail:"run buffer expired"}` then closes the stream. (For a localhost single-user tool, 5 min is plenty for a dashboard tab left idle.)
- **Unknown `runId`** (subscriber asks for a runId that was never spawned): respond with HTTP 200 + `Content-Type: text/event-stream` and immediately emit the same `expired` sentinel. Rationale: choosing 404 would break `EventSource` re-connect semantics (it'd retry forever); a sentinel event is the conventional graceful close.
- **No upper bound on buffer size** is enforced — assumption: pipeline runs emit on the order of ~10 events per item × ~hundreds of items, well under a few MB. If a runaway render ever spams, the orchestrator's per-item try/catch already bounds stages per item; doc this as a future ratelimit if multi-hour batches become common.

**Verify:** curl-based integration script `tests/server.test.mjs` (spawns server on a random port): queue CRUD round-trip, render spawn returns runId, SSE stream delivers ≥1 stage event for a `--dry-run`, Range request returns 206 with correct byte window, traversal attempt (`id=../..`) returns 400, **unknown-runId subscriber receives the `expired` sentinel within 1 s and the stream closes**.

### Task 4.2 — Frontend rewire: Dashboard, Queue, Automations pages

Update `index.html` in place (keep ReelFlow design system: Cormorant Garamond + Inter, cream/orange, sidebar). Remove sheet.best code path entirely. Dashboard stats from `/api/log`; new Queue nav item with add-form + per-row `Render just this` / `Remove` + `Render all`; Automations shows live SSE stage feed + last N runs.

**Verify:** manual browser pass — add fixture item via form (files appear on disk), trigger dry-run from UI, watch stages stream live, stats update after completion.

### Task 4.3 — Frontend rewire: Content Library, Analytics, Settings

Library: log rows, status filter, theme-swatch thumbnail, Play modal (`<video>` from `/api/reels/...`), Copy caption. Analytics: Chart.js from `/api/log` — render volume over time, per-theme distribution, avg duration (no reach metrics). Settings: provider status booleans, BGM track listing, disk usage of work/output dirs, Clear-scratch button (`POST /api/scratch/clear` — added to server, deletes `pipeline-work/*` only).

**Verify:** manual pass — play the fixture reel in the modal with scrubbing (exercises Range), copy caption matches sidecar, charts render with real log data, clear-scratch empties `pipeline-work/` and nothing else.

### Task 4.4 — "Mark posted" action

Library row action → `POST /api/log/:date/:id/posted` appends a `posted-manual` row (log stays append-only; latest row per id wins when reading). Completes the pinned status lifecycle.

**Verify:** mark fixture posted → re-run batch without `--force` → item skipped; Library shows posted badge.

---

## Phase 5 — Excision, package hygiene, final gate

### Task 5.1 — Delete Remotion

Delete `src/` (port of `wordTiming.ts`/`fitText.ts` already landed in Task 1.3 — confirm before deleting), `remotion.config.ts`, `tsconfig.json`, `scripts/make-placeholders.mjs` (Pexels placeholder tooling — dead with stock footage gone). Remove from `package.json`: `remotion`, `@remotion/*`, `react`, `react-dom`, `@types/react`, `@types/node`, `typescript`, `ffmpeg-static` (system ffmpeg 8.1.2 is the spec'd binary). Scripts → `render`, `render:one`, `dashboard`, `themes:check`, `test`. Then `npm install` to prune, on both the VM (linux) and host (darwin) so `node_modules` stays dual-platform.

**Verify:** `npm test` green; `node scripts/render.mjs --only 000-fixture --dry-run` green; `grep -ri remotion scripts/ index.html package.json` → no hits; `npx hyperframes doctor` (or equivalent self-check) confirms ffmpeg path resolves after prune; **`pipeline-input/legacy/` and `pipeline-output/legacy/` are deleted** (their purpose — preserving old artifacts until Remotion was fully excised — is moot now).

### Task 5.2 — Full-batch final gate

Queue 3 real items across different topics (should exercise ≥2 different themes). Run `npm run dashboard`, trigger `Render all` from the UI, watch to completion.

**Verify (release checklist):**
- 3 MP4s + 3 sidecars in `pipeline-output/<date>/`; all play with synced captions, voice, faded BGM.
- Gemini picked themes with `pickedBy: "gemini"` (fallback count 0 — else investigate before shipping).
- `log.jsonl` complete; dashboard Library/Analytics reflect it.
- Re-trigger `Render all` → all 3 skip (idempotency).
- **Determinism check (strengthened):** `--force` re-render of one item → same duration (ffprobe ±0.05 s), same theme (log row `theme` field), same BGM track (log row `theme.json`/composition references). **Plus byte-equality:** `shasum -a 256` of the first MP4 and the `--force` re-render compare. If they differ, that's a real determinism bug (unseeded randomness, timestamp leakage, or non-deterministic encoder metadata) — investigate and fix before shipping. Hash inequality is NOT a pass. (Note: encoder metadata may carry a creation timestamp; if so, normalize with `ffmpeg -i in.mp4 -map 0 -c copy -map_metadata -1 out.mp4` before hashing, and document the normalization in the README so future re-checks are apples-to-apples.)
- `pipeline-work/` empty (success cleanup ran).
- **`npm run themes:check` green** (manual pre-merge gate per Task 2.4 — not auto-run by this task, but the executor must run and confirm it before declaring the phase done).

### Task 5.3 — Docs

Update/write `README.md`: queue-folder format, `.env` keys (incl. the ElevenLabs→Kokoro toggle = remove the key), dashboard usage, CLI flags, BGM folder expectations, troubleshooting (sharp dual-platform note from Task 0.1).

**Write `AGENTS.md`** (or update `CLAUDE.md` — this project has an empty `CLAUDE.md`): a one-paragraph summary that this project is a HyperFrames batch pipeline, not a Remotion project, and that `npm run dashboard` is the entry point. Include the queue-item format and a pointer to `README.md`. Future agents reading this file will know to use the HyperFrames workflows, not guess Remotion. (Per project convention: if `AGENTS.md` is preferred over `CLAUDE.md`, write that instead and delete the empty `CLAUDE.md`.)

**Verify:** a cold read of the README is sufficient to add a queue item and render it without reading source. An agent reading `AGENTS.md` (or `CLAUDE.md`) knows this is not a Remotion project.

---

## Risks

| Risk | Mitigation |
|---|---|
| Font metrics heuristic under-measures Telugu-transliteration glyph widths → caption overflow | Task 2.5 visual QA on longest chunk; conservative 85% width ratio already in port; step-down floor at 32 px |
| Word timings from provider (HeyGen native / chained whisper) differ in quality from old whisper.cpp path | `caption-timing.mjs` keeps the mismatch-tolerance fallback to proportional estimates (Task 1.3) |
| `sharp` dual-platform breakage recurs after `npm install` prune (Task 5.1) | re-run the Task 0.1 dual-platform install as part of 5.1; documented in README |
| SSE child-process stdout parsing breaks on interleaved non-JSON output | events only on `RENDER_EVENTS=jsonl`; parser skips non-JSON lines silently |
| ElevenLabs credit burn during testing | fixture is ~15 s; Phase 2/3 iterations reuse the cached `voiceover` + `words` from the first live run (audio stage is skipped when outputs exist in work dir and inputs unchanged — cheap hash check in `audio.mjs`) |

## Task dependency summary

Phase 0 → Phase 1 (1.1→1.7 mostly independent after 1.2→1.3) → Phase 2 (2.1→2.2→2.3→2.4→2.5) → Phase 3 (3.1→3.2→3.3) → Phase 4 (4.1→4.2/4.3→4.4) → Phase 5 (5.1→5.2→5.3).
