const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

const QUICK_URL = /https:\/\/[\w-]+\.trycloudflare\.com/gi;
const MODES = new Set(["quick", "token", "credentials"]);
const READY_TIMEOUT = 20000;
const MAX_LOG_LINES = 120;

function defaultConfig() {
  return {
    mode: "quick",
    hostname: "",
    targetHost: "127.0.0.1",
    targetPort: 8080,
    autoStart: false,
    binaryPath: "",
  };
}

function defaultSecrets() {
  return { token: "", credentials: "" };
}

function positivePort(value, fallback) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : fallback;
}

class CloudflareTunnelManager {
  constructor({ filePath, appPath, logger, onStatus } = {}) {
    this.filePath = filePath;
    this.appPath = appPath || process.cwd();
    this.logger = typeof logger === "function" ? logger : () => {};
    this.onStatus = typeof onStatus === "function" ? onStatus : () => {};
    this.process = null;
    this.config = defaultConfig();
    this.secrets = defaultSecrets();
    this.publicUrl = null;
    this.startedAt = null;
    this.lastError = null;
    this.logLines = [];
    this.#load();
  }

  #load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      this.config = { ...this.config, ...(parsed.config || {}) };
      this.secrets = { ...this.secrets, ...(parsed.secrets || {}) };
    } catch {
      // First launch or unreadable file: use safe defaults.
    }
    if (!MODES.has(this.config.mode)) this.config.mode = "quick";
    this.config.targetPort = positivePort(this.config.targetPort, 8080);
  }

  #save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(
        this.filePath,
        JSON.stringify({ config: this.config, secrets: this.secrets }, null, 2),
        { mode: 0o600 }
      );
      try {
        fs.chmodSync(this.filePath, 0o600);
      } catch {
        // Windows ignores POSIX mode bits; NTFS ACLs remain the OS default.
      }
    } catch (error) {
      this.logger("Failed to save Cloudflare tunnel config:", error.message);
    }
  }

  #binaryCandidates() {
    const candidates = [];
    if (this.config.binaryPath) candidates.push(this.config.binaryPath);
    const bundled = path.join(this.appPath, "bin");
    if (process.platform === "win32") {
      candidates.push(path.join(bundled, "cloudflared.exe"));
      candidates.push(path.join(bundled, "cloudflared"));
      candidates.push("C:\\Program Files (x86)\\cloudflared\\cloudflared.exe");
      candidates.push("C:\\Program Files\\cloudflared\\cloudflared.exe");
    } else {
      candidates.push(path.join(bundled, "cloudflared"));
      candidates.push(path.join(bundled, "cloudflared.exe"));
      candidates.push("/usr/local/bin/cloudflared");
      candidates.push("/usr/bin/cloudflared");
      candidates.push(path.join(os.homedir(), ".local", "bin", "cloudflared"));
    }
    candidates.push("cloudflared");
    return candidates;
  }

  binaryInfo() {
    for (const candidate of this.#binaryCandidates()) {
      if (candidate === "cloudflared" || path.isAbsolute(candidate)) {
        if (candidate !== "cloudflared" && !fs.existsSync(candidate)) continue;
      } else if (!fs.existsSync(candidate)) {
        continue;
      }
      // A portable build copied from Windows/NTFS can lose its execute bit.
      if (process.platform !== "win32" && path.isAbsolute(candidate)) {
        try { fs.chmodSync(candidate, 0o755); } catch { /* best effort */ }
      }
      let version = null;
      try {
        const result = require("node:child_process").execFileSync(candidate, ["--version"], {
          encoding: "utf8",
          timeout: 5000,
          windowsHide: true,
        });
        version = result.trim().split("\n").pop() || null;
      } catch {
        /* version is informational only */
      }
      return { available: true, path: candidate, version };
    }
    return { available: false, path: null, version: null };
  }

  publicConfig() {
    return {
      ...this.config,
      hasToken: Boolean(this.secrets.token),
      hasCredentials: Boolean(this.secrets.credentials),
    };
  }

  status() {
    return {
      running: Boolean(this.process && !this.process.killed),
      mode: this.config.mode,
      publicUrl: this.publicUrl,
      hostname: this.config.hostname || null,
      target: `http://${this.config.targetHost}:${this.config.targetPort}`,
      pid: this.process?.pid || null,
      startedAt: this.startedAt,
      lastError: this.lastError,
      binary: this.binaryInfo(),
      log: this.logLines.slice(-12),
    };
  }

  #emit() {
    const status = this.status();
    this.onStatus(status);
    return status;
  }

  configure(patch) {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      return { ok: false, error: "Invalid configuration" };
    }
    const next = { ...this.config };
    if (patch.mode !== undefined) {
      if (!MODES.has(patch.mode)) return { ok: false, error: "Unknown tunnel mode" };
      next.mode = patch.mode;
    }
    if (patch.hostname !== undefined) {
      if (patch.hostname && !/^[a-z0-9.-]+$/i.test(String(patch.hostname))) {
        return { ok: false, error: "Invalid hostname" };
      }
      next.hostname = String(patch.hostname || "").trim().toLowerCase();
    }
    if (patch.targetHost !== undefined) {
      next.targetHost = String(patch.targetHost || "127.0.0.1").trim() || "127.0.0.1";
    }
    if (patch.targetPort !== undefined) {
      next.targetPort = positivePort(patch.targetPort, 8080);
    }
    if (patch.autoStart !== undefined) next.autoStart = Boolean(patch.autoStart);
    if (patch.binaryPath !== undefined) next.binaryPath = String(patch.binaryPath || "").trim();
    this.config = next;
    this.#save();
    this.#emit();
    return { ok: true, config: this.publicConfig() };
  }

  setSecret(kind, value) {
    if (kind !== "token" && kind !== "credentials") {
      return { ok: false, error: "Unknown secret type" };
    }
    const text = String(value || "").trim();
    if (!text) {
      this.secrets[kind] = "";
      this.#save();
      this.#emit();
      return { ok: true, cleared: true };
    }
    if (kind === "credentials") {
      try {
        const parsed = JSON.parse(text);
        if (!parsed.TunnelID || !parsed.TunnelSecret || !parsed.AccountTag) {
          return { ok: false, error: "Credentials JSON is missing TunnelID, TunnelSecret, or AccountTag" };
        }
      } catch {
        return { ok: false, error: "Credentials must be valid JSON" };
      }
    }
    this.secrets[kind] = text;
    this.#save();
    this.#emit();
    return { ok: true, stored: true };
  }

  #credentialsPath() {
    const parsed = JSON.parse(this.secrets.credentials);
    const filePath = path.join(path.dirname(this.filePath), "goliath-cloudflare-credentials.json");
    fs.writeFileSync(filePath, JSON.stringify(parsed, null, 2), { mode: 0o600 });
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      /* best effort */
    }
    return { filePath, tunnelId: parsed.TunnelID };
  }

  #buildArgs(binary) {
    const target = `http://${this.config.targetHost}:${this.config.targetPort}`;
    if (this.config.mode === "quick") {
      return { binary, args: ["tunnel", "--no-autoupdate", "--url", target] };
    }
    if (this.config.mode === "token") {
      if (!this.secrets.token) throw new Error("A tunnel token is required for token mode");
      return { binary, args: ["tunnel", "--no-autoupdate", "run", "--token", this.secrets.token] };
    }
    if (!this.secrets.credentials) {
      throw new Error("Credentials JSON is required for credentials mode");
    }
    const { filePath, tunnelId } = this.#credentialsPath();
    return {
      binary,
      args: ["tunnel", "--no-autoupdate", "--credentials-file", filePath, "run", tunnelId],
    };
  }

  start() {
    if (this.process && !this.process.killed) return Promise.resolve(this.#emit());
    this.lastError = null;
    this.publicUrl = null;
    this.logLines = [];

    let launch;
    try {
      const binary = this.binaryInfo();
      if (!binary.available) throw new Error("cloudflared was not found on this machine");
      launch = this.#buildArgs(binary.path);
    } catch (error) {
      this.lastError = error.message;
      return Promise.reject(error);
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let child;
      let timer = null;
      let quickTimer = null;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (quickTimer) clearTimeout(quickTimer);
        if (error) {
          this.lastError = error.message || String(error);
          this.#emit();
          reject(error instanceof Error ? error : new Error(this.lastError));
          return;
        }
        this.logger(`Cloudflare tunnel started (${this.config.mode}) ${this.publicUrl || ""}`.trim());
        resolve(this.#emit());
      };

      try {
        child = spawn(launch.binary, launch.args, {
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        finish(error);
        return;
      }
      this.process = child;
      this.startedAt = new Date().toISOString();
      this.#emit();

      const handleData = (buffer) => {
        const text = buffer.toString("utf8");
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          this.logLines.push(line.replace(/\x1b\[[0-9;]*m/g, ""));
          if (this.logLines.length > MAX_LOG_LINES) this.logLines.shift();
        }
        const match = text.match(QUICK_URL);
        if (match && !this.publicUrl) {
          this.publicUrl = match[0];
          finish();
        }
      };
      child.stdout.on("data", handleData);
      child.stderr.on("data", handleData);
      child.on("error", (error) => finish(error));
      child.on("exit", (code) => {
        if (this.process === child) {
          this.process = null;
          this.publicUrl = null;
          if (!settled) finish(new Error(`cloudflared exited with code ${code ?? "unknown"}`));
          else this.#emit();
        }
      });

      timer = setTimeout(() => {
        if (!settled && child.exitCode === null) finish();
      }, READY_TIMEOUT);
      if (this.config.mode !== "quick") {
        // Named tunnels may not print a public URL; give them a short grace period.
        quickTimer = setTimeout(() => {
          if (!settled && child.exitCode === null) finish();
        }, 2500);
      }
    });
  }

  async stop() {
    const child = this.process;
    if (!child) {
      this.publicUrl = null;
      this.#emit();
      return { ok: true };
    }
    this.process = null;
    this.publicUrl = null;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      child.once("exit", finish);
      child.kill();
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* already gone */
        }
        finish();
      }, 3000);
    });
    this.#emit();
    return { ok: true };
  }

  async restart() {
    await this.stop();
    return this.start();
  }
}

module.exports = { CloudflareTunnelManager };
