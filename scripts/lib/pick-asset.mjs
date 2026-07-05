import fs from "node:fs";
import crypto from "node:crypto";

export function pickAsset(seedKey, dir) {
  if (!seedKey || !dir) return null;
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f !== ".DS_Store").sort(); } catch { return null; }
  if (files.length === 0) return null;
  const hash = crypto.createHash("md5").update(String(seedKey)).digest("hex");
  const index = parseInt(hash.slice(0, 8), 16) % files.length;
  return files[index];
}
