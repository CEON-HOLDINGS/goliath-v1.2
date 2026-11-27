const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const API_ROOT = "https://api.telegram.org";
const MAX_MESSAGES = 300;
const MAX_TEXT = 12000;
const TELEGRAM_LIMIT = 3500;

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeConfig(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    enabled: Boolean(source.enabled),
    botToken: text(source.botToken, "", 500).replace(/\s+/g, ""),
    chatId: text(source.chatId, "", 200),
    pollInterval: integer(source.pollInterval, 3000, 1000, 60000),
    autoReply: source.autoReply !== false,
    timeout: integer(source.timeout, 120000, 5000, 600000),
    statusText: text(source.statusText, "GOLIATH online · ready", 180),
  };
}

function splitText(value) {
  const source = String(value || "");
  if (!source) return [];
  const chunks = [];
  let remaining = source;
  while (remaining.length > TELEGRAM_LIMIT) {
    let cut = remaining.lastIndexOf("\n", TELEGRAM_LIMIT);
    if (cut < TELEGRAM_LIMIT / 2) cut = remaining.lastIndexOf(" ", TELEGRAM_LIMIT);
    if (cut < TELEGRAM_LIMIT / 2) cut = TELEGRAM_LIMIT;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

class TelegramConnector {
  constructor({ filePath, log, send, getSettings, sendToAgent, getStatusText } = {}) {
    this.filePath = filePath;
    this.log = log || (() => {});
    this.emitEvent = send || (() => {});
    this.getSettings = getSettings || (() => ({}));
    this.sendToAgent = sendToAgent || (() => Promise.resolve({ ok: false, error: "Agent bridge unavailable" }));
    this.getStatusText = getStatusText || (() => Promise.resolve("GOLIATH status unavailable"));
    this.config = normalizeConfig(this.getSettings()?.telegram || {});
    this.data = this.load();
    this.offset = Number(this.data.lastUpdateId || 0) + 1;
    this.running = false;
    this.pollAbort = null;
    this.lastTest = null;
    this.lastError = null;
  }

  load() {
    const fallback = { sessionID: null, lastUpdateId: 0, messages: [] };
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      const messages = Array.isArray(parsed.messages)
        ? parsed.messages.slice(-MAX_MESSAGES).map((message) => ({
            id: text(message.id, uid("tg"), 80),
            direction: message.direction === "outgoing" ? "outgoing" : "incoming",
            chatId: text(message.chatId, "", 80),
            username: text(message.username, "", 120),
            text: text(message.text, "", MAX_TEXT),
            timestamp: Number(message.timestamp) || Date.now(),
            error: Boolean(message.error),
          }))
        : [];
      return {
        sessionID: text(parsed.sessionID, null, 120),
        lastUpdateId: Number(parsed.lastUpdateId) || 0,
        messages,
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
      this.log("Telegram save failed:", error.message);
    }
  }

  emit() {
    this.emitEvent("telegram:update", this.snapshot());
  }

  getSessionID() {
    return this.data.sessionID || null;
  }

  setSessionID(id) {
    this.data.sessionID = text(id, "", 120) || null;
    this.save();
    this.emit();
  }

  allowedChats() {
    return new Set(
      this.config.chatId
        .split(/[\s,;]+/)
        .map((id) => id.trim())
        .filter(Boolean)
    );
  }

  publicConfig() {
    return { ...this.config, botToken: "" };
  }

  status() {
    return {
      ok: true,
      enabled: this.config.enabled,
      configured: Boolean(this.config.botToken),
      chatId: this.config.chatId,
      pollInterval: this.config.pollInterval,
      autoReply: this.config.autoReply,
      connected: Boolean(this.lastTest?.ok),
      polling: this.running,
      sessionID: this.getSessionID(),
      lastTest: this.lastTest ? clone(this.lastTest) : null,
      lastError: this.lastError,
      messageCount: this.data.messages.length,
    };
  }

  snapshot() {
    return {
      ...this.status(),
      ok: true,
      messages: clone(this.data.messages),
    };
  }

  list() {
    return this.snapshot();
  }

  history() {
    return { ok: true, messages: clone(this.data.messages) };
  }

  configure(value) {
    this.config = normalizeConfig(value);
    this.lastError = null;
    this.save();
    if (this.config.enabled && this.config.botToken) this.start();
    else this.stop();
    this.emit();
    return { ok: true, status: this.status(), config: this.publicConfig() };
  }

  async requestJSON(method, { body, signal, timeoutMs = 15000 } = {}) {
    if (!this.config.botToken) throw new Error("Telegram bot token is not configured");
    const controller = signal ? null : new AbortController();
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const url = `${API_ROOT}/bot${this.config.botToken}/${method}`;
    try {
      const response = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: signal || controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok === false) {
        throw new Error(result?.description || `Telegram API error ${response.status}`);
      }
      return result?.result;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async test() {
    try {
      const bot = await this.requestJSON("getMe", { timeoutMs: 12000 });
      this.lastTest = { ok: true, id: bot?.id, username: bot?.username || null, firstName: bot?.first_name || null };
      this.lastError = null;
      this.emit();
      return { ok: true, bot: clone(this.lastTest) };
    } catch (error) {
      this.lastTest = { ok: false, error: error.message };
      this.lastError = error.message;
      this.emit();
      return { ok: false, error: error.message };
    }
  }

  appendMessage(message) {
    this.data.messages.push({
      id: uid("tg"),
      direction: message.direction || "incoming",
      chatId: text(message.chatId, "", 80),
      username: text(message.username, "", 120),
      text: text(message.text, "", MAX_TEXT),
      timestamp: Date.now(),
      error: Boolean(message.error),
    });
    if (this.data.messages.length > MAX_MESSAGES) {
      this.data.messages = this.data.messages.slice(-MAX_MESSAGES);
    }
    this.save();
    this.emitEvent("telegram:message", clone(this.data.messages[this.data.messages.length - 1]));
    this.emit();
  }

  async sendText(value, chatId) {
    const target = text(chatId, "", 80) || this.config.chatId;
    if (!target) return { ok: false, error: "No Telegram chat ID configured" };
    const chunks = splitText(value);
    if (!chunks.length) return { ok: false, error: "Empty Telegram message" };
    try {
      for (const chunk of chunks) {
        await this.requestJSON("sendMessage", {
          body: {
            chat_id: target,
            text: chunk,
            disable_web_page_preview: true,
          },
          timeoutMs: Math.min(this.config.timeout, 30000),
        });
        this.appendMessage({ direction: "outgoing", chatId: target, text: chunk });
      }
      this.lastError = null;
      return { ok: true, chunks: chunks.length };
    } catch (error) {
      this.lastError = error.message;
      this.appendMessage({ direction: "outgoing", chatId: target, text: `Delivery failed: ${error.message}`, error: true });
      this.emit();
      return { ok: false, error: error.message };
    }
  }

  async handleCommand(commandText, chatId, username) {
    const [rawCommand, ...args] = commandText.trim().split(/\s+/);
    const command = rawCommand.toLowerCase().split("@")[0];

    if (command === "/start" || command === "/ping") {
      return this.sendText(this.config.statusText, chatId);
    }

    if (command === "/status") {
      const report = await this.getStatusText();
      return this.sendText(report, chatId);
    }

    if (command === "/panel") {
      const panel = (args[0] || "").toLowerCase();
      const valid = ["chat", "hermes", "telegram", "terminal", "workflow", "cron", "queue", "neural", "vitals", "gesture"];
      if (!valid.includes(panel)) {
        return this.sendText(`Unknown panel. Use: ${valid.join(", ")}`, chatId);
      }
      this.emitEvent("telegram:action", { type: "panel", panel, username, timestamp: Date.now() });
      return this.sendText(`Focusing ${panel.toUpperCase()}`, chatId);
    }

    return this.sendText("Unknown command. Use /ping, /status, or /panel <name>.", chatId);
  }

  async handleUpdate(update) {
    const message = update?.message || update?.edited_message;
    if (!message || typeof message.text !== "string" || message.from?.is_bot) return;
    const chatId = String(message.chat?.id || "");
    const allowed = this.allowedChats();
    if (allowed.size && !allowed.has(chatId)) {
      this.log("Ignored Telegram message from unauthorized chat", chatId);
      return;
    }

    const from = message.from || {};
    const username = from.username || [from.first_name, from.last_name].filter(Boolean).join(" ") || "telegram-user";
    const incomingText = message.text.slice(0, MAX_TEXT);
    this.appendMessage({ direction: "incoming", chatId, username, text: incomingText });

    if (incomingText.trim().startsWith("/")) {
      try {
        await this.handleCommand(incomingText.trim(), chatId, username);
      } catch (error) {
        this.lastError = error.message;
        await this.sendText(`GOLIATH command error: ${error.message}`, chatId);
      }
      return;
    }

    if (!this.config.autoReply) return;

    this.emitEvent("telegram:busy", { busy: true, detail: "Agent is thinking", chatId });
    try {
      const reply = await this.sendToAgent(incomingText, { chatId, username });
      const replyText = reply?.text || reply?.error || "GOLIATH returned no response.";
      await this.sendText(replyText, chatId);
    } catch (error) {
      this.lastError = error.message;
      await this.sendText(`GOLIATH error: ${error.message}`, chatId);
    } finally {
      this.emitEvent("telegram:busy", { busy: false, chatId });
      this.emit();
    }
  }

  start() {
    if (this.running || !this.config.enabled || !this.config.botToken) return;
    this.running = true;
    this.pollAbort = new AbortController();
    this.lastError = null;
    this.emit();
    this.pollLoop();
    this.log("Telegram bot polling started");
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.pollAbort?.abort();
    this.pollAbort = null;
    this.emit();
    this.log("Telegram bot polling stopped");
  }

  async pollLoop() {
    while (this.running) {
      try {
        const updates = await this.requestJSON("getUpdates", {
          body: {
            offset: this.offset,
            timeout: 10,
            allowed_updates: ["message"],
          },
          signal: this.pollAbort?.signal,
          timeoutMs: 20000,
        });
        if (this.config.pollInterval > 1000) await sleep(this.config.pollInterval);
        for (const update of updates || []) {
          this.offset = Math.max(this.offset, Number(update.update_id || 0) + 1);
          this.data.lastUpdateId = Math.max(this.data.lastUpdateId, Number(update.update_id || 0));
          this.save();
          await this.handleUpdate(update);
        }
      } catch (error) {
        if (!this.running || error?.name === "AbortError") break;
        this.lastError = error.message;
        this.emit();
        this.log("Telegram poll error:", error.message);
        await sleep(2000);
      }
    }
  }

  clearHistory() {
    this.data.messages = [];
    this.save();
    this.emitEvent("telegram:reset", {});
    this.emit();
    return { ok: true };
  }

  dispose() {
    this.stop();
  }
}

module.exports = { TelegramConnector, normalizeConfig, splitText };
