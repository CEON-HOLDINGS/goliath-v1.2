const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_SESSIONS = 30;
const MAX_MESSAGES = 300;
const MAX_CONTENT = 40000;

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
}

function clone(value) {
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

function text(value, fallback = "", max = 4000) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed.slice(0, max) : fallback;
}

function integer(value, fallback, min, max) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : fallback;
}

function float(value, fallback, min, max) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function normalizeBaseUrl(value) {
  let result = text(value, "", 500);
  if (!result) return "";
  if (!/^https?:\/\//i.test(result)) result = `http://${result}`;
  result = result.replace(/\/+$/, "");
  if (!/\/v1$/i.test(result)) result = `${result}/v1`;
  return result;
}

function normalizeConfig(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    enabled: Boolean(source.enabled),
    baseUrl: normalizeBaseUrl(source.baseUrl),
    apiKey: text(source.apiKey, "", 500),
    model: text(source.model, "hermes-agent", 120),
    systemPrompt: text(source.systemPrompt, "", 2000),
    temperature: float(source.temperature, 0.7, 0, 2),
    maxTokens: integer(source.maxTokens, 2048, 128, 32000),
    timeout: integer(source.timeout, 120000, 5000, 600000),
    stream: source.stream !== false,
    historyLimit: integer(source.historyLimit, 20, 2, 100),
    showReasoning: source.showReasoning !== false,
  };
}

function flattenContent(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((part) => (typeof part === "string" ? part : part?.text || part?.content || "")).join("");
  }
  return value == null ? "" : String(value);
}

function errorMessage(error) {
  if (error?.name === "AbortError") return "Request timed out or was cancelled";
  return error?.message || "Hermes request failed";
}

class HermesConnector {
  constructor({ filePath, log, send, getSettings } = {}) {
    this.filePath = filePath;
    this.log = log || (() => {});
    this.emitEvent = send || (() => {});
    this.getSettings = getSettings || (() => ({}));
    this.config = normalizeConfig(this.getSettings()?.hermes || {});
    this.controllers = new Map();
    this.lastTest = null;
    this.lastError = null;
    this.data = this.load();
  }

