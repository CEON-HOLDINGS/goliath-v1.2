const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const OPENCODE_ID = "opencode";
const MAX_MODELS = 120;
const MAX_TEXT = 12000;

const PROTOCOLS = {
  openai: {
    label: "OpenAI-compatible",
    basePath: "/v1",
    defaultModel: "gpt-4o-mini",
    keyHeader: "Authorization",
    keyPrefix: "Bearer ",
    defaultUrls: {
      api: "https://api.openai.com/v1",
      local: "http://127.0.0.1:11434/v1",
      remote: "http://192.168.1.10:8000/v1",
    },
  },
  anthropic: {
    label: "Anthropic Messages",
    basePath: "/v1",
    defaultModel: "claude-sonnet-4-20250514",
    keyHeader: "x-api-key",
    keyPrefix: "",
    defaultUrls: {
      api: "https://api.anthropic.com/v1",
      local: "http://127.0.0.1:11434/v1",
      remote: "http://192.168.1.10:8000/v1",
    },
  },
  gemini: {
    label: "Google Gemini",
    basePath: "/v1beta",
    defaultModel: "gemini-2.0-flash",
    keyHeader: "x-goog-api-key",
    keyPrefix: "",
    defaultUrls: {
      api: "https://generativelanguage.googleapis.com/v1beta",
      local: "http://127.0.0.1:11434/gemini/v1beta",
      remote: "http://192.168.1.10:8000/v1beta",
    },
  },
  ollama: {
    label: "Ollama native",
    basePath: "",
    defaultModel: "llama3.2",
    keyHeader: "",
    keyPrefix: "",
    defaultUrls: {
      api: "http://127.0.0.1:11434",
      local: "http://127.0.0.1:11434",
      remote: "http://192.168.1.10:11434",
    },
  },
};

const LOCATIONS = {
  api: "Hosted API",
  local: "Local server",
  remote: "Remote server",
};

function clone(value) {
  return typeof structuredClone === "function"
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
}

function text(value, fallback = "", max = 4000) {
  const result = typeof value === "string" ? value.trim() : "";
  return result ? result.slice(0, max) : fallback;
}

function number(value, fallback, min, max) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function normalizeProtocol(value) {
  const protocol = String(value || "").toLowerCase();
  return PROTOCOLS[protocol] ? protocol : "openai";
}

function normalizeLocation(value) {
  const location = String(value || "").toLowerCase();
  return LOCATIONS[location] ? location : "api";
}

function normalizeBaseUrl(value, protocol = "openai") {
  let result = text(value, "", 1000);
  if (!result) return "";
  if (!/^https?:\/\//i.test(result)) result = `http://${result}`;
  try {
    const parsed = new URL(result);
    if (parsed.username || parsed.password) return "";
    result = parsed.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
  const suffix = PROTOCOLS[protocol].basePath;
  if (!suffix) return result;
  if (protocol === "gemini" && /\/v1beta(\/models)?$/i.test(result)) return result;
  if (result.toLowerCase().endsWith(suffix)) return result;
  return `${result}${suffix}`;
}

function defaultName(protocol, location) {
  const label = PROTOCOLS[protocol].label.replace(/-compatible|native|Messages/gi, "").trim() || "Model";
  return `${label} ${LOCATIONS[location]}`;
}

function normalizeModels(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const item of value) {
    const rawId = typeof item === "string" ? item.trim() : String(item?.id || item?.name || "").trim();
    const id = stripModelPrefix(rawId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id.slice(0, 200));
    if (result.length >= MAX_MODELS) break;
  }
  return result;
}

function normalizeProvider(value = {}) {
  const source = isPlainObject(value) ? value : {};
  const protocol = normalizeProtocol(source.protocol);
  const location = normalizeLocation(source.location);
  const now = Date.now();
  const lastTest = isPlainObject(source.lastTest)
    ? {
        ok: Boolean(source.lastTest.ok),
        at: Number(source.lastTest.at) || now,
        models: normalizeModels(source.lastTest.models),
        source: text(source.lastTest.source, "", 60),
      }
    : null;
  return {
    id: text(source.id, uid("provider"), 90),
    name: text(source.name, defaultName(protocol, location), 80),
    protocol,
    location,
    baseUrl: normalizeBaseUrl(source.baseUrl, protocol),
    apiKey: text(source.apiKey, "", 1000),
    model: text(source.model, PROTOCOLS[protocol].defaultModel, 200),
    models: normalizeModels(source.models),
    enabled: source.enabled !== false,
    stream: source.stream !== false,
    timeout: number(source.timeout, 120000, 5000, 600000),
    maxTokens: Math.round(number(source.maxTokens, 2048, 1, 128000)),
    temperature: number(source.temperature, 0.7, 0, 2),
    systemPrompt: text(source.systemPrompt, "", MAX_TEXT),
    createdAt: Number(source.createdAt) || now,
    updatedAt: Number(source.updatedAt) || now,
    lastTest,
    lastError: text(source.lastError, "", 600),
  };
}

function publicProvider(provider) {
  const { apiKey, ...safe } = provider;
  return {
    ...clone(safe),
    hasApiKey: Boolean(apiKey),
  };
}

function stripModelPrefix(value) {
  return String(value || "").replace(/^models\//, "");
}

function flattenContent(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        return part?.text || part?.content || "";
      })
      .join("");
  }
  return value == null ? "" : String(value);
}

