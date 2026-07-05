# AI Tool Ad Pipeline — Design Spec

**Date:** 2026-07-05
**Status:** Approved — ready for implementation plan
**Revised:** 2026-07-05 (post-review: script budget, IST dates, rejected terminal, cross-day dedupe)
**Depends on:** `docs/superpowers/specs/2026-07-04-hyperframes-reel-pipeline-design.md` (existing render pipeline, unchanged by this spec except where noted)

---

## 1. Goal

Add a second content stream to the existing Reel Pipeline: daily-researched **AI tool feature ads** (Cursor, Figma, Claude, ChatGPT, Gemini, and whatever else is actually launching — not a fixed list), narrated in Telugu, rendered through HyperFrames, ending in a share/follow/comment outro card. Human approves every topic + script before anything renders. Existing lifestyle-topic queue items (`000-fixture`, `001-test`, `002-test`) and their 7 themes are untouched.

Hard requirement from the user: **must not break**, and if one research-data provider runs out of credits, the pipeline keeps working with another provider already configured in `.env` — no code change needed to switch.

## 2. Non-goals

- Auto-posting to Instagram/YouTube. Output stays MP4 + sidecar, manual upload (same as existing pipeline).
- Real product screenshots. Ad visuals are stylized HTML/CSS/GSAP mockups, not scraped/embedded third-party UI images (avoids licensing/scraping fragility).
- Dashboard visual redesign / brand guideline application (separate spec, separate cycle — user chose ad pipeline first).
- More than one researched candidate per day (v1). Cadence can increase later without architecture change.
- Real-time Instagram trend scraping (Instagram itself isn't reliably scrapable/ToS-safe). Virality signal comes from general web search, not IG scraping.

## 3. Architecture overview

```
[daily scheduled prompt] → node scripts/research.mjs
                              ↓
                     pipeline-input/research/<date>/
                        finding.json, script.txt, caption.txt   (status: pending)
                              ↓
                  dashboard "Research" panel (approve/edit/reject)
                              ↓  (on approve)
                     pipeline-input/queue/<id>/
                        script.txt, caption.txt, meta.json      (isAd: true)
                              ↓
                     scripts/render.mjs (existing orchestrator, extended)
                        → ad-mockup theme + outro scene
                              ↓
                     pipeline-output/<date>/<id>.mp4 + sidecar
```

Everything downstream of "approve" reuses the existing render pipeline. The only new render-time behavior is: skip Gemini theme-pick for ad items (category was chosen at research time), use one of 3 new ad-mockup templates, and append an outro scene inside the same composition.

## 4. Research phase (`scripts/research.mjs`)

### 4.1 Provider abstraction — the "don't break" requirement

`scripts/lib/research-providers/`:
- `firecrawl.mjs`, `tavily.mjs`, `exa.mjs` — each exports the same shape: `async search(query) → [{title, url, snippet, publishedAt}]`.
- `index.mjs` — `getProviderChain()` builds an **ordered list** of providers, one per API key actually present in `.env` (priority: `FIRECRAWL_API_KEY` → `TAVILY_API_KEY` → `EXA_API_KEY`). `runSearch(query)` tries each provider in order; on HTTP 401/402/429/5xx or thrown error, logs the failure and falls through to the next configured provider. Only throws if every configured provider fails, or none are configured (clear error message telling the user which env vars to set).

This means: user has Firecrawl key in `.env` today; the day it runs out of credits, they add `TAVILY_API_KEY` and nothing else changes — `research.mjs` picks it up automatically on the next run, no code edit.

### 4.2 Source list (`scripts/lib/research-sources.json`)

Editable JSON, not hardcoded in script logic:
```json
[
  { "tool": "Cursor", "category": "code-editor", "query": "Cursor changelog new feature" },
  { "tool": "GitHub Copilot", "category": "code-editor", "query": "GitHub Copilot new feature announcement" },
  { "tool": "Figma", "category": "canvas", "query": "Figma new feature release notes" },
  { "tool": "Canva", "category": "canvas", "query": "Canva AI new feature" },
  { "tool": "Claude", "category": "chat", "query": "Anthropic Claude new feature launch" },
  { "tool": "ChatGPT", "category": "chat", "query": "OpenAI ChatGPT new feature launch" },
  { "tool": "Gemini", "category": "chat", "query": "Google Gemini new feature launch" },
  { "tool": "Perplexity", "category": "chat", "query": "Perplexity AI new feature" }
]
```
Plus one fixed broad query: `"AI tool viral reel trending India"` (virality signal, not tied to a category). Adding a new tool later = add one line to this file, no code change.

### 4.3 Candidate selection (Gemini)

All search results (title, url, snippet, publishedAt) from step 4.2, filtered to last 3 days where a date is available, get passed to one Gemini call (`GEMINI_API_KEY`, already in use elsewhere in this project) with a strict JSON-output prompt:

```
Return EXACTLY ONE JSON object, no markdown fences, no prose:
{
  "tool": string,
  "feature": string (one line, what's new),
  "category": "code-editor" | "canvas" | "chat",
  "sourceUrl": string,
  "scriptTelugu": string (Telugu script, 60-80 words, 25-30s spoken),
  "hashtags": [string, string, ...] (5-7 tags, tool-specific)
}
If nothing in the results is a genuinely new feature from the last 3 days, return {"noCandidate": true, "reason": string} instead.
```

Validation mirrors the existing `gemini-theme.mjs` pattern: parse JSON, validate required fields + `category` enum + word count (reject if scriptTelugu exceeds 100 words), retry once with a correction reminder on failure, and on a second failure write `status: "needs-manual-script"` (source links preserved, empty script/caption) instead of crashing — same "never throw, always leave something reviewable" discipline already used for theme-picking.

Before calling Gemini, `research.mjs` reads the last 14 days of `research-log.jsonl` and passes covered (tool, feature-slug) pairs as exclusions in the prompt — preventing the same announcement from being drafted twice.

### 4.4 Output

`pipeline-input/research/<date>/`:
- `finding.json` — `{tool, feature, category, sourceUrl, hashtags, status, providerUsed, generatedAt}`
- `script.txt`, `caption.txt` — the draft (editable in the dashboard before approval)

Idempotent: if `finding.json` already exists for today with ANY status (including `rejected`), `research.mjs` exits without spending API calls. Rejected is terminal for that date — no same-day regeneration, no overwrite. To re-research a rejected date, delete the file manually. A research log (`pipeline-input/research/research-log.jsonl`, same append-only shape as the existing `log.mjs`) records every run (found / no-candidate / needs-manual-script / error) for observability.

## 5. Dashboard — Research panel

New panel in `index.html`, new `app.js` logic, mirrors the existing Queue panel's interaction style.

Shows pending findings: tool, feature, source link, category badge, editable `script.txt` / `caption.txt` textareas. Actions: **Approve & Queue** (writes the — possibly edited — script/caption into `pipeline-input/queue/<id>/` where `id = "ad-<date>-<tool-slug>"`, plus `meta.json: {isAd: true, category, hashtags, sourceUrl}`; marks the finding `approved`), **Reject** (marks finding `rejected`, leaves the file for audit instead of deleting).

New endpoints in `scripts/server.mjs`:
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/research` | list findings with `status: pending` or `needs-manual-script` |
| POST | `/api/research/:date/approve` | body `{script, caption}` → writes queue item + meta.json |
| POST | `/api/research/:date/reject` | marks finding rejected |

## 6. Ad-mockup themes (render-time)

Three new HyperFrames templates in `scripts/themes/`: `ad-code-editor.html`, `ad-canvas.html`, `ad-chat.html`. Stylized fake UI (fake editor window / fake design canvas / fake chat bubble UI) built in HTML/CSS/GSAP — not real screenshots — with a clearly labeled area for the tool name + one-line feature callout. Share the same `_shared/` partials (base.css, seeded-prng.js, caption-rail.js, fades.js) as the existing 7 themes, and follow the same composition rules from the existing spec §6 (root sizing, absolute-child background, one paused GSAP timeline, seeded PRNG, no `Date.now()`/unseeded random).

Palettes: new `scripts/lib/ad-themes.json`, same shape as `themes.json` (`{id, palette: {bg, accent, text}}`), one entry per category. Fixed, not Gemini-picked — the research step already chose the category.

`render.mjs`'s `readItem()` gains an optional `meta.json` read. If `meta.isAd`, the Gemini/keyword theme-pick step is skipped entirely; theme = `ad-${meta.category}`, palette from `ad-themes.json`; sidecar hashtags come from `meta.hashtags` instead of the theme's fixed hashtag list. Non-ad items (no `meta.json`) behave exactly as today — zero behavior change for `000-fixture`/`001-test`/`002-test`.

## 7. Outro scene — share / follow / comment

Appended inside the **same** HTML composition as the main ad (no second render call, no ffmpeg concat — the existing clip system already supports this via each clip's own `data-start`/`data-duration`/`data-track-index`, confirmed by reading `minimal-mono.html`).

- Root `#reel` `data-duration` becomes `mainDurationSec + 3.5`.
- New clip block: `data-start="{{mainDurationSec}}"`, `data-duration="3.5"`, `data-track-index="30"` (above captions).
  - Background: solid white (`#ffffff`) by default. If `pipeline-input/backgrounds/` has files, deterministically pick one (same md5-hash approach as BGM) instead.
  - Caption: **plain English**, centered — `FOLLOW · SHARE · COMMENT` — colored with the ad's theme accent color (per user decision: caption color follows the ad's theme, not a fixed color).
  - Sticker: one image from `pipeline-input/stickers/` (user-supplied PNGs), picked deterministically per item id, positioned bottom-right, pop-in GSAP tween (scale 0→1, 0.4s, starting at the outro's `data-start`).
  - If `pipeline-input/stickers/` is empty: skip the sticker entirely, don't fail the render.
- `buildComposition()` gains new optional params: `{ outro: { durationSec, bgPath|null, ctaText, accentColor, stickerPath|null } }`. Only populated when `meta.isAd` is true — non-ad items get `outro: null` and the template renders with no outro block, unchanged from today.

## 8. New shared lib modules

- `scripts/lib/ist-date.mjs` — `todayIST()` returns today's date string in `Asia/Kolkata` timezone; used by all `<date>` keys (research dirs, queue slugs, idempotency checks, log entries).
- `scripts/lib/pick-asset.mjs` — extraction of the existing `pickBgm` hashing logic (`scripts/lib/tts-engine.mjs`) into a reusable `pickAsset(seedKey, dir)`, used for BGM, stickers, and backgrounds. `pickBgm` becomes a thin wrapper calling `pickAsset` to avoid duplicated hash logic. This is the one small refactor of existing code this spec touches — everything else about the existing pipeline is additive.
- `scripts/lib/research-providers/{index,firecrawl,tavily,exa}.mjs` — §4.1.
- `scripts/lib/research-sources.json` — §4.2.
- `scripts/lib/ad-themes.json` — §6.
- `scripts/research.mjs` — entry point, same CLI-script shape as `render.mjs` (`loadEnv`, run, log, exit code).

## 9. New directories

```
pipeline-input/
  research/<date>/          NEW — pending research findings (finding.json, script.txt, caption.txt)
  stickers/                 NEW — user-supplied PNG stickers, gitignored contents (assets, not code)
  backgrounds/              NEW — optional outro background images, defaults to solid white if empty
```

## 10. .env additions

```
FIRECRAWL_API_KEY=...    # optional — research provider, tried first if set
TAVILY_API_KEY=...       # optional — research provider, tried if Firecrawl absent/failing
EXA_API_KEY=...          # optional — research provider, tried last
```
`GEMINI_API_KEY` (already required today) is reused for candidate drafting — no new key needed there.

## 11. Scheduling

One daily job via the `scheduled-tasks` mechanism (not a raw OS cron — this environment's scheduler), prompt: run `node scripts/research.mjs`, report the outcome (candidate drafted / no candidate / needs-manual-script / hard error). The script itself does all the real work deterministically; the scheduled prompt's only job is to invoke it and surface the result. Time picked off-peak (e.g. early morning IST), created during implementation, not in this spec.

## 12. Robustness checklist (the "does not break, ever" requirements)

- Multi-provider failover in `research.mjs` (§4.1) — one dead API key degrades, doesn't halt.
- Every Gemini call (theme AND candidate drafting) follows validate → retry-once → safe-fallback, never throws uncaught.
- `research.mjs` is idempotent per day — safe to re-run, won't double-spend API credits.
- Missing optional assets (no stickers, no custom backgrounds) degrade to sane defaults (no sticker, white background) instead of failing the render.
- `meta.json`-absent queue items (all existing + all future non-ad items) take the exact same code path as today — this spec is additive to `render.mjs`, not a rewrite.
- New lib modules get unit tests mirroring existing patterns (mock `fetch` for providers and Gemini, same as `tests/gemini-theme.test.mjs`).

## 13. Testing

- Unit: `research-providers/*.mjs` (mock fetch per provider, including the failover path), `pick-asset.mjs` (determinism), outro block generation in `build-composition.mjs`.
- Integration: one full research→approve→render dry-run using a stubbed provider response and stubbed Gemini response (no real API spend in CI).
- Regression: existing 58 tests must continue passing unmodified — proves non-ad path is untouched.
- Manual: one real end-to-end render with an actual approved finding, watched in the dashboard video player, before calling this feature done.

## 14. Out of scope for this spec

- Dashboard brand guideline / design system pass (next cycle, per user's chosen order).
- More than 3 ad-mockup categories (extensible later — add a template + a `research-sources.json` category value).
- Sticker/background asset sourcing — user supplies these files directly.
- Increasing research cadence above 1/day.
- Auto-monitor/webhook-style provider features (e.g. Firecrawl `/monitor`) — v1 uses on-demand `search` calls only; can be added later as a provider enhancement without changing the pipeline shape.

## 15. Locked decisions (from brainstorming)

- Outro background: solid white default, optional user-supplied image picked deterministically.
- Main-video captions: unchanged convention (Latin-transliterated Telugu, matches `caption.txt` today).
- Outro CTA text: plain English (`FOLLOW · SHARE · COMMENT`), color = ad's theme accent color.
- Ad visuals: stylized HTML/CSS/GSAP mockups, not real screenshots.
- Research automation: deterministic script + multi-provider failover, triggered by a daily scheduled prompt — not an LLM reasoning session doing the searching live.
- Sticker source: user-supplied PNG pack in `pipeline-input/stickers/`.
- Approval: required before every render (no fully-autonomous posting).
- Outro mechanism: single composition, one render call (no ffmpeg concat).
