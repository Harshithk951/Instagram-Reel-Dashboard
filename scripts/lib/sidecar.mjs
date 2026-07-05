import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(import.meta.dirname);
const themesData = JSON.parse(fs.readFileSync(path.join(DIR, "themes.json"), "utf-8"));
const THEME_MAP = Object.fromEntries(themesData.themes.map((t) => [t.id, t]));

const GENERIC_TAGS = ["#InstagramReels", "#YouTubeShorts", "#TeluguTech", "#TechInTelugu"];

export function buildSidecar(scriptText, captionText, themeId) {
  const theme = THEME_MAP[themeId] || THEME_MAP["minimal-mono"];
  const title = scriptText.trim().split("\n")[0].replace(/^\*+|\*+$/g, "").trim().slice(0, 100);
  const allTags = [...new Set([...theme.hashtags, ...GENERIC_TAGS])];

  const lines = [
        `Title: ${title}`,
        ``,
        captionText.trim(),
        ``,
        allTags.join(" "),
        ``
      ].join("\n");

  return lines;
}

export function writeSidecar(outputDir, id, scriptText, captionText, themeId) {
  const content = buildSidecar(scriptText, captionText, themeId);
  fs.mkdirSync(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `${id}.txt`);
  fs.writeFileSync(filePath, content, "utf-8");
  return filePath;
}
