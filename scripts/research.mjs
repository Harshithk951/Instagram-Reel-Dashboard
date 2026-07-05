import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { todayIST } from "./lib/ist-date.mjs";
import { runSearch } from "./lib/research-providers/index.mjs";

const DIR = path.resolve(import.meta.dirname);
const ROOT = path.resolve(DIR, "..");
const RESEARCH_DIR = path.join(ROOT, "pipeline-input/research");
const SOURCES_PATH = path.join(DIR, "lib/research-sources.json");
const RESEARCH_LOG = path.join(RESEARCH_DIR, "research-log.jsonl");

const VALID_CATEGORIES = ["code-editor", "canvas", "chat"];

function loadEnv() {
  const envPath = path.join(ROOT, ".env");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const parts = trimmed.split("=");
      const key = parts[0].trim();
      let value = parts.slice(1).join("=").trim();
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
      process.env[key] = value;
    }
  }
}

function readLog(days = 14) {
  if (!fs.existsSync(RESEARCH_LOG)) return [];
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const rows = [];
  for (const line of fs.readFileSync(RESEARCH_LOG, "utf-8").split("\n").filter(Boolean)) {
    try { rows.push(JSON.parse(line)); } catch {}
  }
  return rows.filter((r) => {
    if (!r.date) return false;
    const d = new Date(r.date + "T00:00:00+05:30");
    return d >= cutoff;
  });
}

function getCoveredPairs(log) {
  const approved = log.filter((r) => r.status === "found" || r.status === "approved");
  return approved.map((r) => ({ tool: r.tool || "", feature: r.feature || "" })).filter((p) => p.tool);
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

export function isRecent(publishedAt, maxDays = 3) {
  if (!publishedAt) return true; // no date → include (Gemini will filter)
  const d = new Date(publishedAt);
  if (isNaN(d.getTime())) return true;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - maxDays);
  return d >= cutoff;
}

