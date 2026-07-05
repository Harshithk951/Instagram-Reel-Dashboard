import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const DIR = path.resolve(import.meta.dirname);
const ROOT = path.resolve(DIR, "..");
const QUEUE_DIR = path.join(ROOT, "pipeline-input/queue");
const OUTPUT_DIR = process.env.PIPELINE_OUTPUT_DIR || path.join(ROOT, "pipeline-output");
const WORK_DIR = path.join(ROOT, "pipeline-work");
const PORT = parseInt(process.env.PORT || "5178", 10);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".mp4": "video/mp4",
  ".txt": "text/plain; charset=utf-8",
  ".wav": "audio/wav",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

// ── SSE run buffers ──────────────────────────────────────────────────────────
const runs = new Map(); // runId → { events[], subscribers[], timer }

function addEvent(runId, event) {
  if (!runs.has(runId)) return;
  const run = runs.get(runId);
  run.events.push(event);
  for (const sub of run.subscribers) {
    sub.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  // Terminal event → start expiry timer
  if (event.status === "error" || (event.stage === "done" && event.status === "done")) {
    clearTimeout(run.timer);
    run.timer = setTimeout(() => {
      runs.delete(runId);
    }, 300000); // 5 min
  }
}

function createRun() {
  const runId = randomUUID().slice(0, 8);
  runs.set(runId, { events: [], subscribers: [], timer: null });
  return runId;
}

// ── helpers ──────────────────────────────────────────────────────────────────
function safeId(v) { return /^[\w-]+$/.test(v); }

function json(res, data, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function filePath(urlPath) {
  // Strip query string
  const p = urlPath.split("?")[0];
  if (p === "/") return path.join(ROOT, "index.html");
  // Static assets
  const resolved = path.join(ROOT, p);
  if (resolved.startsWith(ROOT)) return resolved;
  return null;
}

function listQueue() {
  let entries;
  try { entries = fs.readdirSync(QUEUE_DIR, { withFileTypes: true }); } catch { return []; }
  return entries.filter(e => e.isDirectory()).map(e => ({
    id: e.name,
    hasScript: fs.existsSync(path.join(QUEUE_DIR, e.name, "script.txt")),
    hasCaption: fs.existsSync(path.join(QUEUE_DIR, e.name, "caption.txt")),
  })).sort((a, b) => a.id.localeCompare(b.id));
}

function readLog() {
  const rows = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name === "log.jsonl") {
        for (const line of fs.readFileSync(full, "utf-8").split("\n").filter(Boolean)) {
          try { rows.push(JSON.parse(line)); } catch {}
        }
      }
    }
  };
  walk(OUTPUT_DIR);
  return rows;
}

function streamFile(res, filePath, rangeHeader) {
  const stat = fs.statSync(filePath);
  const mime = MIME[path.extname(filePath)] || "application/octet-stream";

  if (rangeHeader) {
    const matches = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    if (!matches) { res.writeHead(416); return res.end(); }
    const start = parseInt(matches[1], 10);
    const end = matches[2] ? parseInt(matches[2], 10) : stat.size - 1;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": mime,
    });
    const stream = fs.createReadStream(filePath, { start, end });
    stream.pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": stat.size,
      "Content-Type": mime,
      "Accept-Ranges": "bytes",
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

