# Reel Pipeline — Instagram Reel / YouTube Short Batch Renderer

HyperFrames batch pipeline for Telugu-language Instagram Reels / YouTube Shorts.

## Quick start

```bash
npm run dashboard       # Open dashboard at http://127.0.0.1:5178
npm run render          # Batch-render all queue items
npm run render --only <id>  # Render a single item
npm run test            # Run all tests (58 tests)
```

## Queue format

```
pipeline-input/queue/<id>/
├── script.txt      # Telugu TTS script (Telugu script)
└── caption.txt     # Transliterated Latin-Telugu caption text
```

Items are processed in alphabetical order. Skips already-rendered items unless `--force`.

## .env

```
GEMINI_API_KEY=...       # Required for theme classification
HEYGEN_API_KEY=...       # Optional — TTS provider
ELEVENLABS_API_KEY=...   # Optional — TTS provider
```

TTS falls back to Kokoro (local) if no API key is set.

## CLI flags

| Flag | Description |
|------|-------------|
| `--only <id>` | Render a single queue item |
| `--dry-run` | Build compositions but skip HyperFrames render |
| `--force` | Re-render even if already completed |

Also accepts `KEEP_WORK=1` env var — preserve work dirs for debugging.

## Output

```
pipeline-output/<date>/
├── <id>.mp4        # Rendered reel (1080×1920, 30fps)
├── <id>.txt        # Sidecar: title, caption, hashtags
└── log.jsonl       # Run log (newline-delimited JSON)
```

## Architecture

- **Server:** Node.js built-in `http` (no frameworks), vanilla JS frontend, SSE for real-time progress
- **Render engine:** HyperFrames HTML/GSAP compositions rendered via headless Chrome
- **Theme classification:** Gemini 2.5 Flash API (falls back to keyword matching)
- **TTS:** HeyGen / ElevenLabs / Kokoro (local fallback, English only via Kokoro)
- **Caption timing:** Whisper word timings aligned with caption text, chunked every 4 words
- **BGM:** Deterministic track picker — same theme + id always picks same track

## Themes (7)

| Theme | Vibe |
|-------|------|
| `minimal-mono` | Clean black/white with accent |
| `city-pulse` | Urban gradient + dynamic |
| `neon-glow` | Dark with electric accent |
| `warm-sunset` | Orange/amber gradient |
| `ocean-breeze` | Blue/teal calm |
| `forest-dew` | Green/nature fresh |
| `bold-impact` | High-contrast, saturated |

## BGM tracks

Drop `.mp3`/`.wav` files in `pipeline-input/bgm/<theme-id>/`. Bundled defaults are determined by the `media-use` system.

## Idempotency

Render is idempotent — re-running reuses cached TTS audio and skips already-rendered items. Deterministic PRNG ensures same inputs → same outputs.
