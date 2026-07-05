import puppeteer from "puppeteer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(import.meta.dirname);

const HTML = `<!doctype html>
<html><head>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@700&display=swap');
  * { margin: 0; padding: 0; }
</style>
</head><body>
<canvas id="c" width="2000" height="200"></canvas>
<script>
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  ctx.font = '700 100px Inter, system-ui, sans-serif';
  const baselineSize = 100;

  const chars = [];
  for (let i = 32; i <= 126; i++) chars.push(String.fromCharCode(i));
  // common Latin-Telugu transliteration extras
  chars.push('ā', 'ī', 'ū', 'ṛ', 'ṣ', 'ś', 'ṇ', 'ḷ', 'ṁ', 'ṃ', 'ḥ', 'ñ', 'ṭ', 'ḍ', 'ṅ', 'ō', 'ē', 'Ā', 'Ī', 'Ū', 'Ṛ', 'Ṣ', 'Ś', 'Ṇ', 'Ḷ', 'Ṅ', 'Ñ', 'Ṭ', 'Ḍ', 'Ṁ', 'Ṃ', 'Ḥ', 'Ṣ', 'Ś', 'Ṣ');

  const widths = {};
  for (const ch of chars) {
    widths[ch] = ctx.measureText(ch).width;
  }
  // default width for any unmapped char
  const defaultWidth = ctx.measureText('x').width;

  document.title = JSON.stringify({ fontFamily: 'Inter, system-ui, sans-serif', weight: 700, baselineSize, widths, defaultWidth });
</script>
</body></html>`;

async function main() {
  const tmpHtml = path.join(DIR, "_probe.html");
  fs.writeFileSync(tmpHtml, HTML, "utf-8");

  const browser = await puppeteer.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(`file://${tmpHtml}`, { waitUntil: "networkidle0" });
  await new Promise(r => setTimeout(r, 500)); // let fonts load
  const raw = await page.title();
  await browser.close();
  fs.unlinkSync(tmpHtml);

  const data = JSON.parse(raw);

  // Normalize to unitsPerEm (advance per 1000 units at 100px = advance / 100 * 1000)
  const scale = 1000 / data.baselineSize;
  const normalized = {};
  for (const [ch, w] of Object.entries(data.widths)) {
    normalized[ch] = Math.round(w * scale);
  }
  const defaultNorm = Math.round(data.defaultWidth * scale);

  const out = {
    fontFamily: data.fontFamily,
    weight: data.weight,
    baselineSize: data.baselineSize,
    unitsPerEm: 1000,
    defaultWidth: defaultNorm,
    widths: normalized,
    generatedAt: new Date().toISOString(),
    note: "Generated via headless Chrome + canvas.measureText. Regenerate with `node scripts/lib/gen-font-metrics.mjs` after installing puppeteer."
  };

  const outPath = path.join(DIR, "font-metrics.json");
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), "utf-8");
  console.log(`Wrote ${outPath} — ${Object.keys(normalized).length} characters mapped`);
}

main().catch(err => { console.error(err); process.exit(1); });
