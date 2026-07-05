import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pickAsset } from "./pick-asset.mjs";

const DIR = path.resolve(import.meta.dirname, "..");
const SHARED_DIR = path.join(DIR, "themes/_shared");
const THEMES_DIR = path.join(DIR, "themes");

const PARTIALS = {
  STYLESHEET: fs.readFileSync(path.join(SHARED_DIR, "base.css"), "utf-8"),
  SEEDED_PRNG: fs.readFileSync(path.join(SHARED_DIR, "seeded-prng.js"), "utf-8"),
  CAPTION_RAIL_JS: fs.readFileSync(path.join(SHARED_DIR, "caption-rail.js"), "utf-8"),
  FADES_JS: fs.readFileSync(path.join(SHARED_DIR, "fades.js"), "utf-8"),
};

function seedFromId(id) {
  const hash = crypto.createHash("md5").update(id).digest("hex");
  return parseInt(hash.slice(0, 8), 16);
}

export function buildComposition(workDir, dateDir, id, themeId, voicePath, bgmPath, durationSec, chunks, accent, text, bgColor, outro, meta) {
  const templatePath = path.join(THEMES_DIR, `${themeId}.html`);
  if (!fs.existsSync(templatePath)) {
    throw new Error(`Theme template not found: ${templatePath}`);
  }

  let html = fs.readFileSync(templatePath, "utf-8");

  // Splice shared partials
  html = html.replace("{{STYLESHEET}}", PARTIALS.STYLESHEET);
  html = html.replace("{{SEEDED_PRNG}}", PARTIALS.SEEDED_PRNG);
  html = html.replace("{{CAPTION_RAIL_JS}}", PARTIALS.CAPTION_RAIL_JS);
  html = html.replace("{{FADES_JS}}", PARTIALS.FADES_JS);

  // Build caption spans HTML
  const allWords = chunks.flatMap((c) => c.words);
  const captionSpans = allWords
    .map((w) => `<span id="${w.id}" class="word-span" style="color:${text};font-size:${w.fontSize || findFontSizeForWord(w, chunks)}px">${escHtml(w.text)}</span>`)
    .join(" ");

  // Build words JSON for GSAP timeline
  const wordsJson = JSON.stringify(allWords.map((w) => ({ id: w.id, startSec: w.startSec, endSec: w.endSec })));

  // Seed from id
  const seed = seedFromId(id);

  // Copy assets
  const assetsDir = path.join(workDir, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });

  let relVoicePath, relBgmPath;
  if (voicePath) {
    const dest = path.join(assetsDir, path.basename(voicePath));
    if (!fs.existsSync(dest)) fs.copyFileSync(voicePath, dest);
    relVoicePath = `assets/${path.basename(voicePath)}`;
  } else {
    relVoicePath = "";
  }
  if (bgmPath) {
    const dest = path.join(assetsDir, path.basename(bgmPath));
    if (!fs.existsSync(dest)) fs.copyFileSync(bgmPath, dest);
    relBgmPath = `assets/${path.basename(bgmPath)}`;
  } else {
    relBgmPath = "";
  }

  // Handle outro scene
  let totalDuration = durationSec;
  let relStickerPath = null;
  let relBgPath = null;
  let outroBlock = "";
  if (outro) {
    totalDuration = durationSec + outro.durationSec;

    // Copy sticker if available
    if (outro.stickerPath) {
      const stickerDest = path.join(assetsDir, path.basename(outro.stickerPath));
      if (!fs.existsSync(stickerDest)) fs.copyFileSync(outro.stickerPath, stickerDest);
      relStickerPath = `assets/${path.basename(outro.stickerPath)}`;
    }

    // Copy background if available
    if (outro.bgPath) {
      const bgDest = path.join(assetsDir, path.basename(outro.bgPath));
      if (!fs.existsSync(bgDest)) fs.copyFileSync(outro.bgPath, bgDest);
      relBgPath = `assets/${path.basename(outro.bgPath)}`;
    }

    const outroStyle = relBgPath
      ? `background-image:url(${relBgPath});background-size:cover;background-position:center;`
      : `background:#ffffff`;

    const stickerHtml = relStickerPath
      ? `<img id="outro-sticker" src="${relStickerPath}" style="position:absolute;right:40px;bottom:40px;width:80px;height:80px;object-fit:contain;transform:scale(0)">`
      : "";

    outroBlock = `
  <div id="outro-bg" class="clip" data-start="${durationSec}" data-duration="${outro.durationSec}"
       data-track-index="30"
       style="position:absolute;inset:0;${outroStyle}">
    <div class="outro-text" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-family:var(--font);">
      <span style="font-size:48px;font-weight:700;color:${outro.accentColor};letter-spacing:4px;text-align:center;">${escHtml(outro.ctaText)}</span>
    </div>
    ${stickerHtml}
  </div>`;
  }

  // Replace variable placeholders
  const subs = {
    "{{DURATION_SEC}}": String(totalDuration),
    "{{BG_COLOR}}": bgColor,
    "{{ACCENT}}": accent,
    "{{TEXT}}": text,
    "{{SEED}}": String(seed),
    "{{VOICE_PATH}}": relVoicePath,
    "{{BGM_PATH}}": relBgmPath,
    "{{CAPTION_SPANS}}": captionSpans,
    "{{WORDS_JSON}}": wordsJson,
    "{{TOOL}}": meta?.tool ? escHtml(meta.tool) : "",
    "{{FEATURE}}": meta?.feature ? escHtml(meta.feature) : "",
  };
  for (const [key, val] of Object.entries(subs)) {
    html = html.replaceAll(key, val);
  }

  // Append outro block before </body>
  if (outroBlock) {
    html = html.replace("</body>", outroBlock + "\n</body>");
  }

  // Check for unreplaced placeholders (exclude {{DURATION_SEC}} which was changed to totalDuration in the sub)
  const remaining = html.match(/\{\{[\w-]+\}\}/g);
  if (remaining) {
    throw new Error(`Unreplaced placeholders in composition: ${[...new Set(remaining)].join(", ")}`);
  }

  // Write index.html
  const outPath = path.join(workDir, "index.html");
  fs.writeFileSync(outPath, html, "utf-8");
  return outPath;
}

function findFontSizeForWord(word, chunks) {
  for (const c of chunks) {
    for (const w of c.words) {
      if (w.id === word.id) return c.fontSize;
    }
  }
  return 72;
}

function escHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
