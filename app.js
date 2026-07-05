/* global fetch, EventSource */

const API = "";

let currentRunId = null;

// ── helpers ──
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

function toast(msg, type = "") {
  const el = $("#toast");
  el.textContent = msg;
  el.className = type;
  el.classList.remove("hidden");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.add("hidden"), 3000);
}

function showProgress(id) {
  const p = $("#progress");
  p.classList.remove("hidden");
  $("#progressTitle").textContent = `Run ${id}`;
  $("#progressFill").style.width = "0%";
  $("#progressLog").innerHTML = "";
  currentRunId = id;
}

function hideProgress() {
  $("#progress").classList.add("hidden");
  currentRunId = null;
}

function addProgressLine(evt) {
  const log = $("#progressLog");
  const line = document.createElement("div");
  line.className = "line";
  const ts = document.createElement("span");
  ts.className = "ts";
  ts.textContent = new Date(evt.ts).toLocaleTimeString();
  line.appendChild(ts);
  const msg = document.createElement("span");
  msg.className = "msg" + (evt.status === "done" ? " done" : evt.status === "error" ? " error" : "");
  msg.textContent = evt.stage + (evt.detail ? ` (${evt.detail})` : "");
  line.appendChild(msg);
  log.appendChild(line);
  log.scrollTop = log.scrollHeight;
}

function updateProgressBar(events) {
  const done = events.filter(e => e.status === "done" || e.status === "error").length;
  const total = events.length;
  if (total > 1) {
    const pct = Math.round((done / total) * 100);
    $("#progressFill").style.width = Math.min(pct, 100) + "%";
    $("#progressCount").textContent = `${done}/${total}`;
  }
}

// ── SSE ──
function subscribeRun(runId) {
  showProgress(runId);
  const es = new EventSource(`${API}/api/runs/${runId}/events`);
  es.onmessage = (e) => {
    const evt = JSON.parse(e.data);
    if (evt.stage === "expired") {
      es.close();
      toast("Run expired (buffer cleared after 5 min)", "error");
      hideProgress();
      return;
    }
    if (evt.type === "connected") return;
    addProgressLine(evt);
    if (!es._events) es._events = [];
    es._events.push(evt);
    updateProgressBar(es._events);
    if (evt.stage === "done" && evt.status === "done") {
      es.close();
      setTimeout(() => { hideProgress(); loadAll(); }, 1500);
    }
    if (evt.status === "error" && evt.stage === "failed") {
      es.close();
      setTimeout(() => { hideProgress(); loadAll(); }, 3000);
    }
  };
  es.onerror = () => {
    toast("SSE connection lost", "error");
    es.close();
  };
}

// ── API calls ──
async function startRender(id = null) {
  const body = id ? { id } : {};
  try {
    const res = await fetch(`${API}/api/render`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json();
    if (data.runId) subscribeRun(data.runId);
    else toast("Failed to start render", "error");
  } catch {
    toast("Failed to start render", "error");
  }
}

async function addQueueItem(id, script, caption) {
  try {
    const res = await fetch(`${API}/api/queue`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, script, caption }) });
    const data = await res.json();
    if (data.ok) { toast(`Added ${id}`, "success"); loadQueue(); }
    else toast(data.error || "Failed to add", "error");
  } catch {
    toast("Failed to add item", "error");
  }
}

async function deleteQueueItem(id) {
  try {
    const res = await fetch(`${API}/api/queue/${id}`, { method: "DELETE" });
    const data = await res.json();
    if (data.ok) { toast(`Deleted ${id}`, "success"); loadQueue(); }
    else toast(data.error || "Cannot delete", "error");
  } catch {
    toast("Failed to delete", "error");
  }
}

