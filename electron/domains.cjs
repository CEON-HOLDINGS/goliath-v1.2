const http = require("node:http");
const https = require("node:https");
const { URL } = require("node:url");

const MAX_REDIRECTS = 3;

function clampNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function normalizeUrl(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 300);
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) return null;
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

function normalizeConfig(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const items = Array.isArray(source.items) ? source.items.map(normalizeUrl).filter(Boolean) : [];
  return {
    enabled: source.enabled === undefined ? true : Boolean(source.enabled),
    checkIntervalMs: clampNumber(source.checkIntervalMs, 60000, 10000, 3600000),
    timeoutMs: clampNumber(source.timeoutMs, 5000, 1000, 30000),
    items: [...new Set(items)].slice(0, 20),
  };
}

function hostFor(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function pendingStatus(url) {
  return {
    url,
    host: hostFor(url),
    state: "checking",
    statusCode: null,
    latencyMs: null,
    checkedAt: null,
    error: null,
  };
}

function requestOnce(url, timeoutMs, redirectsLeft) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      resolve({ ok: false, error: "Invalid URL" });
      return;
    }
    const client = parsed.protocol === "http:" ? http : https;
    const started = Date.now();
    const request = client.request(
      parsed,
      {
        method: "GET",
        // Internal services commonly use self-signed certificates; this check sends no credentials.
        rejectUnauthorized: false,
        headers: { "user-agent": "GOLIATH-v1/1.0", accept: "*/*" },
      },
      (response) => {
        const statusCode = response.statusCode || 0;
        const location = response.headers.location;
        response.destroy();
        const latencyMs = Date.now() - started;
        if (statusCode >= 300 && statusCode < 400 && location && redirectsLeft > 0) {
          let next;
          try {
            const redirected = new URL(location, parsed);
            if (!["http:", "https:"].includes(redirected.protocol)) throw new Error("Unsupported redirect");
            next = redirected.toString();
          } catch {
            resolve({ ok: false, statusCode, latencyMs, error: "Invalid redirect" });
            return;
          }
          resolve(requestOnce(next, timeoutMs, redirectsLeft - 1));
          return;
        }
        resolve({
          ok: statusCode >= 200 && statusCode < 400,
          statusCode,
          latencyMs,
          error: statusCode >= 400 ? `HTTP ${statusCode}` : null,
        });
      }
    );
    request.setTimeout(timeoutMs, () => request.destroy(new Error("timeout")));
    request.on("error", (error) => {
      resolve({
        ok: false,
        latencyMs: Date.now() - started,
        error: error.code === "ECONNABORTED" || error.message === "timeout" ? "timeout" : (error.code || error.message),
      });
    });
    request.end();
  });
}

async function checkUrl(url, timeoutMs) {
  const result = await requestOnce(url, timeoutMs, MAX_REDIRECTS);
  return {
    url,
    host: hostFor(url),
    state: result.ok ? "up" : "down",
    statusCode: result.statusCode ?? null,
    latencyMs: result.latencyMs ?? null,
    checkedAt: Date.now(),
    error: result.error || null,
  };
}

class DomainMonitor {
  constructor({ log, send } = {}) {
    this.log = typeof log === "function" ? log : () => {};
    this.send = typeof send === "function" ? send : () => {};
    this.config = normalizeConfig(null);
    this.statuses = [];
    this.timer = null;
    this.timerInterval = null;
    this.checking = false;
    this.sequence = 0;
  }

  configure(value) {
    const next = normalizeConfig(value);
    const signature = JSON.stringify(next);
    const changed = signature !== JSON.stringify(this.config);
    this.config = next;
    const active = next.enabled && next.items.length > 0;
    if (!active) {
      this.stop();
      this.statuses = [];
      this.emit();
      return;
    }
    if (this.timer && this.timerInterval !== next.checkIntervalMs) this.stop();
    this.start();
    if (changed || !this.statuses.length) void this.checkAll();
  }

  start() {
    if (this.timer) return;
    this.sequence += 1;
    this.timerInterval = this.config.checkIntervalMs;
    this.timer = setInterval(() => void this.checkAll(), this.timerInterval);
    this.timer.unref?.();
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.timerInterval = null;
  }

  snapshot() {
    return {
      statuses: this.statuses.map((status) => ({ ...status })),
      checkedAt: this.statuses.reduce((latest, status) => Math.max(latest, status.checkedAt || 0), 0) || null,
      config: {
        enabled: this.config.enabled,
        checkIntervalMs: this.config.checkIntervalMs,
        timeoutMs: this.config.timeoutMs,
      },
    };
  }

  emit() {
    this.send("domain:status", this.snapshot());
  }

  async checkAll() {
    if (this.checking) return this.snapshot();
    const config = this.config;
    if (!config.enabled || !config.items.length) return this.snapshot();
    this.checking = true;
    this.statuses = config.items.map(pendingStatus);
    this.emit();
    try {
      const results = await Promise.all(config.items.map((url) => checkUrl(url, config.timeoutMs)));
      if (this.config === config) {
        this.statuses = results;
        this.emit();
      }
      return this.snapshot();
    } catch (error) {
      this.log("Domain check failed:", error.message);
      return this.snapshot();
    } finally {
      this.checking = false;
    }
  }

  dispose() {
    this.stop();
  }
}

module.exports = { DomainMonitor, normalizeConfig, normalizeUrl };
