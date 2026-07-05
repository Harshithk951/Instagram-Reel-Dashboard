# AI Tool Ad Pipeline — Implementation Plan

**Spec:** `docs/superpowers/specs/2026-07-05-ai-tool-ad-pipeline-design.md`
**Strategy:** Additive only — zero changes to non-ad code paths (guarded by `meta.json` absence)

---

## Phase 0 — Git Init

**Goal:** Initialize repo, commit current working state before any modifications.

### Actions
- `git init`
- Write `.gitignore` (node_modules/, pipeline-output/, pipeline-work/, pipeline-input/stickers/*, pipeline-input/backgrounds/*, pipeline-input/research/*, .env)
- `git add -A && git commit -m "baseline: reel pipeline v1 (HyperFrames, 7 themes, dashboard)"`

### Verification
- `git status` clean
- All existing files tracked

### Subsequent phases
Each phase ends with `git add -A && git commit -m "phase N: <summary>"`.

---

## Phase 1 — Foundation & Refactoring

**Goal:** Extract reusable `pickAsset` from `pickBgm`, create IST date helper, create ad/background/sticker directories, define ad palette JSON.

### Files to create
| File | Purpose |
|------|---------|
| `scripts/lib/ist-date.mjs` | `todayIST()` returns date string in `Asia/Kolkata`, used by all date-keyed paths |
| `scripts/lib/pick-asset.mjs` | Deterministic file picker from a directory by seed key (extracted hash logic) |
| `scripts/lib/ad-themes.json` | 3 palettes: `ad-code-editor`, `ad-canvas`, `ad-chat` |
| `pipeline-input/research/` | Research output directory |
| `pipeline-input/stickers/` | Outro sticker PNGs (user-supplied) |
| `pipeline-input/backgrounds/` | Optional outro background images |

### Files to modify
| File | Change |
|------|--------|
| `scripts/lib/tts-engine.mjs` | `pickBgm` becomes thin wrapper calling `pickAsset` — same exported API |
| `tests/pick-asset.test.mjs` | Determinism, null dir, empty dir, null seedKey |

### Verification
- `npm test` passes (existing 58 + new pick-asset tests)
- `pickBgm` still returns same results for same inputs

---

## Phase 2 — Research Provider Layer

**Goal:** Abstract research providers behind a common interface with automatic failover. No code changes needed when adding/switching API keys in `.env`.

### Files to create
| File | Purpose |
|------|---------|
| `scripts/lib/research-providers/index.mjs` | `getProviderChain()`, `runSearch(query)` — ordered list from `.env`, auto-failover |
| `scripts/lib/research-providers/firecrawl.mjs` | Exports `search(query) → [{title, url, snippet, publishedAt}]` |
| `scripts/lib/research-providers/tavily.mjs` | Same shape |
| `scripts/lib/research-providers/exa.mjs` | Same shape |
| `scripts/lib/research-sources.json` | 8 tools + 1 virality query (editable, not hardcoded) |

### Key behaviors
- `getProviderChain()` checks `FIRECRAWL_API_KEY`, `TAVILY_API_KEY`, `EXA_API_KEY` in priority order
- **TODO (Phase 6):** Current order FIRECRAWL→TAVILY→EXA is testing-phase only. Before daily posting, revisit and swap to TAVILY→FIRECRAWL→EXA (Tavily is cheaper/more reliable for this use case). Hard code the order in `index.mjs`; no env-var priority parsing needed.
- `runSearch(query)` iterates providers; fails over on 401/402/429/5xx; only throws if all fail
- If no providers configured at all → clear error listing which env vars to set
- Each provider file is independently testable with mock-fetch

### Tests to create
| File | Tests |
|------|-------|
| `tests/research-providers.test.mjs` | Each provider (mock fetch), failover chain, all-providers-fail, no-providers-configured |

### Verification
- `npm test` passes existing + new provider tests
- `runSearch()` with mock data returns correct shape
- Failover logs correctly on 429/5xx

---

## Phase 3 — Research Script (`research.mjs`)

**Goal:** Daily research run: iterate sources → search → Gemini draft → write finding.

### Files to create
| File | Purpose |
|------|---------|
| `scripts/research.mjs` | CLI entry point: `node scripts/research.mjs` |
| `pipeline-input/research/research-log.jsonl` | Append-only log of daily runs |

### Files to modify
| File | Change |
|------|--------|
| `AGENTS.md` | Add research.mjs entry point |

### Key behaviors
- **Idempotent per date (IST):** if `pipeline-input/research/<todayIST()>/finding.json` exists with ANY status (including `rejected`), exit. Rejected is terminal for that date — no same-day regeneration, no overwrite. To re-research, delete the file manually.
- **Cross-day dedupe:** read last 14 days of `research-log.jsonl`, pass covered (tool, feature-slug) pairs to Gemini prompt as exclusions. If the same tool had a finding approved or pending within 14 days, Gemini is told to skip it.
- Load sources from `research-sources.json`, search each via `runSearch()`
- Collect results from last 3 days (where date available), pass to Gemini
- Gemini prompt constrains `scriptTelugu` to ~60–80 words (~25–30s TTS). Prompt includes covered-pair exclusions.
- Validation: parse JSON, require all fields + valid `category` enum + word count ≤ 100. If scriptTelugu > 100 words, count as a failed validation attempt.
- Retry-once with correction reminder → second failure writes `status: "needs-manual-script"` (source links preserved, empty script/caption)
- Output: `finding.json` + `script.txt` + `caption.txt` with `status: "pending"`
- `finding.json`: `{tool, feature, category, sourceUrl, hashtags, status, providerUsed, generatedAt}`
- Research log records every run (found / no-candidate / needs-manual-script / error)

### Tests to create
| File | Tests |
|------|-------|
| `tests/research.test.mjs` | E2E with stubbed search providers + stubbed Gemini; idempotency; no-candidate; needs-manual-script; cross-day dedupe; word-count rejection |

### Verification
- `node scripts/research.mjs` with stubbed data writes correct finding files
- Re-running same day (any status) idempotently skips
- Covered tool from 3 days ago is not re-picked

---

## Phase 4 — Dashboard Research Panel

**Goal:** Approve/reject/edit research findings from the dashboard UI before they enter the render queue.

### Files to modify
| File | Change |
|------|--------|
| `scripts/server.mjs` | Add 3 new routes + read research-log for lastRun |
| `index.html` | Add "Research" panel section with editable cards for each pending finding |
| `style.css` | Panel styles |
| `app.js` | Research panel: list findings, edit fields, approve/reject, POST to server |

### API routes detail

**GET `/api/research`** — lists findings with `status: "pending"` or `"needs-manual-script"`. Returns:
```json
{
  "findings": [{date, tool, feature, category, sourceUrl, status, scriptText, captionText, hashtags}],
  "lastRun": {date, status} | null    // final line of research-log.jsonl
}
```

**POST `/api/research/:date/approve`** — body `{script, caption, category, hashtags}`. All four fields are editable from the UI (category is a `<select>` limited to the 3 ad categories). Rules:
- `hashtags` capped at 8 entries → 400 if exceeded
- `caption` capped at 2,200 chars (IG limit) → 400 if exceeded
- `category` must be one of `code-editor`, `canvas`, `chat` → 400 if not
- Queue slug `ad-<date>-<tool-slug>` must not already exist → 409 if collision
- On success: reads `tool` and `feature` from the `finding.json` on disk (not from the request body — the server has the file), writes `script.txt`, `caption.txt`, `meta.json` (`{isAd: true, tool, feature, category, hashtags, sourceUrl}`) into `pipeline-input/queue/ad-<date>-<tool-slug>/`. Updates finding status to `"approved"`.

**POST `/api/research/:date/reject`** — body `{}`. Updates finding status to `"rejected"` in-place (file stays on disk for audit).

### Template placeholder contract (shared with Phase 5)
`meta.json` for ad items always contains these fields:
```
{ isAd: true, tool: string, feature: string, category: "code-editor"|"canvas"|"chat", hashtags: string[], sourceUrl: string }
```
Ad theme HTML templates in Phase 5 use `{{TOOL}}`, `{{FEATURE}}` placeholders. `buildComposition.mjs` replaces them from `meta.tool` and `meta.feature` when `outro` is provided.

### Tests to add
| File | Tests |
|------|-------|
| `tests/server.test.mjs` | New routes: list research with lastRun, approve creates queue item with meta.json, reject updates status, hashtag cap, caption length, category validation, slug collision |

### Verification
- Dashboard shows pending research cards with editable script/caption/category/hashtags
- Approve → queue item created with valid meta.json
- Slug collision returns 409
- Rejected findings hidden from pending list but file preserved on disk
- Existing queue/list/log routes unchanged

---

## Phase 5 — Ad Templates + Outro + Render Integration

**Goal:** Three ad-mockup HTML themes, outro scene support, `render.mjs` reads `meta.json` to skip Gemini and use ad theme + custom hashtags.

### Files to create
| File | Purpose |
|------|---------|
| `scripts/themes/ad-code-editor.html` | Fake editor UI — `{{TOOL}}` + `{{FEATURE}}` callout |
| `scripts/themes/ad-canvas.html` | Fake design canvas — `{{TOOL}}` + `{{FEATURE}}` callout |
| `scripts/themes/ad-chat.html` | Fake chat bubble UI — `{{TOOL}}` + `{{FEATURE}}` callout |

All three share the same `_shared/` partials (base.css, seeded-prng.js, caption-rail.js, fades.js) as existing themes. Placeholder contract: `{{TOOL}}`, `{{FEATURE}}` replaced at composition time from `meta.json` values.

### Files to modify
| File | Change |
|------|--------|
| `scripts/render.mjs` | `readItem()` reads optional `meta.json`; validates `meta.category` exists in `ad-themes.json` (fails loudly with a clear error if unknown); if `isAd`: skip Gemini theme-pick, use `ad-{category}` theme + palette from `ad-themes.json`, use `meta.hashtags` for sidecar, pass `outro` to `buildComposition()` |
| `scripts/lib/build-composition.mjs` | Accept optional `outro` param: extends `data-duration`, appends outro clip block, copies sticker/background assets, replaces `{{TOOL}}`/`{{FEATURE}}` from meta |
| `scripts/lib/sidecar.mjs` | Accept optional `overrideHashtags` param — when provided, replaces default hashtags entirely (no merge with theme hashtags) |

### Outro scene details
- Root `data-duration` → `mainDurationSec + 3.5`
- New clip: `data-start="{{mainDurationSec}}"`, `data-duration="3.5"`, `data-track-index="30"`
  - Background: solid white (`#ffffff`) unless `pipeline-input/backgrounds/` has a file (deterministic pick via `pickAsset(seed, dir)`)
  - Text: `FOLLOW · SHARE · COMMENT` in English, centered, theme-accent color
  - Sticker: deterministic pick from `pipeline-input/stickers/` via `pickAsset`, bottom-right, GSAP scale 0→1 pop-in
  - If stickers/ is empty → no sticker, no error
  - If backgrounds/ is empty → solid white, no error
- BGM continues through outro (same track, same volume)
- Non-ad items: `outro: null` → no outro block, total behavior unchanged

### BGM for ads
- Try `pipeline-input/bgm/ad-{category}/` first
- Fall back to `pipeline-input/bgm/minimal-mono/` if ad category dir missing
- Both picks use `pickAsset` for determinism
un 
### meta.json validation (readItem)
```js
if (meta.isAd) {
  const validCategories = adThemes.themes.map(t => t.category);
  if (!validCategories.includes(meta.category)) {
    throw new Error(`Unknown ad category "${meta.category}". Valid: ${validCategories.join(", ")}`);
  }
}
```

### Tests to create/modify
| File | Change |
|------|--------|
| `tests/build-composition.test.mjs` | Add: composition with outro, outro extends duration, sticker pick, background pick, fallback when no stickers, {{TOOL}}/{{FEATURE}} replacement |
| `tests/sidecar.test.mjs` | Add: sidecar with `overrideHashtags` replaces defaults entirely, no merge |
| `tests/render.test.mjs` | NEW: meta.json with valid category (skips Gemini), unknown category (throws), ad item logs correct fields, sidecar uses meta.hashtags |

### Verification
- `npm test` — all + new tests pass
- Ad render with meta.json skips Gemini theme-pick, uses correct ad palette
- Unknown category in meta.json fails loudly before any render work
- Outro scene appears in output MP4 with correct duration
- Hashtags in sidecar are exactly those from meta.hashtags (no merge)
- Non-ad items render identically to before (regression by re-rendering with `--force`)

---

## Phase 6 — End-to-End + Robustness + Final Gate

**Goal:** Integration test with fully stubbed pipeline, manual E2E instructions, regression gate.

### Tests to create
| File | Purpose |
|------|---------|
| `tests/ad-e2e.test.mjs` | Stubbed research → finding → approve → queue item → dry-run render. Verifies full path without real API calls. |

### Manual E2E checklist
1. `node scripts/research.mjs` — verify finding.json written
2. Dashboard: approve finding, verify queue item with `meta.json`
3. `node scripts/render.mjs --only ad-<date>-<tool>` — verify MP4 + sidecar
4. Watch MP4: verify outro appears for 3.5s with correct CTA + sticker + BGM
5. Re-render same item with `--force`: verify deterministic output

### Regression gate
- All existing 58+ tests pass unchanged
- Existing non-ad queue items (`000-fixture`, `001-test`, `002-test`) re-render identically

### Scheduling setup
Document scheduled task (environment's mechanism): daily `node scripts/research.mjs`, prompt to report outcome.
**Caveat (explicit):** scheduled tasks only fire while the app is open; a missed early-morning run executes on next launch. Research is not time-critical so this is acceptable.

### Provider-order revisit (TODO)
Before enabling daily posting, revisit the provider priority in `scripts/lib/research-providers/index.mjs`. Current order `FIRECRAWL→TAVILY→EXA` is for testing. Swap to `TAVILY→FIRECRAWL→EXA` (Tavily is cheaper/more reliable for this use case). The order is hard-coded in the provider chain — no env-var priority parsing needed.

---

## Summary of all new files

```
scripts/
├── research.mjs                       # Phase 3
├── lib/
│   ├── ist-date.mjs                   # Phase 1
│   ├── pick-asset.mjs                 # Phase 1
│   ├── ad-themes.json                 # Phase 1
│   ├── research-sources.json          # Phase 2
│   └── research-providers/
│       ├── index.mjs                  # Phase 2
│       ├── firecrawl.mjs              # Phase 2
│       ├── tavily.mjs                 # Phase 2
│       └── exa.mjs                    # Phase 2
├── themes/
│   ├── ad-code-editor.html            # Phase 5
│   ├── ad-canvas.html                 # Phase 5
│   └── ad-chat.html                   # Phase 5
pipeline-input/
├── research/                          # Phase 1
├── stickers/                          # Phase 1
└── backgrounds/                       # Phase 1
tests/
├── pick-asset.test.mjs               # Phase 1
├── research-providers.test.mjs       # Phase 2
├── research.test.mjs                 # Phase 3
├── render.test.mjs                   # Phase 5
└── ad-e2e.test.mjs                   # Phase 6
```

## Summary of modified files

```
scripts/lib/tts-engine.mjs            # Phase 1
scripts/lib/build-composition.mjs     # Phase 5
scripts/lib/sidecar.mjs               # Phase 5
scripts/render.mjs                    # Phase 5
scripts/server.mjs                    # Phase 4
tests/build-composition.test.mjs      # Phase 5
tests/sidecar.test.mjs                # Phase 5
tests/server.test.mjs                 # Phase 4
index.html                            # Phase 4
style.css                             # Phase 4
app.js                                # Phase 4
AGENTS.md                             # Phase 3
```

---

## Implementation order dependencies

```
Phase 0 (git init) ──┬── Phase 1 ──┬── Phase 5 ── Phase 6
                      │              │
                      └── Phase 2 ──┤
                           │        │
                           └── Phase 3 ── Phase 4
```

- Phases 1 and 2 are parallelizable (no dependency between them)
- Phase 3 depends on Phase 2 (research providers)
- Phase 4 depends on Phase 3 (finding files exist to approve/reject)
- Phase 5 depends on Phases 1 (pickAsset, ad-themes.json) and 4 (meta.json contract)
- Phase 6 depends on all previous phases