async function markPosted(date, id) {
  try {
    const res = await fetch(`${API}/api/log/${date}/${id}/posted`, { method: "POST" });
    const data = await res.json();
    if (data.ok) { toast(`Marked ${id} as posted`, "success"); loadOutputs(); }
    else toast(data.error || "Failed", "error");
  } catch {
    toast("Failed to mark posted", "error");
  }
}

async function clearWork() {
  try {
    await fetch(`${API}/api/scratch/clear`, { method: "POST" });
    toast("Work dirs cleared", "success");
    loadAll();
  } catch {
    toast("Failed to clear", "error");
  }
}

async function approveResearch(date) {
  const card = document.getElementById(`rc-${date}`);
  if (!card) return;
  const script = card.querySelector(".rs-script").value;
  const caption = card.querySelector(".rs-caption").value;
  const category = card.querySelector(".rs-category").value;
  const hashtags = card.querySelector(".rs-hashtags").value.split(",").map(s => s.trim()).filter(Boolean);
  try {
    const res = await fetch(`${API}/api/research/${date}/approve`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script, caption, category, hashtags }),
    });
    const data = await res.json();
    if (data.ok) { toast(`Approved → ${data.queueId}`, "success"); loadResearch(); }
    else toast(data.error || "Approve failed", "error");
  } catch {
    toast("Approve request failed", "error");
  }
}

async function rejectResearch(date) {
  try {
    const res = await fetch(`${API}/api/research/${date}/reject`, { method: "POST" });
    const data = await res.json();
    if (data.ok) { toast("Rejected", "success"); loadResearch(); }
    else toast(data.error || "Reject failed", "error");
  } catch {
    toast("Reject request failed", "error");
  }
}

// ── loaders ──
async function loadResearch() {
  const el = $("#researchList");
  const subtitle = $("#researchLastRun");
  try {
    const res = await fetch(`${API}/api/research`);
    const data = await res.json();
    const findings = data.findings || [];
    const lastRun = data.lastRun;
    subtitle.textContent = lastRun ? `last run: ${lastRun.date} (${lastRun.status})` : "";
    if (!findings.length) { el.innerHTML = '<p class="empty">No pending research findings.</p>'; return; }
    el.innerHTML = findings.map(f => {
      const isNeedsManual = f.status === "needs-manual-script";
      return `<div class="research-card" id="rc-${f.date}">
        <div class="header">
          <span class="tool">${escapeHtml(f.tool)}</span>
          <span class="badge ${f.category}${isNeedsManual ? ' needs-manual' : ''}">${isNeedsManual ? 'needs manual' : f.category}</span>
        </div>
        <div class="feature">${escapeHtml(f.feature)} ${f.sourceUrl ? `· <a href="${escapeHtml(f.sourceUrl)}" target="_blank">source</a>` : ""}</div>
        <label>Script (Telugu)
          <textarea class="rs-script" rows="3">${escapeHtml(f.scriptText)}</textarea>
        </label>
        <label>Caption
          <textarea class="rs-caption" rows="2">${escapeHtml(f.captionText)}</textarea>
        </label>
        <div style="display:flex;gap:8px">
          <label style="flex:1">Category
            <select class="rs-category">
              <option value="code-editor" ${f.category === "code-editor" ? "selected" : ""}>Code Editor</option>
              <option value="canvas" ${f.category === "canvas" ? "selected" : ""}>Canvas</option>
              <option value="chat" ${f.category === "chat" ? "selected" : ""}>Chat</option>
            </select>
          </label>
          <label style="flex:2">Hashtags (comma-sep, max 8)
            <input class="rs-hashtags" value="${(f.hashtags || []).join(", ")}">
          </label>
        </div>
        <div class="card-actions">
          <button class="btn btn-sm btn-ghost" onclick="rejectResearch('${f.date}')">Reject</button>
          <button class="btn btn-sm btn-primary" onclick="approveResearch('${f.date}')">Approve & Queue</button>
        </div>
      </div>`;
    }).join("");
  } catch { el.innerHTML = '<p class="empty">Error loading research.</p>'; }
}

