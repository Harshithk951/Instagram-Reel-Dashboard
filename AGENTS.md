# Reel Pipeline — Agent Reference

## Entry points

| Intent | Command |
|--------|---------|
| Open dashboard | `npm run dashboard` |
| Render a batch | `node scripts/render.mjs` |
| Render single item | `node scripts/render.mjs --only <id>` |
| Run tests | `npm test` |
| Check themes | `node scripts/check-themes.mjs` |

## Project structure

```
scripts/
├── server.mjs              # Dashboard HTTP server + SSE
├── render.mjs              # Batch render pipeline
├── check-themes.mjs        # Theme validation script
├── lib/
│   ├── tts-engine.mjs      # Multi-provider TTS
│   ├── gemini-theme.mjs    # Gemini theme classification
│   ├── caption-timing.mjs  # Whisper timing → caption chunks
│   ├── build-composition.mjs  # HyperFrames HTML builder
│   ├── sidecar.mjs         # Sidecar .txt writer
│   ├── log.mjs             # JSONL append-only log
│   └── prng.mjs            # Deterministic seeded PRNG
tests/
├── smoke.test.mjs
├── prng.test.mjs
├── caption-timing.test.mjs
├── gemini-theme.test.mjs
├── tts-engine.test.mjs
├── build-composition.test.mjs
├── sidecar.test.mjs
├── server.test.mjs
├── themes.test.mjs
└── log.test.mjs
index.html                 # Dashboard UI (project root)
style.css                  # Dashboard styles
app.js                     # Dashboard logic
pipeline-input/
├── queue/<id>/             # Queue items
│   ├── script.txt
│   └── caption.txt
├── bgm/<theme>/            # BGM tracks per theme
└── themes.json             # Theme definitions
pipeline-output/<date>/     # Rendered MP4 + sidecars
pipeline-work/<date>/       # Temp work dirs (auto-cleaned)
```

## Pipeline flow

1. **TTS** → generate voiceover audio from `script.txt`
2. **Theme** → Gemini classifies topic, picks from 7 themes
3. **Caption timing** → align whisper words with `caption.txt`, chunk
4. **Composition** → build HyperFrames HTML with GSAP animations
5. **Render** → `hyperframes render` headless Chrome → MP4
6. **Sidecar** → write title/caption/hashtags `.txt`
7. **Cleanup** → remove work dir (unless `KEEP_WORK=1`)

## Determinism

Render is fully deterministic — same queue items always produce identical MP4s (same BGM track, same PRNG seed per id).

## Routes (dashboard API)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/queue` | List queue items |
| POST | `/api/queue` | Create queue item |
| DELETE | `/api/queue/:id` | Delete item |
| GET | `/api/stats` | Stats from log |
| GET | `/api/log` | Full render log |
| GET | `/api/research` | List pending research findings + lastRun |
| POST | `/api/research/:date/approve` | Approve finding → queue item with meta.json |
| POST | `/api/research/:date/reject` | Mark finding rejected |
| GET | `/api/runs/:runId/events` | SSE progress stream |
| POST | `/api/render` | Start a render run |
| GET | `/` | Dashboard HTML |

## Key config

- `PIPELINE_OUTPUT_DIR` env — override output directory
- `KEEP_WORK=1` — preserve work dirs after render
- `.env` — API keys for Gemini + TTS providers