// ── route handler ────────────────────────────────────────────────────────────
async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const method = req.method;
  const parts = url.pathname.split("/").filter(Boolean);

  // CORS for localhost dev
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (method === "OPTIONS") { res.writeHead(204); return res.end(); }

  try {
    // ── Static files ──
    if (method === "GET" && url.pathname === "/") {
      return streamFile(res, path.join(ROOT, "index.html"));
    }

    // Static assets in /scripts/, /assets/, etc.
    if (method === "GET" && !url.pathname.startsWith("/api/")) {
      const fp = filePath(url.pathname);
      if (fp && fs.existsSync(fp) && !fp.includes(".env")) {
        return streamFile(res, fp, req.headers.range);
      }
      res.writeHead(404); return res.end("Not found");
    }

    // ── API: GET /api/queue ──
    if (method === "GET" && url.pathname === "/api/queue") {
      return json(res, listQueue());
    }

    // ── API: POST /api/queue ──
    if (method === "POST" && url.pathname === "/api/queue") {
      const body = await readBody(req);
      const { id, script, caption } = body;
      if (!id || !safeId(id)) return json(res, { error: "Invalid id" }, 400);
      const dir = path.join(QUEUE_DIR, id);
      if (fs.existsSync(dir)) return json(res, { error: "Item already exists" }, 409);
      fs.mkdirSync(dir, { recursive: true });
      if (script) fs.writeFileSync(path.join(dir, "script.txt"), script, "utf-8");
      if (caption) fs.writeFileSync(path.join(dir, "caption.txt"), caption, "utf-8");
      return json(res, { ok: true, id });
    }

    // ── API: DELETE /api/queue/:id ──
    if (method === "DELETE" && parts.length === 3 && parts[0] === "api" && parts[1] === "queue") {
      const id = parts[2];
      if (!safeId(id)) return json(res, { error: "Invalid id" }, 400);
      // Check if rendered in any log
      const log = readLog();
      if (log.some(r => r.id === id && (r.status === "rendered" || r.status === "posted-manual"))) {
        return json(res, { error: "Cannot remove — already rendered" }, 409);
      }
      const dir = path.join(QUEUE_DIR, id);
      if (!fs.existsSync(dir)) return json(res, { error: "Not found" }, 404);
      fs.rmSync(dir, { recursive: true, force: true });
      return json(res, { ok: true });
    }

    // ── API: POST /api/render ──
    if (method === "POST" && url.pathname === "/api/render") {
      const body = await readBody(req);
      const only = body?.id || null;
      if (only && !safeId(only)) return json(res, { error: "Invalid id" }, 400);
      const runId = createRun();
      const args = [path.join(DIR, "render.mjs")];
      if (only) args.push("--only", only);
      const child = spawn("node", args, {
        cwd: ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, RENDER_EVENTS: "jsonl" },
      });
      let buf = "";
      child.stdout.on("data", (chunk) => {
        buf += chunk.toString();
        const lines = buf.split("\n");
        buf = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const evt = JSON.parse(line);
            addEvent(runId, evt);
          } catch {
            // Non-JSON lines from render.mjs are ignored in jsonl mode
          }
        }
      });
      child.stderr.on("data", () => {}); // swallow stderr
      child.on("exit", (code) => {
        addEvent(runId, { ts: Date.now(), id: only || "batch", stage: "done", status: "done", detail: `exit ${code}` });
      });
      child.on("error", (err) => {
        addEvent(runId, { ts: Date.now(), id: only || "batch", stage: "failed", status: "error", detail: err.message });
      });
      return json(res, { runId });
    }

    // ── API: GET /api/runs/:runId/events (SSE) ──
    if (method === "GET" && parts.length === 4 && parts[0] === "api" && parts[1] === "runs" && parts[3] === "events") {
      // Note: parts = ["api","runs",runId,"events"]  (filter(Boolean) removed leading empty)
      const runId = parts[2];
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify({ ts: Date.now(), type: "connected", runId })}\n\n`);

      if (!runs.has(runId)) {
        // Unknown runId — send expired sentinel
        res.write(`data: ${JSON.stringify({ ts: Date.now(), stage: "expired", status: "error", detail: "run buffer expired" })}\n\n`);
        return res.end();
      }

      const run = runs.get(runId);
      // Replay buffered events
      for (const evt of run.events) {
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
      }
      // Add subscriber
      run.subscribers.push(res);
      req.on("close", () => {
        const idx = run.subscribers.indexOf(res);
        if (idx >= 0) run.subscribers.splice(idx, 1);
      });
      return;
    }

    // ── API: GET /api/log ──
    if (method === "GET" && url.pathname === "/api/log") {
      return json(res, readLog());
    }

    // ── API: GET /api/reels/:date/:id.mp4 ──
    if (method === "GET" && parts.length === 4 && parts[0] === "api" && parts[1] === "reels" && parts[3].endsWith(".mp4")) {
      const date = parts[2];
      const id = parts[3].slice(0, -4);
      if (!safeId(date) || !safeId(id)) return json(res, { error: "Invalid path" }, 400);
      const fp = path.join(OUTPUT_DIR, date, `${id}.mp4`);
      if (!fs.existsSync(fp)) return json(res, { error: "Not found" }, 404);
      return streamFile(res, fp, req.headers.range);
    }

    // ── API: GET /api/reels/:date/:id.txt ──
    if (method === "GET" && parts.length === 4 && parts[0] === "api" && parts[1] === "reels" && parts[3].endsWith(".txt")) {
      const date = parts[2];
      const id = parts[3].slice(0, -4);
      if (!safeId(date) || !safeId(id)) return json(res, { error: "Invalid path" }, 400);
      const fp = path.join(OUTPUT_DIR, date, `${id}.txt`);
      if (!fs.existsSync(fp)) return json(res, { error: "Not found" }, 404);
      return streamFile(res, fp);
    }

    // ── API: POST /api/log/:date/:id/posted ──
    if (method === "POST" && parts.length === 5 && parts[0] === "api" && parts[1] === "log" && parts[4] === "posted") {
      const date = parts[2];
      const id = parts[3];
      if (!safeId(date) || !safeId(id)) return json(res, { error: "Invalid path" }, 400);
      const logPath = path.join(OUTPUT_DIR, date, "log.jsonl");
      if (!fs.existsSync(logPath)) return json(res, { error: "No log for date" }, 404);
      // Read existing row for the id to copy fields
      const log = readLog();
      const existing = log.filter(r => r.id === id).pop();
      const row = {
        date, id,
        topic: existing?.topic || id,
        caption: existing?.caption || "",
        theme: existing?.theme || "minimal-mono",
        status: "posted-manual",
        durationSec: existing?.durationSec || 0,
        mp4Path: existing?.mp4Path || `${date}/${id}.mp4`,
        sidecarPath: existing?.sidecarPath || `${date}/${id}.txt`,
        postedAt: new Date().toISOString(),
      };
      fs.appendFileSync(logPath, JSON.stringify(row) + "\n", "utf-8");
      return json(res, { ok: true });
    }

    // ── API: POST /api/scratch/clear ──
    if (method === "POST" && url.pathname === "/api/scratch/clear") {
      let entries;
      try { entries = fs.readdirSync(WORK_DIR); } catch { return json(res, { ok: true }); }
      for (const e of entries) {
        fs.rmSync(path.join(WORK_DIR, e), { recursive: true, force: true });
      }
      return json(res, { ok: true });
    }

    // ── API: GET /api/stats ──
    if (method === "GET" && url.pathname === "/api/stats") {
      const log = readLog();
      const latest = log.filter(r => r.status === "rendered" || r.status === "posted-manual");
      const counts = {};
      for (const r of latest) counts[r.status] = (counts[r.status] || 0) + 1;
      // Compute disk usage
      let workBytes = 0, outputBytes = 0;
      const du = (dir) => { let s = 0; try { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) s += du(p); else s += fs.statSync(p).size; } } catch {} return s; };
      if (fs.existsSync(WORK_DIR)) workBytes = du(WORK_DIR);
      if (fs.existsSync(OUTPUT_DIR)) outputBytes = du(OUTPUT_DIR);
      return json(res, {
        total: latest.length,
        rendered: counts["rendered"] || 0,
        posted: counts["posted-manual"] || 0,
        queueSize: listQueue().length,
        disk: { workBytes, outputBytes },
        lastRender: latest.length > 0 ? latest[latest.length - 1] : null,
      });
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    console.error("Server error:", err);
    res.writeHead(500);
    res.end("Internal server error");
  }
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => data += chunk);
    req.on("end", () => {
      try { resolve(JSON.parse(data)); } catch { resolve({}); }
    });
  });
}

const server = http.createServer(handle);
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Dashboard → http://127.0.0.1:${PORT}`);
});