function errorMessage(error, timedOut = false) {
  if (timedOut) return "Provider request timed out";
  if (error?.name === "AbortError") return "Provider request was cancelled";
  return text(error?.message, "Provider request failed", 600);
}

async function responseError(response) {
  const raw = await response.text().catch(() => "");
  let detail = raw.slice(0, 500) || `HTTP ${response.status}`;
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    detail = parsed?.error?.message || parsed?.error || parsed?.message || detail;
    if (isPlainObject(parsed?.error)) detail = parsed.error.message || detail;
  } catch {
    /* keep raw response */
  }
  return new Error(detail);
}

async function parseSSE(response, handler) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Provider returned no response stream");
  const decoder = new TextDecoder();
  let buffer = "";
  const handleBlock = (block) => {
    for (const line of block.split(/\r?\n/)) {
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
      if (parsed?.error) {
        const detail = parsed.error.message || parsed.error;
        throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
      }
      handler(parsed);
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

async function parseNDJSON(response, handler) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Provider returned no response stream");
  const decoder = new TextDecoder();
  let buffer = "";
  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (parsed?.error) throw new Error(parsed.error);
    handler(parsed);
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      handleLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }
  if (buffer.trim()) handleLine(buffer);
}

class ProviderManager {
  constructor({ filePath, log, send } = {}) {
    this.filePath = filePath;
    this.log = log || (() => {});
    this.emitEvent = send || (() => {});
    this.controllers = new Map();
    this.data = this.load();
  }

