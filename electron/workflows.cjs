const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const DEFAULT_WORKFLOWS = require("../shared/workflows.json");

const STEP_TYPES = new Set(["delay", "command", "notify", "panel"]);
const PANELS = new Set(["chat", "terminal", "workflow", "cron", "queue", "hermes", "telegram", "neural", "vitals", "gesture"]);
const MAX_RUNS = 30;
const MAX_STEPS = 30;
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
    try {
      child.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

class WorkflowManager {
  constructor({ filePath, log, getCwd, send }) {
    this.filePath = filePath;
    this.log = log || (() => {});
    this.getCwd = getCwd || (() => os.homedir());
    this.send = send || (() => {});
    this.running = new Map();
    this.data = this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return {
        workflows: Array.isArray(parsed.workflows) ? parsed.workflows.map((item) => this.normalizeWorkflow(item, item)) : clone(DEFAULT_WORKFLOWS),
        runs: Array.isArray(parsed.runs) ? parsed.runs.slice(0, MAX_RUNS) : [],
      };
    } catch {
      return { workflows: clone(DEFAULT_WORKFLOWS), runs: [] };
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    } catch (error) {
      this.log("Workflow save failed:", error.message);
    }
  }

  snapshot() {
    return { ok: true, workflows: clone(this.data.workflows), runs: clone(this.data.runs) };
  }

  emit() {
    this.send("workflow:update", this.snapshot());
  }

  list() {
    return this.snapshot();
  }

  normalizeStep(value, index) {
    const source = value && typeof value === "object" ? value : {};
    const type = STEP_TYPES.has(source.type) ? source.type : "notify";
    const step = {
      id: text(source.id, uid("step"), 80) || uid("step"),
      type,
      label: text(source.label, `Step ${index + 1}`, 80) || `Step ${index + 1}`,
      duration: number(source.duration, 500, 50, 60000),
      command: text(source.command, "", 2000),
      cwd: text(source.cwd, "", 500),
      timeout: number(source.timeout, 10000, 500, 120000),
      message: text(source.message, "", 300),
      panel: PANELS.has(source.panel) ? source.panel : "chat",
    };
    if (type === "notify" && !step.message) step.message = `Workflow step ${index + 1}`;
    if (type === "command" && !step.command) step.command = "echo GOLIATH workflow step";
    return step;
  }

  normalizeWorkflow(value, existing = {}) {
    const source = value && typeof value === "object" ? value : {};
    const rawSteps = Array.isArray(source.steps) ? source.steps : [];
    return {
      id: text(source.id, existing.id || uid("wf"), 80),
      name: text(source.name, existing.name || "Untitled workflow", 80) || "Untitled workflow",
      description: text(source.description, "", 200),
      enabled: source.enabled === undefined ? true : Boolean(source.enabled),
      createdAt: existing.createdAt || source.createdAt || Date.now(),
      updatedAt: Date.now(),
      steps: rawSteps.slice(0, MAX_STEPS).map((step, index) => this.normalizeStep(step, index)),
    };
  }

  saveWorkflow(payload) {
    const existing = this.data.workflows.find((item) => item.id === payload?.id) || {};
    const workflow = this.normalizeWorkflow(payload, existing);
    if (!workflow.steps.length) return { ok: false, error: "Add at least one step" };
    const index = this.data.workflows.findIndex((item) => item.id === workflow.id);
    if (index === -1) this.data.workflows.unshift(workflow);
    else this.data.workflows[index] = workflow;
    this.save();
    this.emit();
    return { ok: true, workflow: clone(workflow), workflows: clone(this.data.workflows) };
  }

  remove(id) {
    if (this.running.has(id)) this.stop(id);
    const before = this.data.workflows.length;
    this.data.workflows = this.data.workflows.filter((item) => item.id !== id);
    if (this.data.workflows.length === before) return { ok: false, error: "Workflow not found" };
    this.save();
    this.emit();
    return { ok: true, workflows: clone(this.data.workflows) };
  }

  clearHistory() {
    this.data.runs = [];
    this.save();
    this.emit();
    return { ok: true };
  }

  run(id) {
    const workflow = this.data.workflows.find((item) => item.id === id);
    if (!workflow) return { ok: false, error: "Workflow not found" };
    if (!workflow.enabled) return { ok: false, error: "Workflow is disabled" };
    if (this.running.has(id)) return { ok: false, error: "Workflow is already running" };

    const run = {
      id: uid("run"),
      workflowId: workflow.id,
      name: workflow.name,
      startedAt: Date.now(),
      finishedAt: null,
      status: "running",
      steps: workflow.steps.map((step) => ({
        id: step.id,
        label: step.label,
        type: step.type,
        status: "pending",
        startedAt: null,
        finishedAt: null,
        output: "",
        error: null,
      })),
    };

    this.data.runs.unshift(run);
    this.data.runs = this.data.runs.slice(0, MAX_RUNS);
    this.save();

    const control = { runId: run.id, aborted: false, child: null, cancelWait: null };
    this.running.set(id, control);
    this.emit();

    void this.execute(workflow, control, run);
    return { ok: true, run: clone(run) };
  }

  stop(id) {
    const control = this.running.get(id);
    if (!control) return { ok: false, error: "Workflow is not running" };
    control.aborted = true;
    control.cancelWait?.();
    if (control.child) killChild(control.child);

    const run = this.data.runs.find((item) => item.id === control.runId);
    if (run) {
      run.status = "stopped";
      run.finishedAt = Date.now();
      for (const step of run.steps) {
        if (step.status === "running") step.status = "stopped";
        if (step.status === "pending") step.status = "skipped";
      }
    }
    this.save();
    this.emit();
    return { ok: true };
  }

  async execute(workflow, control, run) {
    let failed = false;
    try {
      for (let index = 0; index < workflow.steps.length; index += 1) {
        const step = workflow.steps[index];
        const target = run.steps[index];
        if (control.aborted) {
          target.status = "skipped";
          continue;
        }

        target.status = "running";
        target.startedAt = Date.now();
        this.emit();

        try {
          target.output = (await this.runStep(step, control)) || "";
          target.status = "completed";
        } catch (error) {
          target.error = control.aborted ? "Stopped" : error.message || "Step failed";
          target.status = control.aborted ? "stopped" : "failed";
          if (!control.aborted) failed = true;
        } finally {
          target.finishedAt = Date.now();
          this.emit();
        }

        if (target.status === "failed" || target.status === "stopped") break;
      }

      for (const target of run.steps) {
        if (target.status === "pending") target.status = "skipped";
      }
      run.status = control.aborted ? "stopped" : failed ? "failed" : "completed";
    } catch (error) {
      run.status = "failed";
      run.error = error.message || "Workflow failed";
      this.log("Workflow failed:", error.message);
    } finally {
      run.finishedAt = Date.now();
      if (this.running.get(workflow.id) === control) this.running.delete(workflow.id);
      this.save();
      this.emit();
    }
  }

  wait(ms, control) {
    return new Promise((resolve) => {
      const timer = setTimeout(finish, ms);
      function finish() {
        clearTimeout(timer);
        if (control.cancelWait === finish) control.cancelWait = null;
        resolve();
      }
      control.cancelWait = finish;
    });
  }

  runCommand(command, cwdValue, timeout, control) {
    let cwd = os.homedir();
    try {
      const requested = typeof cwdValue === "string" && cwdValue.trim() ? cwdValue : this.getCwd();
      const resolved = path.resolve(typeof requested === "string" && requested.trim() ? requested : cwd);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) cwd = resolved;
    } catch {
      /* keep home directory */
    }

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

      const append = (chunk) => {
        output = (output + chunk.toString()).slice(-MAX_OUTPUT);
      };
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

  async runStep(step, control) {
    if (control.aborted) throw new Error("Stopped");

    if (step.type === "delay") {
      await this.wait(step.duration, control);
      if (control.aborted) throw new Error("Stopped");
      return `Waited ${step.duration} ms`;
    }

    if (step.type === "notify") {
      this.send("workflow:action", { type: "toast", message: step.message, workflow: step.label });
      return step.message;
    }

    if (step.type === "panel") {
      this.send("workflow:action", { type: "panel", panel: step.panel });
      return `Focused ${step.panel}`;
    }

    if (step.type === "command") {
      return this.runCommand(step.command, step.cwd, step.timeout, control);
    }

    return "";
  }
}

module.exports = { WorkflowManager, STEP_TYPES: [...STEP_TYPES], PANELS: [...PANELS] };
