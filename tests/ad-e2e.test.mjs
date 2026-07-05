import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

const SERVER_SCRIPT = path.resolve(import.meta.dirname, "../scripts/server.mjs");
const PROJECT_ROOT = path.resolve(import.meta.dirname, "..");
const PORT = 19624;
const BASE = `http://127.0.0.1:${PORT}`;

let server;

function fetch(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, BASE);
    const opts = { method, hostname: u.hostname, port: u.port, path: u.pathname + u.search };
    if (body) opts.headers = { "Content-Type": "application/json" };
    const req = http.request(opts, (res) => {
      let data = "";
      res.on("data", (chunk) => data += chunk);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, data }));
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

describe("ad e2e", () => {
  before(async () => {
    server = spawn("node", [SERVER_SCRIPT], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: "pipe",
    });
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 100));
      try {
        const res = await fetch("GET", "/api/queue");
        if (res.status === 200) return;
      } catch {}
    }
    throw new Error("Server did not start");
  });

  after(() => {
    if (server) server.kill();
  });

  it("approve finding → queue item with meta.json", async () => {
    const dateStr = "e2e-approve-test";
    const findingDir = path.join(PROJECT_ROOT, "pipeline-input/research", dateStr);
    fs.mkdirSync(findingDir, { recursive: true });
    fs.writeFileSync(path.join(findingDir, "finding.json"), JSON.stringify({
      status: "pending", tool: "Figma", feature: "AI Layout Generator",
      category: "canvas", sourceUrl: "https://figma.com", hashtags: ["#Figma", "#AIDesign"],
      generatedAt: new Date().toISOString(),
    }, null, 2), "utf-8");
    fs.writeFileSync(path.join(findingDir, "script.txt"), "టెస్ట్ స్క్రిప్ట్", "utf-8");
    fs.writeFileSync(path.join(findingDir, "caption.txt"), "figma ai layout design", "utf-8");

    const body = {
      script: "టెస్ట్ స్క్రిప్ట్",
      caption: "figma ai layout design",
      category: "canvas",
      hashtags: ["#Figma", "#AIDesign"],
    };
    const res = await fetch("POST", `/api/research/${dateStr}/approve`, body);
    assert.strictEqual(res.status, 200);
    const data = JSON.parse(res.data);
    assert.ok(data.ok);
    assert.ok(data.queueId);

    // Verify meta.json in queue dir
    const queueDir = path.join(PROJECT_ROOT, "pipeline-input/queue", data.queueId);
    assert.ok(fs.existsSync(queueDir));
    const metaPath = path.join(queueDir, "meta.json");
    assert.ok(fs.existsSync(metaPath), "meta.json should exist for ad item");
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
    assert.strictEqual(meta.isAd, true);
    assert.strictEqual(meta.category, "canvas");
    assert.strictEqual(meta.tool, "Figma");
    assert.strictEqual(meta.feature, "AI Layout Generator");
    assert.deepStrictEqual(meta.hashtags, ["#Figma", "#AIDesign"]);

    // Verify script.txt and caption.txt were copied
    assert.strictEqual(fs.readFileSync(path.join(queueDir, "script.txt"), "utf-8"), "టెస్ట్ స్క్రిప్ట్");
    assert.strictEqual(fs.readFileSync(path.join(queueDir, "caption.txt"), "utf-8"), "figma ai layout design");

    // Cleanup
    fs.rmSync(queueDir, { recursive: true, force: true });
    fs.rmSync(findingDir, { recursive: true, force: true });
  });

  it("dry-run render fails on unknown ad category", () => {
    const queueId = "e2e-bad-category";
    const queueDir = path.join(PROJECT_ROOT, "pipeline-input/queue", queueId);
    fs.mkdirSync(queueDir, { recursive: true });
    fs.writeFileSync(path.join(queueDir, "script.txt"), "test script", "utf-8");
    fs.writeFileSync(path.join(queueDir, "caption.txt"), "test caption", "utf-8");
    fs.writeFileSync(path.join(queueDir, "meta.json"), JSON.stringify({
      isAd: true,
      category: "nonexistent-category",
      tool: "Bad",
      feature: "Bad feature",
      hashtags: ["#Bad"],
    }, null, 2), "utf-8");

    const result = spawnSync("node", ["scripts/render.mjs", "--only", queueId, "--dry-run"], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, GEMINI_API_KEY: "test-key" },
      stdio: "pipe",
      timeout: 10000,
      encoding: "utf-8",
    });

    assert.notStrictEqual(result.status, 0, "render should fail with unknown category");
    assert.ok(
      result.stderr.includes("Unknown ad category") || result.stdout.includes("Unknown ad category"),
      `expected error about unknown category, got: ${result.stderr || result.stdout}`
    );

    fs.rmSync(queueDir, { recursive: true, force: true });
  });

  it("dry-run render passes for valid ad item", () => {
    const queueId = "e2e-valid-ad";
    const queueDir = path.join(PROJECT_ROOT, "pipeline-input/queue", queueId);
    fs.mkdirSync(queueDir, { recursive: true });
    fs.writeFileSync(path.join(queueDir, "script.txt"), "test script for ad", "utf-8");
    fs.writeFileSync(path.join(queueDir, "caption.txt"), "test caption for ad", "utf-8");
    fs.writeFileSync(path.join(queueDir, "meta.json"), JSON.stringify({
      isAd: true,
      category: "code-editor",
      tool: "VS Code",
      feature: "New Copilot",
      hashtags: ["#VSCode", "#Copilot"],
    }, null, 2), "utf-8");

    const result = spawnSync("node", ["scripts/render.mjs", "--only", queueId, "--dry-run"], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, GEMINI_API_KEY: "test-key" },
      stdio: "pipe",
      timeout: 10000,
      encoding: "utf-8",
    });

    // Should at least parse meta.json without error (TTS will fail since no API key, but that's after readItem)
    // The key assertion: we do NOT get "Unknown ad category" error
    assert.ok(
      !result.stderr.includes("Unknown ad category"),
      `should not fail on category validation, got: ${result.stderr || result.stdout}`
    );

    fs.rmSync(queueDir, { recursive: true, force: true });
  });

  it("non-ad item is unaffected by meta.json changes", () => {
    const queueId = "e2e-non-ad";
    const queueDir = path.join(PROJECT_ROOT, "pipeline-input/queue", queueId);
    fs.mkdirSync(queueDir, { recursive: true });
    fs.writeFileSync(path.join(queueDir, "script.txt"), "normal item", "utf-8");
    fs.writeFileSync(path.join(queueDir, "caption.txt"), "normal caption", "utf-8");

    const result = spawnSync("node", ["scripts/render.mjs", "--only", queueId, "--dry-run"], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, GEMINI_API_KEY: "test-key" },
      stdio: "pipe",
      timeout: 10000,
      encoding: "utf-8",
    });

    // Non-ad items without meta.json should reach TTS stage (but fail on API key)
    assert.ok(
      !result.stderr.includes("isAd") && !result.stderr.includes("meta.json"),
      `non-ad path should not reference ad code, got: ${result.stderr || result.stdout}`
    );

    fs.rmSync(queueDir, { recursive: true, force: true });
  });

  it("approve with > 8 hashtags returns 400", async () => {
    const dateStr = "e2e-too-many-tags";
    const findingDir = path.join(PROJECT_ROOT, "pipeline-input/research", dateStr);
    fs.mkdirSync(findingDir, { recursive: true });
    fs.writeFileSync(path.join(findingDir, "finding.json"), JSON.stringify({
      status: "pending", tool: "T", feature: "F",
      category: "chat", sourceUrl: "", hashtags: [],
      generatedAt: new Date().toISOString(),
    }, null, 2), "utf-8");
    fs.writeFileSync(path.join(findingDir, "script.txt"), "x", "utf-8");
    fs.writeFileSync(path.join(findingDir, "caption.txt"), "x", "utf-8");

    const res = await fetch("POST", `/api/research/${dateStr}/approve`, {
      script: "x", caption: "x", category: "chat",
      hashtags: ["#a","#b","#c","#d","#e","#f","#g","#h","#i"],
    });
    assert.strictEqual(res.status, 400);
    const data = JSON.parse(res.data);
    assert.ok(data.error.includes("8"));

    fs.rmSync(findingDir, { recursive: true, force: true });
  });

  it("approve with caption > 2200 chars returns 400", async () => {
    const dateStr = "e2e-long-caption";
    const findingDir = path.join(PROJECT_ROOT, "pipeline-input/research", dateStr);
    fs.mkdirSync(findingDir, { recursive: true });
    fs.writeFileSync(path.join(findingDir, "finding.json"), JSON.stringify({
      status: "pending", tool: "T", feature: "F",
      category: "chat", sourceUrl: "", hashtags: [],
      generatedAt: new Date().toISOString(),
    }, null, 2), "utf-8");
    fs.writeFileSync(path.join(findingDir, "script.txt"), "x", "utf-8");
    fs.writeFileSync(path.join(findingDir, "caption.txt"), "x", "utf-8");

    const longCaption = "x".repeat(2201);
    const res = await fetch("POST", `/api/research/${dateStr}/approve`, {
      script: "x", caption: longCaption, category: "chat", hashtags: [],
    });
    assert.strictEqual(res.status, 400);
    const data = JSON.parse(res.data);
    assert.ok(data.error.includes("2,200"));

    fs.rmSync(findingDir, { recursive: true, force: true });
  });
});