  load() {
    const fallback = { activeSessionID: null, sessions: [] };
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      const sessions = Array.isArray(parsed.sessions)
        ? parsed.sessions.slice(0, MAX_SESSIONS).map((session) => ({
            id: text(session.id, uid("hermes"), 80),
            title: text(session.title, "Hermes Session", 120),
            createdAt: session.createdAt || Date.now(),
            updatedAt: session.updatedAt || Date.now(),
            messages: Array.isArray(session.messages)
              ? session.messages.slice(-MAX_MESSAGES).map((message) => ({
                  id: text(message.id, uid("msg"), 80),
                  role: ["user", "assistant", "error"].includes(message.role) ? message.role : "assistant",
                  text: text(message.text, "", MAX_CONTENT),
                  reasoning: text(message.reasoning, "", MAX_CONTENT),
                  timestamp: message.timestamp || Date.now(),
                  stopped: Boolean(message.stopped),
                }))
              : [],
          }))
        : [];
      return {
        sessions,
        activeSessionID: sessions.some((session) => session.id === parsed.activeSessionID)
          ? parsed.activeSessionID
          : sessions[0]?.id || null,
      };
    } catch {
      return fallback;
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    } catch (error) {
      this.log("Hermes save failed:", error.message);
    }
  }

  configure(value) {
    this.config = normalizeConfig(value);
    this.lastTest = null;
    this.lastError = null;
    this.save();
    this.emit();
    return this.status();
  }

  status() {
    return {
      ok: true,
      enabled: this.config.enabled,
      configured: Boolean(this.config.baseUrl),
      baseUrl: this.config.baseUrl,
      model: this.config.model,
      streaming: this.config.stream,
      connected: Boolean(this.lastTest?.ok),
      lastTest: this.lastTest ? clone(this.lastTest) : null,
      lastError: this.lastError,
      activeSessionID: this.data.activeSessionID,
      sessionCount: this.data.sessions.length,
      busy: this.controllers.size > 0,
    };
  }

  sessionSummaries() {
    return this.data.sessions
      .map((session) => {
        const last = session.messages[session.messages.length - 1];
        return {
          id: session.id,
          title: session.title,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          messageCount: session.messages.length,
          preview: last?.text?.slice(0, 140) || "No messages yet",
        };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  snapshot() {
    return {
      ...this.status(),
      ok: true,
      sessions: this.sessionSummaries(),
    };
  }

  emit() {
    this.emitEvent("hermes:update", this.snapshot());
  }

  list() {
    return this.snapshot();
  }

  activeSession() {
    return this.data.sessions.find((session) => session.id === this.data.activeSessionID) || null;
  }

  ensureSession(sessionID) {
    let session = this.data.sessions.find((item) => item.id === sessionID);
    if (!session) {
      session = {
        id: text(sessionID, uid("hermes"), 80),
        title: "Hermes Session",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [],
      };
      this.data.sessions.unshift(session);
      this.data.sessions = this.data.sessions.slice(0, MAX_SESSIONS);
    }
    this.data.activeSessionID = session.id;
    return session;
  }

  getSession(sessionID) {
    const session = this.data.sessions.find((item) => item.id === sessionID);
    return session ? { ok: true, session: clone(session) } : { ok: false, error: "Hermes session not found" };
  }

  newSession() {
    const session = {
      id: uid("hermes"),
      title: "Hermes Session",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
    this.data.sessions.unshift(session);
    this.data.sessions = this.data.sessions.slice(0, MAX_SESSIONS);
    this.data.activeSessionID = session.id;
    this.save();
    this.emitEvent("hermes:reset", { sessionID: session.id });
    this.emit();
    return { ok: true, sessionID: session.id };
  }

  selectSession(sessionID) {
    if (!this.data.sessions.some((item) => item.id === sessionID)) {
      return { ok: false, error: "Hermes session not found" };
    }
    this.data.activeSessionID = sessionID;
    this.save();
    this.emitEvent("hermes:session", { sessionID });
    this.emit();
    return { ok: true, sessionID };
  }

  removeSession(sessionID) {
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((item) => item.id !== sessionID);
    if (this.data.sessions.length === before) return { ok: false, error: "Hermes session not found" };
    if (this.data.activeSessionID === sessionID) this.data.activeSessionID = this.data.sessions[0]?.id || null;
    this.save();
    this.emit();
    return { ok: true };
  }

  clearSessions() {
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
    this.data = { activeSessionID: null, sessions: [] };
    this.save();
    this.emitEvent("hermes:reset", {});
    this.emit();
    return { ok: true };
  }

  headers(config) {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    return headers;
  }

  async requestJSON(url, options, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      const raw = await response.text();
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }
      if (!response.ok) {
        const detail = body?.error?.message || body?.message || raw.slice(0, 300) || `HTTP ${response.status}`;
        throw new Error(detail);
      }
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  async listModels(override) {
    const config = normalizeConfig({ ...this.config, ...(override || {}) });
    if (!config.baseUrl) return { ok: false, error: "Set the Hermes gateway URL first" };
    try {
      const body = await this.requestJSON(
        `${config.baseUrl}/models`,
        { method: "GET", headers: this.headers(config) },
        config.timeout
      );
      const rows = Array.isArray(body) ? body : body?.data;
      if (!Array.isArray(rows)) throw new Error("Gateway did not return a model list");
      const models = rows
        .map((item) => (typeof item === "string" ? item : item?.id))
        .filter((id) => typeof id === "string" && id.trim());
      return { ok: true, models, model: config.model };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async test(override) {
    const result = await this.listModels(override);
    this.lastTest = {
      ok: result.ok,
      models: result.models || [],
      error: result.error || null,
      at: Date.now(),
    };
    this.lastError = result.ok ? null : result.error;
    this.emit();
    return result;
  }

  buildMessages(session, config) {
    const messages = [];
    if (config.systemPrompt) messages.push({ role: "system", content: config.systemPrompt });
    const history = session.messages.slice(-config.historyLimit);
    for (const message of history) {
      if (message.role === "error" || !message.text) continue;
      messages.push({ role: message.role === "user" ? "user" : "assistant", content: message.text });
    }
    return messages;
  }

  emitDelta(payload) {
    this.emitEvent("hermes:delta", payload);
  }

  async streamCompletion(config, messages, controller, onDelta) {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers(config),
      body: JSON.stringify({
        model: config.model,
        messages,
        stream: true,
        temperature: config.temperature,
        max_tokens: config.maxTokens,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const raw = await response.text().catch(() => "");
      let detail = raw.slice(0, 400) || `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(raw);
        detail = parsed?.error?.message || parsed?.message || detail;
      } catch { /* keep raw */ }
      throw new Error(detail);
    }

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/event-stream")) {
      const body = await response.json().catch(() => null);
      const content = flattenContent(body?.choices?.[0]?.message?.content);
      if (content) onDelta({ text: content });
      return;
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error("Hermes gateway returned no response stream");
    const decoder = new TextDecoder();
    let buffer = "";

    const handleBlock = (block) => {
      const lines = block.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        let parsed;
        try {
          parsed = JSON.parse(data);
        } catch {
          continue;
        }
        const choice = parsed?.choices?.[0] || {};
        const delta = choice.delta || choice.message || {};
        const content = flattenContent(delta.content ?? delta.text ?? parsed?.content);
        const reasoning = flattenContent(delta.reasoning_content ?? delta.reasoning ?? parsed?.reasoning);
        const toolCall = delta.tool_calls?.[0]?.function;
        const progress = text(delta.progress ?? delta.status ?? (toolCall?.name ? `tool: ${toolCall.name}` : ""), "", 200);
        if (content || reasoning || progress) onDelta({ text: content, reasoning, progress });
        if (parsed?.error) throw new Error(parsed.error.message || parsed.error);
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.match(/\r?\n\r?\n/);
      while (boundary) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        if (block.trim()) handleBlock(block);
        boundary = buffer.match(/\r?\n\r?\n/);
      }
    }
    if (buffer.trim()) handleBlock(buffer);
  }

  async send(payload) {
    const input = typeof payload === "string" ? payload : payload?.text;
    const requestText = text(input, "", MAX_CONTENT);
    if (!requestText) return { ok: false, error: "Empty message" };
    if (!this.config.enabled) return { ok: false, error: "Hermes Agent connector is disabled" };
    if (!this.config.baseUrl) return { ok: false, error: "Set the Hermes gateway URL in Settings → Hermes Agent" };

    const sessionID = typeof payload === "object" ? payload?.sessionID : null;
    const session = this.ensureSession(sessionID || this.data.activeSessionID || undefined);
    if (this.controllers.has(session.id)) {
      return { ok: false, error: "A Hermes response is already streaming" };
    }

    const now = Date.now();
    session.messages.push({ id: uid("msg"), role: "user", text: requestText, timestamp: now });
    session.messages = session.messages.slice(-MAX_MESSAGES);
    session.updatedAt = now;
    this.save();
    this.emit();

    const controller = new AbortController();
    this.controllers.set(session.id, controller);
    this.lastError = null;
    this.emitEvent("hermes:busy", { busy: true, detail: "Thinking", sessionID: session.id });

    let fullText = "";
    let reasoning = "";
    let status = "completed";

    try {
      const messages = this.buildMessages(session, this.config);
      const onDelta = ({ text: chunk, reasoning: thought, progress }) => {
        if (thought) {
          reasoning = `${reasoning}${thought}`.slice(-MAX_CONTENT);
          this.emitDelta({ text: thought, kind: "reasoning", sessionID: session.id });
        }
        if (progress) this.emitDelta({ text: progress, kind: "progress", sessionID: session.id });
        if (chunk) {
          fullText = `${fullText}${chunk}`.slice(-MAX_CONTENT);
          this.emitDelta({ text: chunk, kind: "text", sessionID: session.id });
        }
      };

      if (this.config.stream) {
        await this.streamCompletion(this.config, messages, controller, onDelta);
      } else {
        const body = await this.requestJSON(
          `${this.config.baseUrl}/chat/completions`,
          {
            method: "POST",
            headers: this.headers(this.config),
            body: JSON.stringify({
              model: this.config.model,
              messages,
              stream: false,
              temperature: this.config.temperature,
              max_tokens: this.config.maxTokens,
            }),
          },
          this.config.timeout
        );
        const choice = body?.choices?.[0] || {};
        onDelta({
          text: flattenContent(choice.message?.content ?? choice.text),
          reasoning: flattenContent(choice.message?.reasoning_content ?? choice.message?.reasoning),
        });
      }
    } catch (error) {
      status = controller.signal.aborted ? "stopped" : "failed";
      this.lastError = errorMessage(error);
      fullText = fullText || (status === "failed" ? this.lastError : "");
      this.log("Hermes chat failed:", this.lastError);
    } finally {
      if (this.controllers.get(session.id) === controller) this.controllers.delete(session.id);
      const stored = this.data.sessions.find((item) => item.id === session.id);
      if (stored) {
        if (fullText) {
          stored.messages.push({
            id: uid("msg"),
            role: "assistant",
            text: fullText,
            reasoning: reasoning,
            timestamp: Date.now(),
            stopped: status === "stopped",
          });
          stored.messages = stored.messages.slice(-MAX_MESSAGES);
        }
        stored.updatedAt = Date.now();
        if (stored.messages.length === 1) {
          stored.title = text(requestText, "Hermes Session", 60);
        }
      }
      if (this.lastTest?.ok) this.lastTest.at = Date.now();
      this.save();
      this.emit();
      this.emitEvent("hermes:done", { sessionID: session.id, status, text: fullText });
      this.emitEvent("hermes:busy", { busy: false, sessionID: session.id, detail: status === "failed" ? "Failed" : undefined });
    }

    return {
      ok: status !== "failed",
      sessionID: session.id,
      status,
      text: fullText,
      error: this.lastError,
    };
  }

  abort(sessionID) {
    const id = sessionID || this.data.activeSessionID;
    const controller = this.controllers.get(id);
    if (!controller) return { ok: false, error: "No active Hermes response" };
    controller.abort();
    return { ok: true };
  }

  dispose() {
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
  }
}

module.exports = { HermesConnector, normalizeConfig, normalizeBaseUrl };
