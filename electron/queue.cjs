const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const DEFAULT_QUEUE = require("../shared/queueDefaults.json");

const ACTIONS = new Set(["workflow", "command", "notify", "panel"]);
const PANELS = new Set(["chat", "terminal", "workflow", "cron", "queue", "hermes", "telegram", "neural", "vitals", "gesture"]);
const STATUSES = new Set(["queued", "running", "completed", "failed", "cancelled"]);
const MAX_ITEMS = 100;
const MAX_OUTPUT = 20000;

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
}

function clone(value) {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

function text(value, fallback = "", max = 200) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed.slice(0, max) : fallback;
}

function number(value, fallback, min, max) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : fallback;
}

function killChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      process.kill(-child.pid, "SIGTERM");
    }
  } catch {
    try { child.kill("SIGTERM"); } catch { /* already gone */ }
  }
}

function resolveCwd(value, fallback) {
  const candidates = [value, fallback, os.homedir()];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    try {
      const resolved = path.resolve(candidate);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) return resolved;
    } catch { /* try next */ }
  }
  return os.homedir();
}

function runShell(command, cwdValue, timeout, control) {
  const cwd = resolveCwd(cwdValue, control.fallbackCwd);
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, {
        shell: true,
        cwd,
        windowsHide: true,
        detached: process.platform !== "win32",
      });
    } catch (error) {
      reject(error);
      return;
    }
    control.child = child;
    let output = "";
    let done = false;
    let timer = null;

    const append = (chunk) => { output = (output + chunk.toString()).slice(-MAX_OUTPUT); };
    const finish = (error, value) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (control.child === child) control.child = null;
      if (error) reject(error);
      else resolve(value);
    };

    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("error", (error) => finish(error));
    child.on("close", (code) => {
      const result = `${output.trim()}${output.trim() ? "\n" : ""}[exit ${code}]`;
      if (code === 0) finish(null, result);
      else finish(new Error(`${result}\nCommand exited with code ${code}`), result);
    });
    timer = setTimeout(() => {
      killChild(child);
      finish(new Error(`Command timed out after ${timeout} ms`));
    }, timeout);
  });
}