async function callGemini(promptText) {
  const apiKey = process.env.GEMINI_API_KEY;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 512 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini API error: ${res.status}`);
  const data = await res.json();
  return (data.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
}

export function buildPrompt(searchResults, coveredPairs) {
  const resultsText = searchResults
    .map(
      (r, i) =>
        `[${i + 1}] Title: ${r.title}\n    URL: ${r.url}\n    Snippet: ${r.snippet}\n    Date: ${r.publishedAt || "unknown"}`
    )
    .join("\n\n");

  const exclusionsText = coveredPairs.length > 0
    ? `\n\nAlready covered (do NOT pick these tool+feature pairs):\n${coveredPairs.map((p) => `- ${p.tool}: ${p.feature}`).join("\n")}`
    : "";

  return `You are a researcher. Below are search results about AI tool features from the last 3 days.

Return EXACTLY ONE JSON object, no markdown fences, no prose, no trailing punctuation:
{
  "tool": string (the AI tool name, e.g. "Cursor"),
  "feature": string (one line describing what's new),
  "category": "code-editor" | "canvas" | "chat",
  "sourceUrl": string (URL of the most relevant result),
  "scriptTelugu": string (Telugu script explaining the feature, 60-80 words, ~25-30s spoken),
  "captionTransliterated": string (Latin-letter transliteration of scriptTelugu),
  "hashtags": [string, ...] (5-7 tags, tool-specific)
}

If nothing in the results is a genuinely new feature from the last 3 days, return:
{"noCandidate": true, "reason": string}

Search results:
${resultsText}${exclusionsText}`;
}

export function validateResponse(parsed) {
  if (!parsed || typeof parsed !== "object") return { valid: false, reason: "Response is not a JSON object" };
  if (parsed.noCandidate === true) return { valid: true, noCandidate: true };
  const required = ["tool", "feature", "category", "sourceUrl", "scriptTelugu", "captionTransliterated", "hashtags"];
  for (const field of required) {
    if (!parsed[field] || (typeof parsed[field] === "string" && !parsed[field].trim())) {
      return { valid: false, reason: `Missing or empty field: ${field}` };
    }
  }
  if (!VALID_CATEGORIES.includes(parsed.category)) {
    return { valid: false, reason: `Invalid category "${parsed.category}". Must be one of: ${VALID_CATEGORIES.join(", ")}` };
  }
  const wordCount = parsed.scriptTelugu.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount > 100) {
    return { valid: false, reason: `Script too long: ${wordCount} words (max 100)` };
  }
  if (!Array.isArray(parsed.hashtags) || parsed.hashtags.length < 1) {
    return { valid: false, reason: "hashtags must be an array with at least 1 tag" };
  }
  return { valid: true, data: parsed };
}

export function normalizeFeatureSlug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

export async function main() {
  loadEnv();

  if (!process.env.GEMINI_API_KEY) {
    console.error("GEMINI_API_KEY not set in .env");
    process.exit(1);
  }

  const date = todayIST();
  const findingDir = path.join(RESEARCH_DIR, date);
  const findingPath = path.join(findingDir, "finding.json");

  // Idempotency check — any status including rejected
  if (fs.existsSync(findingPath)) {
    const existing = JSON.parse(fs.readFileSync(findingPath, "utf-8"));
    console.log(`Research already exists for ${date} (status: ${existing.status}). Exiting.`);
    return;
  }

  // Load sources
  const sources = JSON.parse(fs.readFileSync(SOURCES_PATH, "utf-8"));
  fs.mkdirSync(findingDir, { recursive: true });

  // Search each source
  const allResults = [];
  let providerUsed = "none";
  for (const source of sources) {
    try {
      const { results, providerUsed: prov } = await runSearch(source.query);
      providerUsed = prov;
      for (const r of results) {
        if (isRecent(r.publishedAt)) {
          allResults.push({ ...r, tool: source.tool, category: source.category });
        }
      }
    } catch (err) {
      console.error(`Search failed for "${source.tool}": ${err.message}`);
    }
  }

  if (allResults.length === 0) {
    const finding = { status: "no-candidate", reason: "No results found from any provider", providerUsed, generatedAt: new Date().toISOString() };
    fs.writeFileSync(findingPath, JSON.stringify(finding, null, 2), "utf-8");
    fs.writeFileSync(path.join(findingDir, "script.txt"), "", "utf-8");
    fs.writeFileSync(path.join(findingDir, "caption.txt"), "", "utf-8");
    fs.appendFileSync(RESEARCH_LOG, JSON.stringify({ date, status: "no-candidate", providerUsed, reason: "No results" }) + "\n", "utf-8");
    console.log("No search results found. Written no-candidate finding.");
    return;
  }

  // Cross-day dedupe: read covered pairs from research-log
  const log = readLog(14);
  const coveredPairs = getCoveredPairs(log);

  // Gemini drafting
  let parsed = null;
  let validationError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const promptText = buildPrompt(allResults, coveredPairs);
      const raw = await callGemini(promptText);
      const cleaned = raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
      parsed = JSON.parse(cleaned);
    } catch (err) {
      validationError = err.message;
      continue;
    }
    const result = validateResponse(parsed);
    if (result.valid && result.noCandidate) {
      fs.writeFileSync(findingPath, JSON.stringify({ status: "no-candidate", reason: parsed.reason || "Gemini found no relevant feature", providerUsed, generatedAt: new Date().toISOString() }, null, 2), "utf-8");
      fs.writeFileSync(path.join(findingDir, "script.txt"), "", "utf-8");
      fs.writeFileSync(path.join(findingDir, "caption.txt"), "", "utf-8");
      fs.appendFileSync(RESEARCH_LOG, JSON.stringify({ date, status: "no-candidate", providerUsed, reason: parsed.reason }) + "\n", "utf-8");
      console.log(`No candidate: ${parsed.reason}`);
      return;
    }
    if (result.valid) {
      parsed = result.data;
      break;
    }
    validationError = result.reason;
    parsed = null;
  }

  if (!parsed) {
    // Both attempts failed — write needs-manual-script
    const finding = {
      status: "needs-manual-script",
      tool: sources.map((s) => s.tool).join(", "),
      feature: validationError || "Gemini validation failed",
      category: "code-editor",
      sourceUrl: allResults[0]?.url || "",
      hashtags: [],
      providerUsed,
      generatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(findingPath, JSON.stringify(finding, null, 2), "utf-8");
    fs.writeFileSync(path.join(findingDir, "script.txt"), "", "utf-8");
    fs.writeFileSync(path.join(findingDir, "caption.txt"), "", "utf-8");
    fs.appendFileSync(RESEARCH_LOG, JSON.stringify({ date, status: "needs-manual-script", providerUsed, reason: validationError }) + "\n", "utf-8");
    console.log(`Needs manual script: ${validationError}`);
    return;
  }

  // Success — write finding
  const finding = {
    status: "pending",
    tool: parsed.tool,
    feature: parsed.feature,
    category: parsed.category,
    sourceUrl: parsed.sourceUrl,
    hashtags: parsed.hashtags,
    providerUsed,
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(findingPath, JSON.stringify(finding, null, 2), "utf-8");
  fs.writeFileSync(path.join(findingDir, "script.txt"), parsed.scriptTelugu, "utf-8");
  fs.writeFileSync(path.join(findingDir, "caption.txt"), parsed.captionTransliterated, "utf-8");
  fs.appendFileSync(
    RESEARCH_LOG,
    JSON.stringify({
      date, status: "found", tool: parsed.tool,
      feature: normalizeFeatureSlug(parsed.feature),
      category: parsed.category, providerUsed,
    }) + "\n",
    "utf-8"
  );
  console.log(`Candidate drafted: ${parsed.tool} — ${parsed.feature}`);
}

const isMain = process.argv[1] && (process.argv[1] === import.meta.filename || process.argv[1].endsWith("/research.mjs"));
if (isMain) {
  main().catch((err) => {
    console.error("Fatal:", err.message || err);
    process.exit(1);
  });
}
