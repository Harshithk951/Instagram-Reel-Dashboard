import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

const SERVER_SCRIPT = path.resolve(import.meta.dirname, "../scripts/server.mjs");
const PORT = 19623; // deterministic, unlikely to conflict
const BASE = `http://127.0.0.1:${PORT}`;

let server;

function fetch(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, BASE);
    const opts = { method, hostname: u.hostname, port: u.port, path: u.pathname + u.search };
    if (body) {
      opts.headers = { "Content-Type": "application/json" };
    }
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

describe("server integration", () => {
  before(async () => {
    server = spawn("node", [SERVER_SCRIPT], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: "pipe",
    });
    // Wait for server to start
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

  it("GET /api/queue returns 200 with array", async () => {
    const res = await fetch("GET", "/api/queue");
    assert.strictEqual(res.status, 200);
    const data = JSON.parse(res.data);
    assert.ok(Array.isArray(data));
  });

  it("POST /api/queue creates item", async () => {
    const res = await fetch("POST", "/api/queue", { id: "test-001", script: "hello", caption: "world" });
    assert.strictEqual(res.status, 200);
    // Verify on disk
    const dir = path.resolve(import.meta.dirname, "../pipeline-input/queue/test-001");
    assert.ok(fs.existsSync(path.join(dir, "script.txt")));
    assert.strictEqual(fs.readFileSync(path.join(dir, "script.txt"), "utf-8"), "hello");
    // Cleanup
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("GET /api/stats returns stats object", async () => {
    const res = await fetch("GET", "/api/stats");
    assert.strictEqual(res.status, 200);
    const data = JSON.parse(res.data);
    assert.ok("total" in data);
    assert.ok("queueSize" in data);
  });

  it("GET /api/log returns array", async () => {
    const res = await fetch("GET", "/api/log");
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(JSON.parse(res.data)));
  });

  it("SSE unknown runId sends expired sentinel", async () => {
    const res = await fetch("GET", "/api/runs/nonexistent/events");
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.includes("expired"));
  });

  it("POST /api/render spawns a run and returns runId", async () => {
    const res = await fetch("POST", "/api/render", { id: "000-fixture" });
    assert.strictEqual(res.status, 200);
    const data = JSON.parse(res.data);
    assert.ok(data.runId);
    assert.ok(typeof data.runId === "string");
  });

  it("DELETE /api/queue on rendered item returns 409", async () => {
    const res = await fetch("DELETE", "/api/queue/000-fixture");
    assert.strictEqual(res.status, 409);
  });
});
