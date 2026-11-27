const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const DEFAULT_JOBS = require("../shared/cronJobs.json");

const ACTIONS = new Set(["workflow", "command", "notify", "panel"]);
const PANELS = new Set(["chat", "terminal", "workflow", "cron", "queue", "hermes", "telegram", "neural", "vitals", "gesture"]);
const MAX_JOBS = 50;
const MAX_RUNS = 50;
const MAX_OUTPUT = 20000;
const TICK_MS = 15000;

const MONTH_NAMES = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const DAY_NAMES = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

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

function tokenValue(token, min, max, names, label) {
  const lower = String(token).toLowerCase();
  if (names && Object.prototype.hasOwnProperty.call(names, lower)) return names[lower];
  const value = Number(lower);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${label}: ${token}`);
  }
  return value;
}

function parseField(raw, min, max, names, label) {
  const values = new Set();
  for (const chunk of String(raw).split(",")) {
    if (!chunk) throw new Error(`Invalid ${label}: empty value`);
    const [range, stepRaw] = chunk.split("/");
    let step = 1;
    if (stepRaw !== undefined) {
      step = Number(stepRaw);
      if (!Number.isInteger(step) || step < 1) throw new Error(`Invalid ${label} step: ${stepRaw}`);
    }

    let start;
    let end;
    if (range === "*") {
      start = min;
      end = max;
    } else if (range.includes("-")) {
      const bounds = range.split("-");
      if (bounds.length !== 2) throw new Error(`Invalid ${label} range: ${range}`);
      start = tokenValue(bounds[0], min, max, names, label);
      end = tokenValue(bounds[1], min, max, names, label);
    } else {
      start = tokenValue(range, min, max, names, label);
      end = start;
    }
    if (start > end) throw new Error(`Invalid ${label} range: ${range}`);
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}

function parseCron(expression) {
  const fields = String(expression || "").trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error("Cron must have 5 fields: minute hour day month weekday");
  }
  const dowValues = parseField(fields[4], 0, 7, DAY_NAMES, "weekday");
  const dow = new Set([...dowValues].map((value) => (value === 7 ? 0 : value)));
  return {
    source: fields.join(" "),
    minute: parseField(fields[0], 0, 59, null, "minute"),
    hour: parseField(fields[1], 0, 23, null, "hour"),
    dom: parseField(fields[2], 1, 31, null, "day"),
    month: parseField(fields[3], 1, 12, MONTH_NAMES, "month"),
    dow,
    domRestricted: fields[2] !== "*",
    dowRestricted: fields[4] !== "*",
  };
}

function matchesDate(parsed, date) {
  if (!parsed.minute.has(date.getMinutes())) return false;
  if (!parsed.hour.has(date.getHours())) return false;
  if (!parsed.month.has(date.getMonth() + 1)) return false;
  const domMatch = parsed.dom.has(date.getDate());
  const dowMatch = parsed.dow.has(date.getDay());
  const dayMatch = parsed.domRestricted && parsed.dowRestricted
    ? domMatch || dowMatch
    : domMatch && dowMatch;
  return dayMatch;
}

function nextRuns(expression, count = 5, from = new Date()) {
  const parsed = typeof expression === "string" ? parseCron(expression) : expression;
  const results = [];
  const cursor = new Date(from);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  const limit = cursor.getTime() + 366 * 2 * 24 * 60 * 60 * 1000;
  while (results.length < count && cursor.getTime() <= limit) {
    if (matchesDate(parsed, cursor)) results.push(cursor.getTime());
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return results;
}

function describeCron(expression) {
  const raw = String(expression || "").trim().replace(/\s+/g, " ");
  const common = {
    "* * * * *": "Every minute",
    "*/5 * * * *": "Every 5 minutes",
    "*/10 * * * *": "Every 10 minutes",
    "*/15 * * * *": "Every 15 minutes",
    "*/30 * * * *": "Every 30 minutes",
    "0 * * * *": "Every hour",
    "0 0 * * *": "Daily at midnight",
    "0 6 * * *": "Daily at 06:00",
    "0 9 * * *": "Daily at 09:00",
    "0 18 * * *": "Daily at 18:00",
    "0 9 * * 1-5": "Weekdays at 09:00",
    "0 18 * * 5": "Fridays at 18:00",
    "0 0 * * 0": "Sundays at midnight",
  };
  if (common[raw]) return common[raw];
  const everyMinutes = raw.match(/^\*\/(\d+) \* \* \* \*$/);
  if (everyMinutes) return `Every ${everyMinutes[1]} minutes`;
  const hourly = raw.match(/^(\d+) \* \* \* \*$/);
  if (hourly) return `Hourly at :${String(hourly[1]).padStart(2, "0")}`;
  const daily = raw.match(/^(\d+) (\d+) \* \* \*$/);
  if (daily) return `Daily at ${String(daily[2]).padStart(2, "0")}:${String(daily[1]).padStart(2, "0")}`;
  return `Custom · ${raw || "no schedule"}`;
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

class CronManager {
  constructor({ filePath, log, send, runWorkflow } = {}) {
    this.filePath = filePath;
    this.log = log || (() => {});
    this.send = send || (() => {});
    this.runWorkflow = runWorkflow || (() => Promise.resolve({ ok: false, error: "Workflow runner unavailable" }));
    this.running = new Map();
    this.timer = null;
    this.data = this.load();
    this.refreshNextRuns();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return {
        jobs: Array.isArray(parsed.jobs)
          ? parsed.jobs.map((item) => this.normalizeJob(item, item))
          : clone(DEFAULT_JOBS).map((item) => this.normalizeJob(item, item)),
        runs: Array.isArray(parsed.runs) ? parsed.runs.slice(0, MAX_RUNS) : [],
      };
    } catch {
      return {
        jobs: clone(DEFAULT_JOBS).map((item) => this.normalizeJob(item, item)),
        runs: [],
      };
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    } catch (error) {
      this.log("Cron save failed:", error.message);
    }
  }

  refreshNextRuns() {
    for (const job of this.data.jobs) {
      if (!job.enabled || !job.valid) {
        job.nextRunAt = null;
        continue;
      }
      try {
        job.nextRunAt = nextRuns(job.expression, 1)[0] || null;
      } catch {
        job.enabled = false;
        job.valid = false;
        job.nextRunAt = null;
      }
    }
  }

  start() {
    if (this.timer) return;
    this.save();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const control of this.running.values()) {
      control.aborted = true;
      if (control.child) killChild(control.child);
    }
  }

  snapshot() {
    return {
      ok: true,
      jobs: this.data.jobs.map((job) => ({
        ...clone(job),
        nextRuns: job.enabled && job.valid ? nextRuns(job.expression, 4) : [],
      })),
      runs: clone(this.data.runs),
    };
  }

  emit() {
    this.send("cron:update", this.snapshot());
  }

  list() {
    return this.snapshot();
  }

  preview(expression) {
    try {
      const parsed = parseCron(expression);
      return {
        ok: true,
        valid: true,
        description: describeCron(parsed.source),
        nextRuns: nextRuns(parsed, 5),
      };
    } catch (error) {
      return { ok: false, valid: false, error: error.message || "Invalid cron expression" };
    }
  }

  normalizeJob(value, existing = {}) {
    const source = value && typeof value === "object" ? value : {};
    const expression = text(source.expression, existing.expression || "0 * * * *", 120);
    let valid = true;
    let error = null;
    try {
      parseCron(expression);
    } catch (parseError) {
      valid = false;
      error = parseError.message;
    }
    const enabled = valid && (source.enabled === undefined ? Boolean(existing.enabled) : Boolean(source.enabled));
    return {
      id: text(source.id, existing.id || uid("cron"), 80),
      name: text(source.name, existing.name || "Untitled schedule", 80) || "Untitled schedule",
      description: text(source.description, "", 200),
      expression,
      descriptionLabel: describeCron(expression),
      enabled,
      valid,
      error,
      action: ACTIONS.has(source.action) ? source.action : "notify",
      workflowId: text(source.workflowId, "", 80),
      command: text(source.command, "", 2000),
      cwd: text(source.cwd, "", 500),
      timeout: number(source.timeout, 10000, 500, 120000),
      message: text(source.message, "", 300),
      panel: PANELS.has(source.panel) ? source.panel : "cron",
      createdAt: existing.createdAt || source.createdAt || Date.now(),
      updatedAt: Date.now(),
      lastRunAt: source.lastRunAt || null,
      lastStatus: source.lastStatus || null,
      nextRunAt: null,
    };
  }

  validateJob(job) {
    if (!job.valid) return job.error || "Invalid cron expression";
    if (!job.name.trim()) return "Give the schedule a name first";
    if (job.action === "workflow" && !job.workflowId) return "Select a workflow to trigger";
    if (job.action === "command" && !job.command) return "Enter a shell command";
    if (job.action === "notify" && !job.message) return "Enter a notification message";
    return null;
  }

  saveJob(payload) {
    const existing = this.data.jobs.find((item) => item.id === payload?.id) || {};
    const job = this.normalizeJob(payload, existing);
    const validationError = this.validateJob(job);
    if (validationError) return { ok: false, error: validationError };
    job.nextRunAt = job.enabled ? nextRuns(job.expression, 1)[0] : null;

    const index = this.data.jobs.findIndex((item) => item.id === job.id);
    if (index === -1) {
      if (this.data.jobs.length >= MAX_JOBS) return { ok: false, error: `Maximum ${MAX_JOBS} schedules reached` };
      this.data.jobs.unshift(job);
    } else {
      this.data.jobs[index] = job;
    }
    this.save();
    this.emit();
    return { ok: true, job: clone(job), jobs: clone(this.data.jobs) };
  }

  remove(id) {
    if (this.running.has(id)) {
      const control = this.running.get(id);
      control.aborted = true;
      if (control.child) killChild(control.child);
    }
    const before = this.data.jobs.length;
    this.data.jobs = this.data.jobs.filter((item) => item.id !== id);
    if (this.data.jobs.length === before) return { ok: false, error: "Schedule not found" };
    this.save();
    this.emit();
    return { ok: true };
  }

  toggle(id, enabled) {
    const job = this.data.jobs.find((item) => item.id === id);
    if (!job) return { ok: false, error: "Schedule not found" };
    if (!job.valid && enabled !== false) return { ok: false, error: job.error || "Invalid cron expression" };
    job.enabled = enabled === undefined ? !job.enabled : Boolean(enabled);
    job.nextRunAt = job.enabled ? nextRuns(job.expression, 1)[0] : null;
    job.updatedAt = Date.now();
    this.save();
    this.emit();
    return { ok: true, enabled: job.enabled, nextRunAt: job.nextRunAt };
  }

  clearHistory() {
    this.data.runs = [];
    this.save();
    this.emit();
    return { ok: true };
  }

  tick() {
    const now = Date.now();
    let changed = false;
    for (const job of this.data.jobs) {
      if (!job.enabled || !job.valid || !job.nextRunAt || job.nextRunAt > now) continue;
      // Advance first so a slow tick cannot fire the same minute twice.
      job.nextRunAt = nextRuns(job.expression, 1, new Date(now + 1000))[0] || null;
      changed = true;
      this.run(job.id, false);
    }
    if (changed) {
      this.save();
      this.emit();
    }
  }

  run(id, manual = false) {
    const job = this.data.jobs.find((item) => item.id === id);
    if (!job) return { ok: false, error: "Schedule not found" };
    if (!job.valid) return { ok: false, error: job.error || "Invalid cron expression" };
    if (!manual && !job.enabled) return { ok: false, error: "Schedule is disabled" };
    if (this.running.has(id)) return { ok: false, error: "Schedule is already running" };

    const run = {
      id: uid("run"),
      jobId: job.id,
      name: job.name,
      action: job.action,
      trigger: manual ? "manual" : "schedule",
      startedAt: Date.now(),
      finishedAt: null,
      status: "running",
      output: "",
      error: null,
      workflowRunId: null,
    };
    const control = { runId: run.id, aborted: false, child: null, fallbackCwd: undefined };
    this.data.runs.unshift(run);
    this.data.runs = this.data.runs.slice(0, MAX_RUNS);
    this.running.set(id, control);
    this.save();
    this.emit();

    void this.execute(job, control, run);
    return { ok: true, run: clone(run) };
  }

  async execute(job, control, run) {
    let output = "";
    let status = "completed";
    let error = null;
    try {
      if (job.action === "notify") {
        output = job.message;
        this.send("cron:action", { type: "toast", message: job.message, schedule: job.name });
      } else if (job.action === "panel") {
        output = `Focused ${job.panel}`;
        this.send("cron:action", { type: "panel", panel: job.panel });
      } else if (job.action === "command") {
        control.fallbackCwd = this.fallbackCwd?.() || undefined;
        output = await runShell(job.command, job.cwd, job.timeout, control);
      } else if (job.action === "workflow") {
        const result = await this.runWorkflow(job.workflowId);
        if (!result || result.ok === false) throw new Error(result?.error || "Workflow could not be started");
        run.workflowRunId = result.run?.id || null;
        output = `Workflow started: ${result.run?.name || job.workflowId}${run.workflowRunId ? ` (${run.workflowRunId})` : ""}`;
      }
    } catch (executionError) {
      status = "failed";
      error = executionError.message || "Schedule action failed";
      output = error;
    } finally {
      run.status = status;
      run.output = output;
      run.error = error;
      run.finishedAt = Date.now();
      if (this.running.get(job.id) === control) this.running.delete(job.id);

      const stored = this.data.jobs.find((item) => item.id === job.id);
      if (stored) {
        stored.lastRunAt = run.startedAt;
        stored.lastStatus = status;
        stored.updatedAt = Date.now();
        stored.nextRunAt = stored.enabled && stored.valid
          ? nextRuns(stored.expression, 1)[0]
          : null;
      }
      this.save();
      this.emit();
    }
  }
}

module.exports = { CronManager, parseCron, nextRuns, describeCron, ACTIONS: [...ACTIONS], PANELS: [...PANELS] };