class QueueManager {
  constructor({ filePath, log, send, runWorkflow, fallbackCwd } = {}) {
    this.filePath = filePath;
    this.log = log || (() => {});
    this.send = send || (() => {});
    this.runWorkflow = runWorkflow || (() => Promise.resolve({ ok: false, error: "Workflow runner unavailable" }));
    this.fallbackCwd = fallbackCwd || (() => os.homedir());
    this.active = new Map();
    this.data = this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return {
        config: this.normalizeConfig(parsed.config),
        items: Array.isArray(parsed.items)
          ? parsed.items.map((item) => this.normalizeItem(item, item))
          : [],
      };
    } catch {
      return {
        config: this.normalizeConfig(DEFAULT_QUEUE.config),
        items: [],
      };
    }
  }

  normalizeConfig(value) {
    const source = value && typeof value === "object" ? value : {};
    return {
      paused: Boolean(source.paused),
      concurrency: number(source.concurrency, 1, 1, 4),
      maxAttempts: number(source.maxAttempts, 2, 1, 5),
    };
  }

  normalizeItem(value, existing = {}) {
    const source = value && typeof value === "object" ? value : {};
    const status = STATUSES.has(source.status) ? source.status : "queued";
    const action = ACTIONS.has(source.action) ? source.action : "notify";
    const item = {
      id: text(source.id, existing.id || uid("item"), 80),
      name: text(source.name, existing.name || "Untitled task", 80) || "Untitled task",
      description: text(source.description, "", 200),
      action,
      priority: number(source.priority, existing.priority || 3, 1, 5),
      maxAttempts: number(source.maxAttempts, existing.maxAttempts || this.data?.config?.maxAttempts || 2, 1, 5),
      attempts: number(source.attempts, 0, 0, 20),
      workflowId: text(source.workflowId, "", 80),
      command: text(source.command, "", 2000),
      cwd: text(source.cwd, "", 500),
      timeout: number(source.timeout, 10000, 500, 120000),
      message: text(source.message, "", 300),
      panel: PANELS.has(source.panel) ? source.panel : "queue",
      status: status === "running" ? "queued" : status,
      createdAt: source.createdAt || existing.createdAt || Date.now(),
      startedAt: source.startedAt || null,
      finishedAt: source.finishedAt || null,
      output: text(source.output, "", MAX_OUTPUT),
      error: text(source.error, "", MAX_OUTPUT),
    };
    if (item.status === "queued") {
      item.attempts = 0;
      item.startedAt = null;
      item.finishedAt = null;
    }
    return item;
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    } catch (error) {
      this.log("Queue save failed:", error.message);
    }
  }

  snapshot() {
    const items = clone(this.data.items);
    const stats = {
      queued: items.filter((item) => item.status === "queued").length,
      running: items.filter((item) => item.status === "running").length,
      completed: items.filter((item) => item.status === "completed").length,
      failed: items.filter((item) => item.status === "failed").length,
      total: items.length,
    };
    return { ok: true, config: clone(this.data.config), items, stats };
  }

  emit() {
    this.send("queue:update", this.snapshot());
  }

  list() {
    return this.snapshot();
  }

  validateItem(item) {
    if (!item.name.trim()) return "Give the task a name first";
    if (item.action === "workflow" && !item.workflowId) return "Select a workflow to trigger";
    if (item.action === "command" && !item.command) return "Enter a shell command";
    if (item.action === "notify" && !item.message) return "Enter a notification message";
    return null;
  }

  find(id) {
    return this.data.items.find((item) => item.id === id);
  }

  add(payload) {
    if (this.data.items.length >= MAX_ITEMS) return { ok: false, error: `Maximum ${MAX_ITEMS} tasks reached` };
    const item = this.normalizeItem({ ...(payload || {}), status: "queued" });
    const validationError = this.validateItem(item);
    if (validationError) return { ok: false, error: validationError };
    this.data.items.push(item);
    this.save();
    this.emit();
    this.kick();
    return { ok: true, item: clone(item) };
  }

  update(id, payload) {
    const item = this.find(id);
    if (!item) return { ok: false, error: "Task not found" };
    if (item.status === "running") return { ok: false, error: "Stop the task before editing it" };
    if (item.status === "completed") return { ok: false, error: "Completed tasks cannot be edited" };
    const updated = this.normalizeItem({ ...(payload || {}), id, status: "queued" }, item);
    const validationError = this.validateItem(updated);
    if (validationError) return { ok: false, error: validationError };
    updated.createdAt = Date.now();
    const index = this.data.items.indexOf(item);
    this.data.items[index] = updated;
    this.save();
    this.emit();
    this.kick();
    return { ok: true, item: clone(updated) };
  }

  remove(id) {
    const item = this.find(id);
    if (!item) return { ok: false, error: "Task not found" };
    if (item.status === "running") this.cancel(id);
    this.data.items = this.data.items.filter((entry) => entry.id !== id);
    this.save();
    this.emit();
    this.kick();
    return { ok: true };
  }

  move(id, direction) {
    const index = this.data.items.findIndex((item) => item.id === id);
    if (index === -1) return { ok: false, error: "Task not found" };
    const target = index + (direction < 0 ? -1 : 1);
    if (target < 0 || target >= this.data.items.length) return { ok: false, error: "Task is already at the edge" };
    if (this.data.items[index].status !== "queued" || this.data.items[target].status !== "queued") {
      return { ok: false, error: "Only queued tasks can be reordered" };
    }
    [this.data.items[index], this.data.items[target]] = [this.data.items[target], this.data.items[index]];
    this.save();
    this.emit();
    return { ok: true };
  }

  requeue(id) {
    const item = this.find(id);
    if (!item) return { ok: false, error: "Task not found" };
    if (item.status === "running") return { ok: false, error: "Task is already running" };
    item.status = "queued";
    item.attempts = 0;
    item.createdAt = Date.now();
    item.startedAt = null;
    item.finishedAt = null;
    item.output = "";
    item.error = null;
    this.save();
    this.emit();
    this.kick();
    return { ok: true };
  }

  cancel(id) {
    const item = this.find(id);
    if (!item) return { ok: false, error: "Task not found" };
    if (item.status !== "running" && item.status !== "queued") return { ok: false, error: "Task is not active" };
    const control = this.active.get(id);
    if (control) {
      control.aborted = true;
      if (control.child) killChild(control.child);
      this.active.delete(id);
    }
    item.status = "cancelled";
    item.finishedAt = Date.now();
    item.output = control ? "Cancelled by operator" : "Cancelled before start";
    this.save();
    this.emit();
    this.kick();
    return { ok: true };
  }

  shutdown() {
    for (const control of this.active.values()) {
      control.aborted = true;
      if (control.child) killChild(control.child);
    }
  }

  pause(paused) {
    this.data.config.paused = paused === undefined ? !this.data.config.paused : Boolean(paused);
    this.save();
    this.emit();
    if (!this.data.config.paused) this.kick();
    return { ok: true, paused: this.data.config.paused };
  }

  configure(payload) {
    const source = payload && typeof payload === "object" ? payload : {};
    if (source.concurrency !== undefined) {
      this.data.config.concurrency = number(source.concurrency, this.data.config.concurrency, 1, 4);
    }
    if (source.maxAttempts !== undefined) {
      this.data.config.maxAttempts = number(source.maxAttempts, this.data.config.maxAttempts, 1, 5);
    }
    if (source.paused !== undefined) this.data.config.paused = Boolean(source.paused);
    this.save();
    this.emit();
    this.kick();
    return { ok: true, config: clone(this.data.config) };
  }

  clearCompleted() {
    this.data.items = this.data.items.filter((item) => item.status !== "completed" && item.status !== "cancelled");
    this.save();
    this.emit();
    return { ok: true };
  }

  clearAll() {
    this.data.items = this.data.items.filter((item) => item.status === "running");
    this.save();
    this.emit();
    return { ok: true };
  }

  kick() {
    if (this.data.config.paused) return;
    const slots = this.data.config.concurrency - this.active.size;
    if (slots <= 0) return;
    const indexes = new Map(this.data.items.map((item, index) => [item.id, index]));
    const next = this.data.items
      .filter((item) => item.status === "queued")
      .sort((a, b) => b.priority - a.priority || (indexes.get(a.id) || 0) - (indexes.get(b.id) || 0))
      .slice(0, slots);
    for (const item of next) this.start(item);
  }

  start(item) {
    if (item.status !== "queued" || this.active.has(item.id)) return;
    item.status = "running";
    item.attempts += 1;
    item.startedAt = Date.now();
    item.finishedAt = null;
    item.output = "";
    item.error = null;
    const control = { itemId: item.id, aborted: false, child: null, fallbackCwd: this.fallbackCwd?.() };
    this.active.set(item.id, control);
    this.save();
    this.emit();
    void this.execute(item, control);
  }

  async execute(item, control) {
    let output = "";
    let error = null;
    let status = "completed";
    try {
      if (control.aborted) throw new Error("Cancelled");
      if (item.action === "notify") {
        output = item.message;
        this.send("queue:action", { type: "toast", message: item.message, task: item.name });
      } else if (item.action === "panel") {
        output = `Focused ${item.panel}`;
        this.send("queue:action", { type: "panel", panel: item.panel });
      } else if (item.action === "command") {
        output = await runShell(item.command, item.cwd, item.timeout, control);
      } else if (item.action === "workflow") {
        const result = await this.runWorkflow(item.workflowId);
        if (!result || result.ok === false) throw new Error(result?.error || "Workflow could not be started");
        output = `Workflow started: ${result.run?.name || item.workflowId}${result.run?.id ? ` (${result.run.id})` : ""}`;
      }
    } catch (executionError) {
      error = executionError.message || "Task failed";
      output = error;
      if (!control.aborted && item.attempts < item.maxAttempts) {
        status = "queued";
        output = `Attempt ${item.attempts} failed: ${error}\nRetrying…`;
        error = null;
      } else {
        status = control.aborted ? "cancelled" : "failed";
      }
    } finally {
      if (this.active.get(item.id) === control) this.active.delete(item.id);
      const stored = this.find(item.id);
      if (stored) {
        stored.status = status;
        stored.output = output;
        stored.error = error;
        if (status === "queued") {
          stored.startedAt = null;
          stored.finishedAt = null;
        } else {
          stored.finishedAt = Date.now();
        }
      }
      this.save();
      this.emit();
      this.kick();
    }
  }
}

module.exports = { QueueManager, ACTIONS: [...ACTIONS], PANELS: [...PANELS] };
