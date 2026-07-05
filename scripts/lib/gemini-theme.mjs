import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(import.meta.dirname);
const themesData = JSON.parse(fs.readFileSync(path.join(DIR, "themes.json"), "utf-8"));
const themeKeywords = JSON.parse(fs.readFileSync(path.join(DIR, "theme-keywords.json"), "utf-8"));

const THEME_IDS = themesData.themes.map((t) => t.id);
const THEME_MAP = Object.fromEntries(themesData.themes.map((t) => [t.id, t]));

const PROMPT_TEMPLATE = `You are a classifier. Read the Telugu tech script below.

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
"""`;

const RETRY_REMINDER = (prev) =>
  `Your last answer "${prev}" was invalid. Return exactly one id from the list, no other characters.`;

export function pickThemeByKeywords(scriptText, captionText) {
  const text = `${scriptText} ${captionText}`.toLowerCase();
  const counts = {};
  for (const themeId of THEME_IDS) counts[themeId] = 0;
  for (const [themeId, keywords] of Object.entries(themeKeywords)) {
    for (const kw of keywords) {
      if (text.includes(kw)) counts[themeId] = (counts[themeId] || 0) + 1;
    }
  }
  const maxCount = Math.max(...Object.values(counts), 0);
  if (maxCount === 0) return "minimal-mono";
  const top = Object.entries(counts).filter(([, c]) => c === maxCount);
  if (top.length > 1) return "minimal-mono";
  return top[0][0];
}

function normalizeResponse(raw) {
  return raw.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, "").replace(/^['`]|['`]$/g, "");
}

async function callGemini(scriptText, promptText) {
  const apiKey = process.env.GEMINI_API_KEY;
  const url = apiKey
    ? `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`
    : "http://localhost/_mock_gemini_";
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 10 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini API error: ${res.status}`);
  const data = await res.json();
  return (data.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
}

export async function pickTheme(scriptText, captionText, { fetch: customFetch } = {}) {
  if (customFetch) globalThis.fetch = customFetch;

  let attempts = 0;
  let themeId = null;

  for (let i = 0; i < 2; i++) {
    attempts++;
    let promptText = PROMPT_TEMPLATE.replace("{{SCRIPT}}", scriptText);
    if (i === 1) promptText += "\n\n" + RETRY_REMINDER(themeId || "");

    try {
      const raw = await callGemini(scriptText, promptText);
      const norm = normalizeResponse(raw);
      if (THEME_IDS.includes(norm)) {
        themeId = norm;
        break;
      }
      if (i === 0) themeId = norm;
    } catch {
      // Network error — fall through to keyword fallback
      themeId = null;
      break;
    }
  }

  const pickedBy = themeId && THEME_IDS.includes(themeId) ? "gemini" : "fallback";
  if (pickedBy === "fallback") {
    themeId = pickThemeByKeywords(scriptText, captionText);
  }

  const theme = THEME_MAP[themeId] || THEME_MAP["minimal-mono"];
  return {
    theme: theme.id,
    palette: { ...theme.palette },
    hashtags: [...theme.hashtags],
    pickedBy,
    attempts,
  };
}