  load() {
    const fallback = { activeId: OPENCODE_ID, providers: [] };
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      const providers = Array.isArray(parsed.providers)
        ? parsed.providers.map((item) => normalizeProvider(item))
        : [];
      const activeId = parsed.activeId === OPENCODE_ID
        ? OPENCODE_ID
        : providers.some((item) => item.id === parsed.activeId)
          ? parsed.activeId
          : OPENCODE_ID;
      return { activeId, providers };
    } catch {
      return fallback;
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    } catch (error) {
      this.log("Provider store save failed:", error.message);
    }
  }

  emit() {
    this.emitEvent("providers:update", this.snapshot());
  }

  snapshot() {
    const active = this.activeProvider();
    return {
      ok: true,
      activeId: this.data.activeId,
      activeProvider: active ? publicProvider(active) : null,
      activeModel: active ? active.model : null,
      providers: this.data.providers.map(publicProvider),
      protocols: Object.entries(PROTOCOLS).map(([id, meta]) => ({
        id,
        label: meta.label,
        defaultModel: meta.defaultModel,
        defaultUrls: meta.defaultUrls,
      })),
      locations: Object.entries(LOCATIONS).map(([id, label]) => ({ id, label })),
    };
  }

  list() {
    return this.snapshot();
  }

  find(id) {
    return this.data.providers.find((item) => item.id === id) || null;
  }

  activeProvider() {
    return this.find(this.data.activeId);
  }

  getActiveId() {
    return this.data.activeId;
  }

  publicConfig(id) {
    const provider = id ? this.find(id) : this.activeProvider();
    return provider
      ? { ok: true, provider: publicProvider(provider) }
      : { ok: false, error: "Provider not found" };
  }

  select(id) {
    if (id === OPENCODE_ID) {
      this.data.activeId = OPENCODE_ID;
      this.save();
      this.emit();
      return { ok: true, activeId: OPENCODE_ID, provider: null };
    }
    const provider = this.find(id);
    if (!provider) return { ok: false, error: "Provider not found" };
    if (!provider.enabled) return { ok: false, error: "Enable this provider before selecting it" };
    this.data.activeId = provider.id;
    this.save();
    this.emit();
    return { ok: true, activeId: provider.id, provider: publicProvider(provider) };
  }

  resetSelection() {
    if (this.data.activeId === OPENCODE_ID) return;
    this.data.activeId = OPENCODE_ID;
    this.save();
    this.emit();
  }

  saveProvider(payload) {
    if (!isPlainObject(payload)) return { ok: false, error: "Invalid provider configuration" };
    const existing = payload.id ? this.find(payload.id) : null;
    const incoming = { ...(existing || {}), ...payload };
    if (existing && (payload.apiKey === undefined || payload.apiKey === "")) {
      incoming.apiKey = existing.apiKey;
    }
    if (payload.clearApiKey) incoming.apiKey = "";
    const normalized = normalizeProvider(incoming);
    if (!normalized.baseUrl) return { ok: false, error: "Enter a valid HTTP(S) base URL" };
    if (!normalized.model) return { ok: false, error: "Enter a model ID" };
    normalized.id = existing?.id || normalized.id;
    normalized.createdAt = existing?.createdAt || normalized.createdAt;
    normalized.lastTest = null;
    normalized.lastError = null;

    if (existing) {
      this.data.providers = this.data.providers.map((item) => item.id === existing.id ? normalized : item);
    } else {
      this.data.providers.unshift(normalized);
    }
    this.save();
    this.emit();
    return {
      ok: true,
      provider: publicProvider(normalized),
      status: this.snapshot(),
    };
  }

  removeProvider(id) {
    const exists = this.find(id);
    if (!exists) return { ok: false, error: "Provider not found" };
    this.data.providers = this.data.providers.filter((item) => item.id !== id);
    if (this.data.activeId === id) this.data.activeId = OPENCODE_ID;
    this.save();
    this.emit();
    return { ok: true, status: this.snapshot() };
  }

  resolveTarget(selector) {
    let persisted = null;
    let provider;
    if (typeof selector === "string") {
      persisted = selector === OPENCODE_ID ? null : this.find(selector);
      provider = persisted || (selector === OPENCODE_ID ? this.activeProvider() : null);
    } else if (isPlainObject(selector)) {
      persisted = selector.id ? this.find(selector.id) : null;
      const merged = { ...(persisted || {}), ...selector };
      if (persisted && !selector.apiKey) merged.apiKey = persisted.apiKey;
      provider = normalizeProvider(merged);
    } else {
      provider = this.activeProvider();
    }
    return { provider, persistedId: persisted?.id || null };
  }

  headers(provider) {
    const meta = PROTOCOLS[provider.protocol];
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream, application/x-ndjson",
    };
    if (provider.apiKey && meta.keyHeader) {
      headers[meta.keyHeader] = `${meta.keyPrefix}${provider.apiKey}`;
    }
    if (provider.protocol === "anthropic") headers["anthropic-version"] = "2023-06-01";
    return headers;
  }

  async requestJSON(url, options, timeout) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      const raw = await response.text();
      if (!response.ok) {
        let detail = raw.slice(0, 500) || `HTTP ${response.status}`;
        try {
          const parsed = raw ? JSON.parse(raw) : null;
          detail = parsed?.error?.message || parsed?.error || parsed?.message || detail;
        } catch {
          /* keep raw */
        }
        throw new Error(detail);
      }
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      throw new Error(errorMessage(error, timedOut));
    } finally {
      clearTimeout(timer);
    }
  }

  modelUrl(provider, action = "generate") {
    const model = encodeURIComponent(stripModelPrefix(provider.model));
    if (provider.protocol === "gemini") {
      return {
        stream: `${provider.baseUrl}/models/${model}:streamGenerateContent?alt=sse`,
        generate: `${provider.baseUrl}/models/${model}:generateContent`,
      }[action];
    }
    if (provider.protocol === "ollama") return `${provider.baseUrl}/api/chat`;
    if (provider.protocol === "anthropic") return `${provider.baseUrl}/messages`;
    return `${provider.baseUrl}/chat/completions`;
  }

  async fetchModels(provider) {
    if (provider.protocol === "ollama") {
      const body = await this.requestJSON(`${provider.baseUrl}/api/tags`, { method: "GET", headers: this.headers(provider) }, provider.timeout);
      return normalizeModels(body?.models?.map((item) => item.name || item.id));
    }
    const body = await this.requestJSON(`${provider.baseUrl}/models`, { method: "GET", headers: this.headers(provider) }, provider.timeout);
    const rows = Array.isArray(body) ? body : body?.data || body?.models || [];
    return normalizeModels(rows.map((item) => {
      if (typeof item === "string") return item;
      return item?.id || item?.name || (provider.protocol === "gemini" ? stripModelPrefix(item?.name) : "");
    }));
  }

  async probeModel(provider) {
    const headers = this.headers(provider);
    const prompt = "ping";
    if (provider.protocol === "ollama") {
      await this.requestJSON(this.modelUrl(provider), {
        method: "POST",
        headers,
        body: JSON.stringify({ model: provider.model, messages: [{ role: "user", content: prompt }], stream: false }),
      }, provider.timeout);
    } else if (provider.protocol === "anthropic") {
      await this.requestJSON(this.modelUrl(provider), {
        method: "POST",
        headers,
        body: JSON.stringify({ model: provider.model, max_tokens: 1, messages: [{ role: "user", content: prompt }] }),
      }, provider.timeout);
    } else if (provider.protocol === "gemini") {
      await this.requestJSON(this.modelUrl(provider, "generate"), {
        method: "POST",
        headers,
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 1 },
        }),
      }, provider.timeout);
    } else {
      await this.requestJSON(this.modelUrl(provider), {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: provider.model,
          messages: [{ role: "user", content: prompt }],
          stream: false,
          max_tokens: 1,
        }),
      }, provider.timeout);
    }
    return [provider.model];
  }

  async listModels(selector) {
    const { provider } = this.resolveTarget(selector);
    if (!provider) return { ok: false, error: "Provider not configured" };
    if (!provider.baseUrl) return { ok: false, error: "Set the provider base URL first" };
    try {
      const models = await this.fetchModels(provider);
      if (models.length) return { ok: true, models, model: provider.model, source: "discovery" };
      return await this.probeModel(provider).then((probed) => ({
        ok: true,
        models: probed,
        model: provider.model,
        source: "probe",
      }));
    } catch (error) {
      try {
        const models = await this.probeModel(provider);
        return { ok: true, models, model: provider.model, source: "probe" };
      } catch (probeError) {
        return { ok: false, error: errorMessage(probeError), model: provider.model };
      }
    }
  }

  async test(selector) {
    const { provider, persistedId } = this.resolveTarget(selector);
    const result = await this.listModels(selector);
    if (persistedId) {
      const stored = this.find(persistedId);
      if (stored) {
        stored.lastTest = {
          ok: Boolean(result.ok),
          at: Date.now(),
          models: normalizeModels(result.models),
          source: text(result.source, "", 60),
        };
        stored.lastError = result.ok ? "" : result.error || "Connection test failed";
        stored.updatedAt = Date.now();
        this.save();
      }
    }
    this.emit();
    return { ...result, providerId: persistedId, providerName: provider?.name || null };
  }

  apiMessages(provider, messages) {
    const clean = (messages || [])
      .filter((message) => message && ["system", "user", "assistant"].includes(message.role))
      .map((message) => ({ role: message.role, content: flattenContent(message.content).slice(0, MAX_TEXT) }))
      .filter((message) => message.content.trim());
    if (provider.protocol === "anthropic") {
      const system = clean.filter((item) => item.role === "system").map((item) => item.content).join("\n\n");
      return {
        system,
        messages: clean
          .filter((item) => item.role !== "system")
          .map((item) => ({ role: item.role, content: item.content })),
      };
    }
    if (provider.protocol === "gemini") {
      const system = clean.filter((item) => item.role === "system").map((item) => item.content).join("\n\n");
      return {
        system,
        messages: clean
          .filter((item) => item.role !== "system")
          .map((item) => ({
            role: item.role === "assistant" ? "model" : "user",
            parts: [{ text: item.content }],
          })),
      };
    }
    return { system: "", messages: clean };
  }

  async stream(providerId, messages, controller, onDelta) {
    const provider = this.find(providerId);
    if (!provider) throw new Error("Provider not found");
    if (!provider.enabled) throw new Error("Provider is disabled");
    if (!provider.baseUrl) throw new Error("Set the provider base URL first");
    if (!provider.model) throw new Error("Set the provider model first");

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, provider.timeout);
    this.controllers.set(provider.id, controller);
    try {
      switch (provider.protocol) {
        case "anthropic":
          await this.streamAnthropic(provider, messages, controller, onDelta);
          break;
        case "gemini":
          await this.streamGemini(provider, messages, controller, onDelta);
          break;
        case "ollama":
          await this.streamOllama(provider, messages, controller, onDelta);
          break;
        default:
          await this.streamOpenAI(provider, messages, controller, onDelta);
      }
    } catch (error) {
      throw new Error(errorMessage(error, timedOut));
    } finally {
      clearTimeout(timer);
      if (this.controllers.get(provider.id) === controller) this.controllers.delete(provider.id);
    }
  }

  emitDelta(onDelta, payload) {
    if (typeof onDelta === "function") onDelta(payload);
  }

  async streamOpenAI(provider, messages, controller, onDelta) {
    const { messages: apiMessages } = this.apiMessages(provider, messages);
    const response = await fetch(this.modelUrl(provider), {
      method: "POST",
      headers: this.headers(provider),
      body: JSON.stringify({
        model: provider.model,
        messages: apiMessages,
        stream: provider.stream,
        temperature: provider.temperature,
        max_tokens: provider.maxTokens,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw await responseError(response);
    const contentType = response.headers.get("content-type") || "";
    if (!provider.stream || (!contentType.includes("text/event-stream") && !contentType.includes("application/x-ndjson"))) {
      const body = await response.json().catch(() => null);
      const choice = body?.choices?.[0] || {};
      this.emitDelta(onDelta, {
        text: flattenContent(choice.message?.content ?? choice.text ?? body?.content),
        reasoning: flattenContent(choice.message?.reasoning_content ?? choice.message?.reasoning ?? choice.delta?.reasoning_content),
      });
      return;
    }
    const handle = (parsed) => {
      const choice = parsed?.choices?.[0] || {};
      const delta = choice.delta || choice.message || {};
      const tool = delta.tool_calls?.[0]?.function;
      this.emitDelta(onDelta, {
        text: flattenContent(delta.content ?? choice.text ?? delta.text ?? parsed?.content),
        reasoning: flattenContent(delta.reasoning_content ?? delta.reasoning ?? parsed?.reasoning),
        progress: text(delta.progress ?? delta.status ?? (tool?.name ? `tool: ${tool.name}` : ""), "", 200),
      });
    };
    if (contentType.includes("application/x-ndjson")) await parseNDJSON(response, handle);
    else await parseSSE(response, handle);
  }

  async streamAnthropic(provider, messages, controller, onDelta) {
    const { system, messages: apiMessages } = this.apiMessages(provider, messages);
    const body = {
      model: provider.model,
      messages: apiMessages,
      max_tokens: provider.maxTokens,
      temperature: provider.temperature,
      stream: provider.stream,
    };
    if (system) body.system = system;
    const response = await fetch(this.modelUrl(provider), {
      method: "POST",
      headers: this.headers(provider),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw await responseError(response);
    const emitContent = (blocks) => {
      for (const block of blocks || []) {
        this.emitDelta(onDelta, {
          text: block.type === "text" ? flattenContent(block.text || block.content) : "",
          reasoning: block.type === "thinking" ? flattenContent(block.thinking || block.text || block.content) : "",
        });
      }
    };
    if (!provider.stream) {
      const parsed = await response.json().catch(() => null);
      emitContent(parsed?.content);
      return;
    }
    await parseSSE(response, (parsed) => {
      if (parsed?.type === "content_block_delta") {
        const delta = parsed.delta || {};
        this.emitDelta(onDelta, {
          text: flattenContent(delta.text),
          reasoning: flattenContent(delta.thinking),
        });
      } else if (parsed?.type === "content_block_start") {
        const block = parsed.content_block || {};
        if (block.type === "text" && block.text) this.emitDelta(onDelta, { text: flattenContent(block.text) });
        if (block.type === "thinking" && block.thinking) this.emitDelta(onDelta, { reasoning: flattenContent(block.thinking) });
      }
    });
  }

  async streamGemini(provider, messages, controller, onDelta) {
    const { system, messages: contents } = this.apiMessages(provider, messages);
    const body = {
      contents,
      generationConfig: {
        temperature: provider.temperature,
        maxOutputTokens: provider.maxTokens,
      },
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    const url = this.modelUrl(provider, provider.stream ? "stream" : "generate");
    const response = await fetch(url, {
      method: "POST",
      headers: this.headers(provider),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw await responseError(response);
    const emitParts = (parts) => {
      for (const part of parts || []) {
        this.emitDelta(onDelta, {
          text: part?.thought ? "" : flattenContent(part?.text),
          reasoning: part?.thought ? flattenContent(part?.text) : "",
        });
      }
    };
    if (!provider.stream) {
      const parsed = await response.json().catch(() => null);
      emitParts(parsed?.candidates?.[0]?.content?.parts);
      return;
    }
    await parseSSE(response, (parsed) => {
      emitParts(parsed?.candidates?.[0]?.content?.parts);
    });
  }

  async streamOllama(provider, messages, controller, onDelta) {
    const { messages: apiMessages } = this.apiMessages(provider, messages);
    const response = await fetch(this.modelUrl(provider), {
      method: "POST",
      headers: this.headers(provider),
      body: JSON.stringify({
        model: provider.model,
        messages: apiMessages,
        stream: provider.stream,
        options: { temperature: provider.temperature, num_predict: provider.maxTokens },
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw await responseError(response);
    if (!provider.stream) {
      const parsed = await response.json().catch(() => null);
      this.emitDelta(onDelta, {
        text: flattenContent(parsed?.message?.content ?? parsed?.response),
        reasoning: flattenContent(parsed?.message?.thinking),
      });
      return;
    }
    await parseNDJSON(response, (parsed) => {
      this.emitDelta(onDelta, {
        text: flattenContent(parsed?.message?.content ?? parsed?.response),
        reasoning: flattenContent(parsed?.message?.thinking),
        progress: parsed?.status ? text(parsed.status, "", 200) : "",
      });
    });
  }

  abort(providerId) {
    const controller = providerId ? this.controllers.get(providerId) : null;
    if (!controller) return { ok: false, error: "No active provider request" };
    controller.abort();
    return { ok: true };
  }

  dispose() {
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
  }
}

module.exports = {
  ProviderManager,
  OPENCODE_ID,
  PROTOCOLS,
  LOCATIONS,
  normalizeProvider,
  normalizeBaseUrl,
  publicProvider,
};
