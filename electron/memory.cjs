const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MAX_TEXT = 12000;
const MAX_REASONING = 4000;

function clip(value, max) {
  const text = String(value || "");
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function cleanMessage(message) {
  if (!message || !["user", "assistant", "error", "system"].includes(message.role)) return null;
  const text = clip(message.text, MAX_TEXT).trim();
  if (!text) return null;
  return {
    id: message.id || crypto.randomUUID(),
    role: message.role,
    text,
    reasoning: message.reasoning ? clip(message.reasoning, MAX_REASONING).trim() : null,
    timestamp: Number(message.timestamp) || Date.now(),
  };
}

class ChatMemoryStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.maxSessions = options.maxSessions || 20;
    this.maxMessages = options.maxMessages || 200;
    this.data = this.#load();
    this.#prune();
  }

  configure(options = {}) {
    const sessions = Number(options.maxSessions);
    const messages = Number(options.maxMessages);
    let changed = false;
    if (Number.isFinite(sessions) && sessions >= 1 && sessions !== this.maxSessions) {
      this.maxSessions = sessions;
      changed = true;
    }
    if (Number.isFinite(messages) && messages >= 1 && messages !== this.maxMessages) {
      this.maxMessages = messages;
      changed = true;
    }
    if (changed) {
      this.#prune();
      this.#save();
    }
  }

  #load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return {
        version: 1,
        activeSessionID: parsed?.activeSessionID || null,
        order: Array.isArray(parsed?.order) ? parsed.order : [],
        sessions: parsed?.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {},
      };
    } catch {
      return { version: 1, activeSessionID: null, order: [], sessions: {} };
    }
  }

  #save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }

  #prune() {
    this.data.order = this.data.order.filter((id) => this.data.sessions[id]);
    for (const id of Object.keys(this.data.sessions)) {
      if (!this.data.order.includes(id)) this.data.order.push(id);
    }
    while (this.data.order.length > this.maxSessions) {
      const id = this.data.order.shift();
      delete this.data.sessions[id];
    }
    for (const session of Object.values(this.data.sessions)) {
      if (Array.isArray(session.messages)) session.messages = session.messages.slice(-this.maxMessages);
    }
  }

  #session(sessionID, title) {
    if (!sessionID) return null;
    let session = this.data.sessions[sessionID];
    if (!session) {
      session = {
        id: sessionID,
        title: title || "GOLIATH Console",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [],
      };
      this.data.sessions[sessionID] = session;
    }
    if (!this.data.order.includes(sessionID)) this.data.order.unshift(sessionID);
    return session;
  }

  setActive(sessionID) {
    if (sessionID) this.data.activeSessionID = sessionID;
    this.#save();
  }

  getActiveSessionID() {
    return this.data.activeSessionID || null;
  }

  append(sessionID, entries = [], options = {}) {
    const session = this.#session(sessionID, options.title);
    if (!session) return null;
    let added = 0;
    const now = Date.now();
    for (const entry of entries) {
      const message = cleanMessage({ ...entry, timestamp: entry.timestamp || now });
      if (!message) continue;
      const last = session.messages[session.messages.length - 1];
      if (
        last &&
        last.role === message.role &&
        last.text === message.text &&
        Math.abs(message.timestamp - last.timestamp) < 2000
      ) {
        continue;
      }
      session.messages.push(message);
      added += 1;
    }
    if (added) {
      session.updatedAt = now;
      session.messages = session.messages.slice(-this.maxMessages);
      this.#save();
    }
    return this.get(sessionID);
  }

  replace(sessionID, entries = [], options = {}) {
    const session = this.#session(sessionID, options.title);
    if (!session) return null;
    const messages = entries.map(cleanMessage).filter(Boolean).slice(-this.maxMessages);
    session.messages = messages;
    session.updatedAt = Date.now();
    if (options.title) session.title = options.title;
    this.#save();
    return this.get(sessionID);
  }

  get(sessionID) {
    const session = this.data.sessions[sessionID];
    if (!session) return null;
    return {
      id: session.id,
      title: session.title || "GOLIATH Console",
      createdAt: session.createdAt || null,
      updatedAt: session.updatedAt || null,
      messageCount: session.messages?.length || 0,
      messages: structuredClone(session.messages || []),
    };
  }

  list() {
    return this.data.order
      .map((id) => this.get(id))
      .filter(Boolean)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  summaries() {
    return this.list().map((session) => {
      const last = [...session.messages].reverse().find((message) => message.role !== "error");
      return {
        id: session.id,
        title: session.title,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        messageCount: session.messageCount,
        preview: String(last?.text || "").slice(0, 180),
      };
    });
  }

  search(query, limit = 40) {
    const needle = String(query || "").trim().toLowerCase();
    if (!needle) return [];
    const results = [];
    for (const session of this.list()) {
      for (const message of session.messages) {
        if (!message.text.toLowerCase().includes(needle)) continue;
        results.push({
          sessionID: session.id,
          sessionTitle: session.title,
          message: structuredClone(message),
        });
        if (results.length >= limit) return results;
      }
    }
    return results;
  }

  remove(sessionID) {
    if (!this.data.sessions[sessionID]) return { ok: false, error: "Memory session not found" };
    delete this.data.sessions[sessionID];
    this.data.order = this.data.order.filter((id) => id !== sessionID);
    if (this.data.activeSessionID === sessionID) this.data.activeSessionID = null;
    this.#save();
    return { ok: true };
  }

  clear() {
    this.data = { version: 1, activeSessionID: null, order: [], sessions: {} };
    this.#save();
    return { ok: true };
  }
}

module.exports = { ChatMemoryStore };