async function loadQueue() {
  const el = $("#queueList");
  try {
    const res = await fetch(`${API}/api/queue`);
    const items = await res.json();
    if (!items.length) { el.innerHTML = '<p class="empty">No items in queue.</p>'; return; }
    el.innerHTML = items.map(i => {
      const status = i.hasScript && i.hasCaption ? "ready" : "missing";
      const label = status === "ready" ? "ready" : "missing files";
      const icon = status === "ready" ? "▶" : "✗";
      return `<div class="queue-item">
        <span><strong>${escapeHtml(i.id)}</strong> <span class="badge ${status}">${label}</span></span>
        <div class="actions">
          <button class="btn btn-sm btn-primary" onclick="startRender('${i.id}')" title="Render this item">${icon}</button>
          <button class="btn btn-sm btn-ghost btn-icon" onclick="deleteQueueItem('${i.id}')" title="Delete">✕</button>
        </div>
      </div>`;
    }).join("");
  } catch { el.innerHTML = '<p class="empty">Error loading queue.</p>'; }
}

async function loadOutputs() {
  const el = $("#outputList");
  try {
    const res = await fetch(`${API}/api/log`);
    const log = await res.json();
    const latest = {};
    for (const r of log) latest[r.id] = r;
    const items = Object.values(latest).filter(r => r.status === "rendered" || r.status === "posted-manual");
    if (!items.length) { el.innerHTML = '<p class="empty">No renders yet.</p>'; return; }
    el.innerHTML = items.reverse().map(r => {
      const mp4Url = r.mp4Path ? `${API}/api/reels/${r.mp4Path}` : null;
      const txtUrl = r.sidecarPath ? `${API}/api/reels/${r.sidecarPath}` : null;
      const posted = r.status === "posted-manual";
      return `<div class="output-item">
        <div class="thumb"></div>
        <div class="info">
          <div class="title">${escapeHtml(r.topic || r.id)}</div>
          <div class="meta">${r.id} · ${r.theme} · ${r.durationSec ? r.durationSec.toFixed(1) + "s" : ""} · ${r.date}${posted ? ' · <span style="color:var(--green)">posted</span>' : ""}</div>
        </div>
        ${mp4Url ? `<div class="actions">
          <a href="${mp4Url}" target="_blank" class="btn btn-sm btn-secondary" title="Watch">▶</a>
          ${!posted ? `<button class="btn btn-sm btn-ghost" onclick="markPosted('${r.date}','${r.id}')" title="Mark as posted">✓</button>` : ""}
        </div>` : ""}
      </div>`;
    }).join("");
  } catch { el.innerHTML = '<p class="empty">Error loading outputs.</p>'; }
}

function escapeHtml(s) {
  if (!s) return "";
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function loadAll() { loadResearch(); loadQueue(); loadOutputs(); }

// ── modal ──
const modal = $("#addModal");
$("#btnAdd").onclick = () => {
  $("#newId").value = "";
  $("#newScript").value = "";
  $("#newCaption").value = "";
  modal.classList.remove("hidden");
  $("#newId").focus();
};
$("#btnCancel").onclick = () => modal.classList.add("hidden");
$(".modal-backdrop").onclick = () => modal.classList.add("hidden");
$("#btnSave").onclick = () => {
  const id = $("#newId").value.trim();
  const script = $("#newScript").value.trim();
  const caption = $("#newCaption").value.trim();
  if (!id) { toast("ID is required", "error"); return; }
  if (!/^[\w-]+$/.test(id)) { toast("ID: letters, numbers, hyphens only", "error"); return; }
  addQueueItem(id, script, caption);
  modal.classList.add("hidden");
};

// ── init ──
$("#btnRender").onclick = () => startRender();
$("#btnClear").onclick = clearWork;

loadAll();
setInterval(loadQueue, 10000);
setInterval(loadResearch, 30000);
