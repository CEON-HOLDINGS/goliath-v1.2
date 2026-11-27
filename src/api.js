import { DEFAULT_CRON_JOBS, DEFAULT_QUEUE, DEFAULT_SETTINGS, DEFAULT_WORKFLOWS, deepMerge, normalizeDomainSettings, normalizeProjectsSettings } from "./settings.js";
import { remote } from "./remote.js";

const bridge = typeof window !== "undefined" ? window.goliath : undefined;
const forceRemote =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has("remote");
const remoteMarker =
  typeof window !== "undefined" && window.__GOLIATH_REMOTE__ === true;
const isRemote =
  forceRemote ||
  remoteMarker ||
  (!bridge && typeof window !== "undefined" && window.location.protocol === "https:");

export const isElectron = Boolean(bridge);
export { isRemote };

const mockListeners = new Map();
let mockSettings = structuredClone(DEFAULT_SETTINGS);

function mockSubscribe(channel, handler) {
  if (!mockListeners.has(channel)) mockListeners.set(channel, new Set());
  mockListeners.get(channel).add(handler);
  return () => mockListeners.get(channel)?.delete(handler);
}

function mockEmit(channel, payload) {
  for (const handler of mockListeners.get(channel) || []) handler(payload);
}

const MOCK_MEMORY_KEY = "goliath-chat-memory";
let mockMemory = { activeSessionID: null, sessions: [] };
try {
  const stored = JSON.parse(window.localStorage?.getItem(MOCK_MEMORY_KEY) || "null");
  if (stored && Array.isArray(stored.sessions)) mockMemory = stored;
} catch {
  /* ignore */
}
function persistMockMemory() {
  try {
    window.localStorage?.setItem(MOCK_MEMORY_KEY, JSON.stringify(mockMemory));
  } catch {
    /* ignore */
  }
  mockEmit("memory:updated", { activeSessionID: mockMemory.activeSessionID });
}

let mockTick = 0;

function mockStats() {
  mockTick += 1;
  const wave = (offset, amplitude, center) => center + Math.sin((mockTick + offset) / 5) * amplitude;
  return Promise.resolve({
    ok: true,
    data: {
      timestamp: Date.now(),
      cpu: {
        usage: Math.round(wave(0, 12, 32) * 10) / 10,
        temp: Math.round(wave(2, 6, 58)),
        maxTemp: null,
        model: "Demo Processor (browser preview)",
        cores: 12,
      },
      gpu: {
        name: "Demo GPU",
        temp: Math.round(wave(4, 7, 46)),
        utilization: Math.round(wave(7, 18, 35)),
        memUsedMB: Math.round(wave(9, 900, 5200)),
        memTotalMB: 12288,
        powerDraw: null,
        powerLimit: null,
        source: "mock",
      },
      ram: {
        total: 34251042816,
        used: Math.round(wave(1, 2.5e9, 17e9)),
        available: 8e9,
        percent: Math.round(wave(1, 7, 52) * 10) / 10,
        swapTotal: 8e9,
        swapUsed: 1.2e9,
      },
      network: {
        available: true,
        adapter: "Demo NIC",
        rxSec: Math.round(wave(11, 240000, 760000)),
        txSec: Math.round(wave(13, 90000, 240000)),
        rxTotal: 18400000000,
        txTotal: 4200000000,
      },
      system: {
        platform: "browser",
        arch: "demo",
        hostname: "preview-mode",
        uptime: 86400,
        release: "preview",
      },
    },
  });
}

function mockDomainSnapshot() {
  const config = normalizeDomainSettings(mockSettings.telemetry?.domains);
  const items = config.enabled ? config.items : [];
  const checkedAt = items.length ? Date.now() : null;
  return {
    config: {
      enabled: config.enabled,
      checkIntervalMs: config.checkIntervalMs,
      timeoutMs: config.timeoutMs,
    },
    checkedAt,
    statuses: items.map((url, index) => {
      let host = url;
      try {
        host = new URL(url).host;
      } catch {
        /* keep the raw value */
      }
      const up = (mockTick + index) % 7 !== 0;
      return {
        url,
        host,
        state: up ? "up" : "down",
        statusCode: up ? 200 : 503,
        latencyMs: up ? 24 + ((mockTick * 11 + index * 37) % 180) : null,
        checkedAt,
        error: up ? null : "HTTP 503",
      };
    }),
  };
}

function rpc(method, params) {
  return remote.call(method, params);
}

export function getStats() {
  if (bridge) return bridge.getStats();
  if (isRemote) return rpc("stats:get");
  return mockStats();
}

export function getDomainStatuses() {
  if (bridge) return bridge.domainStatus();
  if (isRemote) return rpc("domain:status");
  return Promise.resolve(mockDomainSnapshot());
}

export function checkDomains() {
  if (bridge) return bridge.domainCheck();
  if (isRemote) return rpc("domain:check");
  const snapshot = mockDomainSnapshot();
  mockEmit("domain:status", snapshot);
  return Promise.resolve({ ok: true, data: snapshot });
}

export function subscribe(channel, handler) {
  if (bridge) return bridge.on(channel, handler);
  if (isRemote) return remote.subscribe(channel, handler);
  return mockSubscribe(channel, handler);
}

export function initOpenCode() {
  if (bridge) return bridge.initOpenCode();
  if (isRemote) return rpc("opencode:init");
  mockEmit("opencode:status", {
    status: "online",
    detail: "preview simulation",
    model: "demo-model",
    sessionID: "demo-session",
  });
  return Promise.resolve({ ok: true, sessionID: "demo-session", model: "demo-model", providerCount: 1 });
}

/* ---------- Agent skills and tools ---------- */

const MOCK_SKILLS = [
  {
    id: "opencode",
    name: "OpenCode",
    description: "Use OpenCode's built-in planning and coding workflow.",
    autoinvoke: true,
  },
];

export function getAgentSkills() {
  if (bridge) return bridge.agentSkills();
  if (isRemote) return rpc("agent:skills");
  return Promise.resolve({ ok: true, skills: MOCK_SKILLS, location: null });
}

export function activateSkill(id) {
  if (bridge) return bridge.skillActivate(id);
  if (isRemote) return rpc("agent:skill-activate", { id });
  return Promise.resolve({ ok: false, error: "Skills require the OpenCode desktop service" });
}

export function listMcpServers() {
  if (bridge) return bridge.mcpList();
  if (isRemote) return rpc("agent:mcp-list");
  return Promise.resolve({ ok: true, servers: [], location: null });
}

export function connectMcpServer(name) {
  if (bridge) return bridge.mcpConnect(name);
  if (isRemote) return rpc("agent:mcp-connect", name);
  return Promise.resolve({ ok: false, error: "MCP connections require the OpenCode desktop service" });
}

export function disconnectMcpServer(name) {
  if (bridge) return bridge.mcpDisconnect(name);
  if (isRemote) return rpc("agent:mcp-disconnect", name);
  return Promise.resolve({ ok: false, error: "MCP connections require the OpenCode desktop service" });
}

export function installGoliathMcp() {
  if (bridge) return bridge.mcpInstall();
  if (isRemote) return rpc("agent:mcp-install");
  return Promise.resolve({ ok: false, error: "MCP setup requires the OpenCode desktop service" });
}

export function getMcpStatus() {
  if (bridge) return bridge.mcpStatus();
  if (isRemote) return rpc("agent:mcp-status");
  return Promise.resolve({ ok: true, running: false, enabled: true, toolCount: 0, name: "goliath" });
}

export function openLocalPath(payload) {
  if (bridge) return bridge.openLocalPath(payload);
  return Promise.resolve({ ok: false, error: "Local folders can only be opened from the desktop app" });
}

export function pickFolder() {
  if (bridge) return bridge.pickFolder();
  return Promise.resolve({ ok: false, error: "Folder selection is available in the desktop app" });
}

export async function saveProjects(items) {
  const projects = normalizeProjectsSettings({ items });
  return setSettings({ projects });
}

/* ---------- Model providers ---------- */

const MOCK_PROVIDERS_KEY = "goliath-model-providers-mock";
const MOCK_PROTOCOLS = [
  { id: "openai", label: "OpenAI-compatible", defaultModel: "gpt-4o-mini", defaultUrls: { api: "https://api.openai.com/v1", local: "http://127.0.0.1:11434/v1", remote: "http://192.168.1.10:8000/v1" } },
  { id: "anthropic", label: "Anthropic Messages", defaultModel: "claude-sonnet-4-20250514", defaultUrls: { api: "https://api.anthropic.com/v1", local: "http://127.0.0.1:11434/v1", remote: "http://192.168.1.10:8000/v1" } },
  { id: "gemini", label: "Google Gemini", defaultModel: "gemini-2.0-flash", defaultUrls: { api: "https://generativelanguage.googleapis.com/v1beta", local: "http://127.0.0.1:11434/gemini/v1beta", remote: "http://192.168.1.10:8000/v1beta" } },
  { id: "ollama", label: "Ollama native", defaultModel: "llama3.2", defaultUrls: { api: "http://127.0.0.1:11434", local: "http://127.0.0.1:11434", remote: "http://192.168.1.10:11434" } },
];
const MOCK_LOCATIONS = [
  { id: "api", label: "Hosted API" },
  { id: "local", label: "Local server" },
  { id: "remote", label: "Remote server" },
];
let mockProviders = { activeId: "opencode", providers: [] };
try {
  const stored = JSON.parse(window.localStorage?.getItem(MOCK_PROVIDERS_KEY) || "null");
  if (stored && Array.isArray(stored.providers)) mockProviders = stored;
} catch {
  /* ignore */
}

function persistMockProviders() {
  try {
    window.localStorage?.setItem(MOCK_PROVIDERS_KEY, JSON.stringify(mockProviders));
  } catch {
    /* ignore */
  }
  mockEmit("providers:update", mockProviderSnapshot());
}

function mockPublicProvider(provider) {
  const { apiKey, ...safe } = provider;
  return { ...safe, hasApiKey: Boolean(apiKey) };
}

function mockProviderSnapshot() {
  const active = mockProviders.providers.find((item) => item.id === mockProviders.activeId) || null;
  return {
    ok: true,
    activeId: mockProviders.activeId,
    activeProvider: active ? mockPublicProvider(active) : null,
    activeModel: active?.model || null,
    providers: mockProviders.providers.map(mockPublicProvider),
    protocols: MOCK_PROTOCOLS,
    locations: MOCK_LOCATIONS,
  };
}

function normalizeMockProvider(payload, existing) {
  const protocol = MOCK_PROTOCOLS.some((item) => item.id === payload?.protocol) ? payload.protocol : "openai";
  const location = MOCK_LOCATIONS.some((item) => item.id === payload?.location) ? payload.location : "api";
  const preset = MOCK_PROTOCOLS.find((item) => item.id === protocol);
  return {
    id: existing?.id || payload?.id || `provider_${Date.now().toString(36)}`,
    name: payload?.name || `${preset.label} ${location}`,
    protocol,
    location,
    baseUrl: payload?.baseUrl || "",
    apiKey: payload?.clearApiKey ? "" : (payload?.apiKey || existing?.apiKey || ""),
    model: payload?.model || preset.defaultModel,
    models: Array.isArray(payload?.models) ? payload.models : [],
    enabled: payload?.enabled !== false,
    stream: payload?.stream !== false,
    timeout: Number(payload?.timeout) || 120000,
    maxTokens: Number(payload?.maxTokens) || 2048,
    temperature: Number(payload?.temperature ?? 0.7),
    systemPrompt: payload?.systemPrompt || "",
    lastTest: payload?.lastTest || null,
    lastError: "",
    hasApiKey: Boolean(payload?.apiKey || existing?.apiKey),
  };
}

export function providersList() {
  if (bridge) return bridge.providersList();
  if (isRemote) return rpc("providers:list");
  return Promise.resolve(mockProviderSnapshot());
}

export function providersStatus() {
  if (bridge) return bridge.providersStatus();
  if (isRemote) return rpc("providers:status");
  return Promise.resolve(mockProviderSnapshot());
}

export function providersConfig(id) {
  if (bridge) return bridge.providersConfig(id);
  if (isRemote) return rpc("providers:config", id);
  const provider = mockProviders.providers.find((item) => item.id === id);
  return Promise.resolve(provider
    ? { ok: true, provider: mockPublicProvider(provider) }
    : { ok: false, error: "Provider not found" });
}

export function providersSave(payload) {
  if (bridge) return bridge.providersSave(payload);
  if (isRemote) return rpc("providers:save", payload);
  const existing = mockProviders.providers.find((item) => item.id === payload?.id) || null;
  const provider = normalizeMockProvider(payload, existing);
  mockProviders.providers = existing
    ? mockProviders.providers.map((item) => (item.id === existing.id ? provider : item))
    : [provider, ...mockProviders.providers];
  persistMockProviders();
  return Promise.resolve({ ok: true, provider: mockPublicProvider(provider), status: mockProviderSnapshot() });
}

export function providersRemove(id) {
  if (bridge) return bridge.providersRemove(id);
  if (isRemote) return rpc("providers:remove", id);
  mockProviders.providers = mockProviders.providers.filter((item) => item.id !== id);
  if (mockProviders.activeId === id) mockProviders.activeId = "opencode";
  persistMockProviders();
  return Promise.resolve({ ok: true, status: mockProviderSnapshot() });
}

export function providersSelect(id) {
  if (bridge) return bridge.providersSelect(id);
  if (isRemote) return rpc("providers:select", id);
  mockProviders.activeId = id;
  persistMockProviders();
  const active = mockProviderSnapshot().activeProvider;
  mockEmit("opencode:model", {
    model: active ? `${active.name}/${active.model}` : "demo-model",
    providerId: id,
    providerName: active?.name || "OpenCode",
    detail: active ? `${active.location} · ${active.protocol}` : "browser preview",
  });
  return Promise.resolve({ ok: true, activeId: id, provider: active });
}

export function providersModels(selector) {
  if (bridge) return bridge.providersModels(selector);
  if (isRemote) return rpc("providers:models", selector);
  const id = typeof selector === "string" ? selector : selector?.id;
  const provider = mockProviders.providers.find((item) => item.id === id) || mockProviderSnapshot().activeProvider;
  const models = id === "ollama" || provider?.protocol === "ollama"
    ? ["llama3.2", "qwen2.5:7b"]
    : ["preview-model-1", "preview-model-2"];
  return Promise.resolve({ ok: true, models, model: provider?.model || "preview-model-1", source: "discovery" });
}

export function providersTest(selector) {
  if (bridge) return bridge.providersTest(selector);
  if (isRemote) return rpc("providers:test", selector);
  return providersModels(selector).then((result) => ({
    ...result,
    lastTest: { ok: true, at: Date.now(), models: result.models || [], source: "discovery" },
  }));
}

export function providersAbort(id) {
  if (bridge) return bridge.providersAbort(id);
  if (isRemote) return rpc("providers:abort", id);
  return Promise.resolve({ ok: true });
}

export function sendMessage(text) {
  if (bridge) return bridge.sendMessage(text);
  if (isRemote) return rpc("chat:send", text);
  const reply =
    "Systems nominal. This is a **browser preview**, so the mock link is active. " +
    "Launch the Electron app with `npm start` to talk to your real OpenCode session.\n\n" +
    "```js\nconst status = 'online'\nconsole.log(status)\n```";
  const sessionID = mockMemory.activeSessionID || "demo-session";
  mockMemory.activeSessionID = sessionID;
  let session = mockMemory.sessions.find((item) => item.id === sessionID);
  if (!session) {
    session = { id: sessionID, title: "GOLIATH Console", messages: [], createdAt: Date.now(), updatedAt: Date.now() };
    mockMemory.sessions.unshift(session);
  }
  session.messages.push({ id: `mock-${Date.now()}-u`, role: "user", text, timestamp: Date.now() });
  session.updatedAt = Date.now();
  persistMockMemory();
  mockEmit("chat:busy", { busy: true, detail: "Thinking" });
  const chunks = reply.match(/.{1,28}/gs) || [];
  chunks.forEach((chunk, index) => {
    setTimeout(() => mockEmit("chat:delta", { text: chunk, kind: "text" }), 300 + index * 24);
  });
  setTimeout(() => {
    session.messages.push({ id: `mock-${Date.now()}-a`, role: "assistant", text: reply, timestamp: Date.now() });
    session.updatedAt = Date.now();
    persistMockMemory();
    mockEmit("chat:busy", { busy: false });
    mockEmit("chat:done", {});
  }, 300 + chunks.length * 24 + 120);
  return Promise.resolve({ ok: true });
}

export function newSession() {
  if (bridge) return bridge.newSession();
  if (isRemote) return rpc("chat:new-session");
  mockEmit("chat:reset", {});
  return Promise.resolve({ ok: true });
}

export function interrupt() {
  if (bridge) return bridge.interrupt();
  if (isRemote) return rpc("chat:interrupt");
  mockEmit("chat:busy", { busy: false, detail: "Interrupted" });
  return Promise.resolve({ ok: true });
}

export function replyPermission(payload) {
  if (bridge) return bridge.replyPermission(payload);
  if (isRemote) return rpc("permission:reply", payload);
  return Promise.resolve({ ok: true });
}

export function memoryList() {
  if (bridge) return bridge.memoryList();
  if (isRemote) return rpc("memory:list");
  return Promise.resolve({
    ok: true,
    enabled: true,
    activeSessionID: mockMemory.activeSessionID,
    sessions: structuredClone(mockMemory.sessions).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
  });
}

export function memoryGet(sessionID) {
  if (bridge) return bridge.memoryGet(sessionID);
  if (isRemote) return rpc("memory:get", sessionID);
  const session = mockMemory.sessions.find((item) => item.id === sessionID);
  return Promise.resolve(session ? { ok: true, session: structuredClone(session) } : { ok: false, error: "Not found" });
}

export function memorySearch(query, limit = 40) {
  if (bridge) return bridge.memorySearch({ query, limit });
  if (isRemote) return rpc("memory:search", { query, limit });
  const needle = String(query || "").trim().toLowerCase();
  const results = [];
  if (needle) {
    for (const session of mockMemory.sessions) {
      for (const message of session.messages || []) {
        if (String(message.text || "").toLowerCase().includes(needle)) {
          results.push({ sessionID: session.id, sessionTitle: session.title, message: structuredClone(message) });
        }
        if (results.length >= limit) break;
      }
      if (results.length >= limit) break;
    }
  }
  return Promise.resolve({ ok: true, results });
}

export function memoryRemove(sessionID) {
  if (bridge) return bridge.memoryRemove(sessionID);
  if (isRemote) return rpc("memory:remove", sessionID);
  mockMemory.sessions = mockMemory.sessions.filter((item) => item.id !== sessionID);
  if (mockMemory.activeSessionID === sessionID) mockMemory.activeSessionID = null;
  persistMockMemory();
  return Promise.resolve({ ok: true });
}

export function memoryClear() {
  if (bridge) return bridge.memoryClear();
  if (isRemote) return rpc("memory:clear");
  mockMemory = { activeSessionID: null, sessions: [] };
  persistMockMemory();
  return Promise.resolve({ ok: true });
}

export function selectChatSession(sessionID) {
  if (bridge) return bridge.selectChatSession(sessionID);
  if (isRemote) return rpc("chat:select-session", sessionID);
  mockMemory.activeSessionID = sessionID;
  persistMockMemory();
  const session = mockMemory.sessions.find((item) => item.id === sessionID);
  mockEmit("chat:reset", {});
  mockEmit("chat:session", { sessionID });
  return Promise.resolve({ ok: true, session: session ? structuredClone(session) : null });
}

export function importChatHistory() {
  if (bridge) return bridge.importChatHistory();
  if (isRemote) return rpc("chat:import-history");
  return Promise.resolve({ ok: false, error: "No browser history to import" });
}

export function windowAction(action) {
  if (bridge) return bridge.windowAction(action);
  if (isRemote) return rpc("app:window", action);
  return Promise.resolve();
}

export async function getDisplays() {
  if (!bridge || isRemote) return [];
  const result = await bridge.getDisplays();
  return Array.isArray(result) ? result : result?.displays || [];
}

export function gmailStatus(payload) {
  if (bridge) return bridge.gmailStatus(payload);
  if (isRemote) return rpc("gmail:status", payload);
  return Promise.resolve({ ok: true, connected: false, configured: false });
}

export function gmailConnect(payload) {
  if (bridge) return bridge.gmailConnect(payload);
  if (isRemote) return rpc("gmail:connect", payload);
  return Promise.resolve({ ok: false, error: "Gmail requires the Electron desktop app" });
}

export function gmailDisconnect(payload) {
  if (bridge) return bridge.gmailDisconnect(payload);
  if (isRemote) return rpc("gmail:disconnect", payload);
  return Promise.resolve({ ok: false, error: "Gmail requires the Electron desktop app" });
}

export function gmailRefresh(payload) {
  if (bridge) return bridge.gmailRefresh(payload);
  if (isRemote) return rpc("gmail:refresh", payload);
  return Promise.resolve({ ok: false, error: "Gmail requires the Electron desktop app" });
}

export function getInfo() {
  if (bridge) return bridge.getInfo();
  if (isRemote) return rpc("app:info");
  return Promise.resolve({ version: "1.2.0", displayVersion: "1.2", platform: "browser", electron: "n/a" });
}

export function openExternal(url) {
  if (bridge) return bridge.openExternal(url);
  if (isRemote) {
    window.open(url, "_blank", "noopener,noreferrer");
    return Promise.resolve({ ok: true });
  }
  window.open(url, "_blank", "noopener");
}

export function openLog() {
  if (bridge) return bridge.openLog();
  if (isRemote) return Promise.resolve({ ok: false, error: "Logs stay on the host machine" });
  return Promise.resolve({ ok: false, error: "Logs are only available in Electron" });
}

let mockFaces = [];
try {
  mockFaces = JSON.parse(window.localStorage?.getItem("goliath-faces") || "[]");
} catch {
  mockFaces = [];
}
function persistMockFaces() {
  try {
    window.localStorage?.setItem("goliath-faces", JSON.stringify(mockFaces));
  } catch {
    /* ignore */
  }
}

export function listFaces() {
  if (bridge) return bridge.listFaces();
  if (isRemote) return rpc("faces:list");
  return Promise.resolve(structuredClone(mockFaces));
}

export function addFace(profile) {
  if (bridge) return bridge.addFace(profile);
  if (isRemote) return rpc("faces:add", profile);
  mockFaces.push({
    id: `face_${Date.now().toString(36)}`,
    name: String(profile?.name || "").trim(),
    signature: profile?.signature || [],
    createdAt: Date.now(),
  });
  persistMockFaces();
  return Promise.resolve({ ok: true, faces: structuredClone(mockFaces) });
}

export function removeFace(id) {
  if (bridge) return bridge.removeFace(id);
  if (isRemote) return rpc("faces:remove", id);
  mockFaces = mockFaces.filter((face) => face.id !== id);
  persistMockFaces();
  return Promise.resolve({ ok: true, faces: structuredClone(mockFaces) });
}

export function renameFace(id, name) {
  if (bridge) return bridge.renameFace({ id, name });
  if (isRemote) return rpc("faces:rename", { id, name });
  mockFaces = mockFaces.map((face) => (face.id === id ? { ...face, name } : face));
  persistMockFaces();
  return Promise.resolve({ ok: true, faces: structuredClone(mockFaces) });
}

export function getSettings() {
  if (bridge) return bridge.getSettings();
  if (isRemote) return rpc("settings:get");
  return Promise.resolve(structuredClone(mockSettings));
}

export function setSettings(patch) {
  if (bridge) return bridge.setSettings(patch);
  if (isRemote) return rpc("settings:set", patch);
  mockSettings = deepMerge(mockSettings, patch);
  if (patch?.hermes) {
    mockHermesConfig = { ...mockHermesConfig, ...patch.hermes };
    mockHermesEmit();
  }
  if (patch?.telemetry && Object.prototype.hasOwnProperty.call(patch.telemetry, "domains")) {
    mockEmit("domain:status", mockDomainSnapshot());
  }
  mockEmit("settings:changed", structuredClone(mockSettings));
  return Promise.resolve({ ok: true, settings: structuredClone(mockSettings) });
}

export function resetSettings() {
  if (bridge) return bridge.resetSettings();
  if (isRemote) return rpc("settings:reset");
  mockSettings = structuredClone(DEFAULT_SETTINGS);
  mockHermesConfig = structuredClone(DEFAULT_SETTINGS.hermes || {});
  mockHermesEmit();
  mockEmit("domain:status", mockDomainSnapshot());
  mockEmit("settings:changed", structuredClone(mockSettings));
  return Promise.resolve({ ok: true, settings: structuredClone(mockSettings) });
}

/* ---------- Remote access ---------- */

export function remoteSession() {
  return remote.session();
}
export function remoteLogin(username, password) {
  return remote.login(username, password);
}
export function remoteChangePassword(currentPassword, newPassword) {
  return remote.changePassword(currentPassword, newPassword);
}
export function remoteLogout() {
  return remote.logout();
}
export function remoteUsers() {
  if (bridge) return bridge.remoteUsers();
  return remote.listUsers();
}
export function remoteAddUser(payload) {
  if (bridge) return bridge.remoteAddUser(payload);
  return remote.addUser(payload);
}
export function remoteRemoveUser(id) {
  if (bridge) return bridge.remoteRemoveUser(id);
  return remote.removeUser(id);
}
export function remoteUserPassword(payload) {
  if (bridge) return bridge.remoteUserPassword(payload);
  return remote.resetUserPassword(payload.id, payload.password);
}
export function remoteUserRole(payload) {
  if (bridge) return bridge.remoteUserRole(payload);
  return remote.setUserRole(payload.id, payload.role);
}
export function remoteInfo() {
  if (bridge) return bridge.remoteInfo();
  return remote.info();
}
export function remoteRegenerateCert() {
  if (bridge) return bridge.remoteRegenerateCert();
  return remote.api("/api/remote/cert-regenerate", { method: "POST" });
}
export function remoteCertUrl() {
  return remote.certUrl();
}
export function getTerminalSessionId() {
  return bridge ? "main" : remote.terminalId;
}

/* ---------- Cloudflare Tunnel ---------- */

const CLOUDFLARE_MOCK_CONFIG = {
  mode: "quick",
  hostname: "",
  targetHost: "127.0.0.1",
  targetPort: 8080,
  autoStart: false,
  hasToken: false,
  hasCredentials: false,
};

const desktopOnly = () =>
  Promise.resolve({ ok: false, error: "Cloudflare tunnel controls are desktop-only" });

export function cloudflareStatus() {
  if (bridge) return bridge.cloudflareStatus();
  if (isRemote) return rpc("cloudflare:status");
  return Promise.resolve({
    running: false,
    mode: "quick",
    publicUrl: null,
    hostname: null,
    target: "http://127.0.0.1:8080",
    binary: { available: false, path: null, version: null },
    log: [],
  });
}
export function cloudflareConfig() {
  if (bridge) return bridge.cloudflareConfig();
  if (isRemote) return desktopOnly();
  return Promise.resolve({ ok: true, config: CLOUDFLARE_MOCK_CONFIG, binary: { available: false } });
}
export function cloudflareConfigure(payload) {
  if (bridge) return bridge.cloudflareConfigure(payload);
  return desktopOnly();
}
export function cloudflareSetSecret(payload) {
  if (bridge) return bridge.cloudflareSecret(payload);
  return desktopOnly();
}
export function cloudflareStart() {
  if (bridge) return bridge.cloudflareStart();
  return desktopOnly();
}
export function cloudflareStop() {
  if (bridge) return bridge.cloudflareStop();
  return desktopOnly();
}
export function cloudflareRestart() {
  if (bridge) return bridge.cloudflareRestart();
  return desktopOnly();
}

/* ---------- Terminal ---------- */

export function termCreate(options) {
  if (bridge) return bridge.termCreate(options);
  if (isRemote) return rpc("term:create", options);
  mockEmit("term:ready", { cwd: "/preview", shell: "browser-sim" });
  mockEmit("term:data", { data: "\x1b[1;35mGOLIATH TERMINAL\x1b[0m \x1b[38;5;243m· browser preview simulation\x1b[0m\r\n" });
  mockEmit("term:data", { data: "\x1b[1;36mgoliath\x1b[0m \x1b[38;5;243m/preview\x1b[0m \x1b[1;32m❯\x1b[0m " });
  return Promise.resolve({ ok: true, id: "main", cwd: "/preview", shell: "browser-sim" });
}

export function termInput(data) {
  if (bridge) return bridge.termInput(data);
  if (isRemote) return rpc("term:input", data);
  if (data === "\r") {
    const command = (mockTermBuffer || "").trim();
    mockTermBuffer = "";
    mockEmit("term:data", { data: "\r\n" });
    if (command) mockTermRun(command);
    else mockEmit("term:data", { data: "\x1b[1;36mgoliath\x1b[0m \x1b[38;5;243m/preview\x1b[0m \x1b[1;32m❯\x1b[0m " });
  } else if (data === "\x7f") {
    mockTermBuffer = mockTermBuffer.slice(0, -1);
    mockEmit("term:data", { data: "\b \b" });
  } else if (data === "\x03") {
    mockTermBuffer = "";
    mockEmit("term:data", { data: "^C\r\n\x1b[1;36mgoliath\x1b[0m \x1b[38;5;243m/preview\x1b[0m \x1b[1;32m❯\x1b[0m " });
  } else if (data >= " ") {
    mockTermBuffer += data;
    mockEmit("term:data", { data });
  }
  return Promise.resolve({ ok: true });
}

let mockTermBuffer = "";
function mockTermRun(command) {
  const prompt = "\x1b[1;36mgoliath\x1b[0m \x1b[38;5;243m/preview\x1b[0m \x1b[1;32m❯\x1b[0m ";
  const name = command.split(/\s+/)[0].toLowerCase();
  let out = "";
  if (name === "help") {
    out = "Built-ins: help, clear, pwd, echo, date, whoami, goliath status, exit\r\n";
  } else if (name === "clear") {
    mockEmit("term:data", { data: "\x1b[2J\x1b[H" + prompt });
    return;
  } else if (name === "pwd") {
    out = "/preview\r\n";
  } else if (name === "echo") {
    out = command.slice(4).trim() + "\r\n";
  } else if (name === "date") {
    out = new Date().toString() + "\r\n";
  } else if (name === "whoami") {
    out = "preview-operator\r\n";
  } else if (name === "goliath" && command.includes("status")) {
    out = "CPU 32% · GPU 46°C · RAM 52%\r\n(this is browser preview data)\r\n";
  } else if (name === "exit") {
    out = "Session reset.\r\n";
  } else {
    out = `\x1b[33m${name}: command execution requires Electron — run 'npm start' for a real shell\x1b[0m\r\n`;
  }
  mockEmit("term:data", { data: out + prompt });
}

export function termResize(cols, rows) {
  if (bridge) return bridge.termResize(cols, rows);
  if (isRemote) return rpc("term:resize", { cols, rows });
  return Promise.resolve({ ok: true });
}
export function termAbort() {
  if (bridge) return bridge.termAbort();
  if (isRemote) return rpc("term:abort");
  mockEmit("term:data", { data: "^C\r\n\x1b[1;36mgoliath\x1b[0m \x1b[38;5;243m/preview\x1b[0m \x1b[1;32m❯\x1b[0m " });
  return Promise.resolve({ ok: true });
}
export function termDestroy() {
  if (bridge) return bridge.termDestroy();
  if (isRemote) return rpc("term:destroy");
  return Promise.resolve({ ok: true });
}

/* ---------- Workflows ---------- */

let mockWorkflows = structuredClone(DEFAULT_WORKFLOWS);
let mockWorkflowRuns = [];

function mockWorkflowSnapshot() {
  return { ok: true, workflows: structuredClone(mockWorkflows), runs: structuredClone(mockWorkflowRuns) };
}

export function workflowList() {
  if (bridge) return bridge.workflowList();
  if (isRemote) return rpc("workflow:list");
  return Promise.resolve(mockWorkflowSnapshot());
}

export function workflowSave(payload) {
  if (bridge) return bridge.workflowSave(payload);
  if (isRemote) return rpc("workflow:save", payload);
  const workflow = { ...payload, id: payload?.id || `wf_${Date.now().toString(36)}`, updatedAt: Date.now() };
  const index = mockWorkflows.findIndex((item) => item.id === workflow.id);
  if (index === -1) mockWorkflows.unshift(workflow);
  else mockWorkflows[index] = workflow;
  mockEmit("workflow:update", mockWorkflowSnapshot());
  return Promise.resolve({ ok: true, workflow, workflows: structuredClone(mockWorkflows) });
}

export function workflowRemove(id) {
  if (bridge) return bridge.workflowRemove(id);
  if (isRemote) return rpc("workflow:remove", id);
  mockWorkflows = mockWorkflows.filter((item) => item.id !== id);
  mockEmit("workflow:update", mockWorkflowSnapshot());
  return Promise.resolve({ ok: true, workflows: structuredClone(mockWorkflows) });
}

export function workflowRun(id) {
  if (bridge) return bridge.workflowRun(id);
  if (isRemote) return rpc("workflow:run", id);
  const workflow = mockWorkflows.find((item) => item.id === id);
  if (!workflow) return Promise.resolve({ ok: false, error: "Workflow not found" });
  const run = {
    id: `run_${Date.now().toString(36)}`,
    workflowId: id,
    name: workflow.name,
    startedAt: Date.now(),
    finishedAt: Date.now(),
    status: "completed",
    steps: (workflow.steps || []).map((step) => ({
      id: step.id,
      label: step.label,
      type: step.type,
      status: "completed",
      startedAt: Date.now(),
      finishedAt: Date.now(),
      output: "Simulated in browser preview",
      error: null,
    })),
  };
  mockWorkflowRuns.unshift(run);
  mockWorkflowRuns = mockWorkflowRuns.slice(0, 30);
  mockEmit("workflow:update", mockWorkflowSnapshot());
  return Promise.resolve({ ok: true, run });
}

export function workflowStop(id) {
  if (bridge) return bridge.workflowStop(id);
  if (isRemote) return rpc("workflow:stop", id);
  return Promise.resolve({ ok: false, error: "Nothing is running in browser preview" });
}

export function workflowClearHistory() {
  if (bridge) return bridge.workflowClearHistory();
  if (isRemote) return rpc("workflow:clear-history");
  mockWorkflowRuns = [];
  mockEmit("workflow:update", mockWorkflowSnapshot());
  return Promise.resolve({ ok: true });
}

/* ---------- Cron schedules ---------- */

let mockCronJobs = structuredClone(DEFAULT_CRON_JOBS);
let mockCronRuns = [];

function mockCronNextRuns() {
  const base = new Date();
  base.setSeconds(0, 0);
  base.setMinutes(base.getMinutes() + 1);
  return Array.from({ length: 5 }, (_, index) => {
    const value = new Date(base);
    value.setMinutes(base.getMinutes() + index);
    return value.getTime();
  });
}

function mockCronSnapshot() {
  return {
    ok: true,
    jobs: structuredClone(mockCronJobs).map((job) => ({
      ...job,
      expression: job.expression || "0 * * * *",
      enabled: Boolean(job.enabled),
      valid: true,
      descriptionLabel: job.descriptionLabel || "Preview schedule",
      nextRuns: job.enabled ? mockCronNextRuns() : [],
    })),
    runs: structuredClone(mockCronRuns),
  };
}

export function cronList() {
  if (bridge) return bridge.cronList();
  if (isRemote) return rpc("cron:list");
  return Promise.resolve(mockCronSnapshot());
}

export function cronPreview(expression) {
  if (bridge) return bridge.cronPreview(expression);
  if (isRemote) return rpc("cron:preview", expression);
  if (!String(expression || "").trim()) {
    return Promise.resolve({ ok: false, error: "Enter a cron expression" });
  }
  return Promise.resolve({
    ok: true,
    valid: true,
    description: "Preview schedule",
    nextRuns: mockCronNextRuns(),
  });
}

export function cronSave(payload) {
  if (bridge) return bridge.cronSave(payload);
  if (isRemote) return rpc("cron:save", payload);
  const job = { ...payload, id: payload?.id || `cron_${Date.now().toString(36)}`, updatedAt: Date.now() };
  const index = mockCronJobs.findIndex((item) => item.id === job.id);
  if (index === -1) mockCronJobs.unshift(job);
  else mockCronJobs[index] = job;
  mockEmit("cron:update", mockCronSnapshot());
  return Promise.resolve({ ok: true, job });
}

export function cronRemove(id) {
  if (bridge) return bridge.cronRemove(id);
  if (isRemote) return rpc("cron:remove", id);
  mockCronJobs = mockCronJobs.filter((item) => item.id !== id);
  mockEmit("cron:update", mockCronSnapshot());
  return Promise.resolve({ ok: true });
}

export function cronRun(id) {
  if (bridge) return bridge.cronRun(id);
  if (isRemote) return rpc("cron:run", id);
  const job = mockCronJobs.find((item) => item.id === id);
  if (!job) return Promise.resolve({ ok: false, error: "Schedule not found" });
  const run = {
    id: `run_${Date.now().toString(36)}`,
    jobId: id,
    name: job.name,
    action: job.action,
    trigger: "manual",
    startedAt: Date.now(),
    finishedAt: Date.now(),
    status: "completed",
    output: "Simulated in browser preview",
    error: null,
  };
  mockCronRuns.unshift(run);
  mockCronRuns = mockCronRuns.slice(0, 50);
  mockEmit("cron:update", mockCronSnapshot());
  return Promise.resolve({ ok: true, run });
}

export function cronToggle(id, enabled) {
  if (bridge) return bridge.cronToggle(id, enabled);
  if (isRemote) return rpc("cron:toggle", { id, enabled });
  mockCronJobs = mockCronJobs.map((job) => (job.id === id ? { ...job, enabled: Boolean(enabled) } : job));
  mockEmit("cron:update", mockCronSnapshot());
  return Promise.resolve({ ok: true, enabled: Boolean(enabled) });
}

export function cronClearHistory() {
  if (bridge) return bridge.cronClearHistory();
  if (isRemote) return rpc("cron:clear-history");
  mockCronRuns = [];
  mockEmit("cron:update", mockCronSnapshot());
  return Promise.resolve({ ok: true });
}

/* ---------- Task queue ---------- */

let mockQueue = structuredClone(DEFAULT_QUEUE);

function mockQueueSnapshot() {
  const items = structuredClone(mockQueue.items);
  return {
    ok: true,
    config: structuredClone(mockQueue.config),
    items,
    stats: {
      queued: items.filter((item) => item.status === "queued").length,
      running: items.filter((item) => item.status === "running").length,
      completed: items.filter((item) => item.status === "completed").length,
      failed: items.filter((item) => item.status === "failed").length,
      total: items.length,
    },
  };
}

function mockQueueEmit() {
  mockEmit("queue:update", mockQueueSnapshot());
}

export function queueList() {
  if (bridge) return bridge.queueList();
  if (isRemote) return rpc("queue:list");
  return Promise.resolve(mockQueueSnapshot());
}

export function queueAdd(payload) {
  if (bridge) return bridge.queueAdd(payload);
  if (isRemote) return rpc("queue:add", payload);
  const item = {
    id: `item_${Date.now().toString(36)}`,
    name: payload?.name || "Untitled task",
    description: payload?.description || "",
    action: payload?.action || "notify",
    priority: payload?.priority || 3,
    maxAttempts: payload?.maxAttempts || mockQueue.config.maxAttempts,
    attempts: 0,
    workflowId: payload?.workflowId || "",
    command: payload?.command || "",
    cwd: payload?.cwd || "",
    timeout: payload?.timeout || 10000,
    message: payload?.message || "",
    panel: payload?.panel || "queue",
    status: "queued",
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    output: "",
    error: null,
  };
  mockQueue.items.push(item);
  mockQueueEmit();
  setTimeout(() => {
    const stored = mockQueue.items.find((entry) => entry.id === item.id);
    if (!stored || stored.status !== "queued") return;
    stored.status = "completed";
    stored.attempts = 1;
    stored.startedAt = Date.now();
    stored.finishedAt = Date.now();
    stored.output = "Simulated in browser preview";
    mockQueueEmit();
  }, 300);
  return Promise.resolve({ ok: true, item });
}

export function queueUpdate(payload) {
  if (bridge) return bridge.queueUpdate(payload);
  if (isRemote) return rpc("queue:update", payload);
  mockQueue.items = mockQueue.items.map((item) => (
    item.id === payload?.id ? { ...item, ...payload, status: "queued", attempts: 0 } : item
  ));
  mockQueueEmit();
  return Promise.resolve({ ok: true });
}

export function queueRemove(id) {
  if (bridge) return bridge.queueRemove(id);
  if (isRemote) return rpc("queue:remove", id);
  mockQueue.items = mockQueue.items.filter((item) => item.id !== id);
  mockQueueEmit();
  return Promise.resolve({ ok: true });
}

export function queueMove(id, direction) {
  if (bridge) return bridge.queueMove(id, direction);
  if (isRemote) return rpc("queue:move", { id, direction });
  const index = mockQueue.items.findIndex((item) => item.id === id);
  const target = index + (direction < 0 ? -1 : 1);
  if (index < 0 || target < 0 || target >= mockQueue.items.length) {
    return Promise.resolve({ ok: false, error: "Task is already at the edge" });
  }
  [mockQueue.items[index], mockQueue.items[target]] = [mockQueue.items[target], mockQueue.items[index]];
  mockQueueEmit();
  return Promise.resolve({ ok: true });
}

export function queueRequeue(id) {
  if (bridge) return bridge.queueRequeue(id);
  if (isRemote) return rpc("queue:requeue", id);
  mockQueue.items = mockQueue.items.map((item) => (
    item.id === id ? { ...item, status: "queued", attempts: 0, output: "", error: null } : item
  ));
  mockQueueEmit();
  return Promise.resolve({ ok: true });
}

export function queueCancel(id) {
  if (bridge) return bridge.queueCancel(id);
  if (isRemote) return rpc("queue:cancel", id);
  mockQueue.items = mockQueue.items.map((item) => (
    item.id === id ? { ...item, status: "cancelled", finishedAt: Date.now() } : item
  ));
  mockQueueEmit();
  return Promise.resolve({ ok: true });
}

export function queuePause(paused) {
  if (bridge) return bridge.queuePause(paused);
  if (isRemote) return rpc("queue:pause", paused);
  mockQueue.config.paused = Boolean(paused);
  mockQueueEmit();
  return Promise.resolve({ ok: true });
}

export function queueConfigure(payload) {
  if (bridge) return bridge.queueConfigure(payload);
  if (isRemote) return rpc("queue:configure", payload);
  mockQueue.config = { ...mockQueue.config, ...(payload || {}) };
  mockQueueEmit();
  return Promise.resolve({ ok: true, config: mockQueue.config });
}

export function queueClearCompleted() {
  if (bridge) return bridge.queueClearCompleted();
  if (isRemote) return rpc("queue:clear-completed");
  mockQueue.items = mockQueue.items.filter((item) => item.status !== "completed" && item.status !== "cancelled");
  mockQueueEmit();
  return Promise.resolve({ ok: true });
}

export function queueClearAll() {
  if (bridge) return bridge.queueClearAll();
  if (isRemote) return rpc("queue:clear-all");
  mockQueue.items = [];
  mockQueueEmit();
  return Promise.resolve({ ok: true });
}

/* ---------- Hermes Agent connector ---------- */

const MOCK_HERMES_KEY = "goliath-hermes-mock";
let mockHermesConfig = structuredClone(DEFAULT_SETTINGS.hermes || {});
let mockHermes = { activeSessionID: null, sessions: [] };
let mockHermesTimers = [];
try {
  const stored = JSON.parse(window.localStorage?.getItem(MOCK_HERMES_KEY) || "null");
  if (stored && Array.isArray(stored.sessions)) mockHermes = stored;
} catch {
  /* ignore */
}

function persistMockHermes() {
  try {
    window.localStorage?.setItem(MOCK_HERMES_KEY, JSON.stringify(mockHermes));
  } catch {
    /* ignore */
  }
}

function mockHermesSnapshot() {
  const sessions = mockHermes.sessions.map((session) => {
    const last = session.messages[session.messages.length - 1];
    return {
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
      preview: last?.text?.slice(0, 140) || "No messages yet",
    };
  });
  return {
    ok: true,
    enabled: Boolean(mockHermesConfig.enabled),
    configured: Boolean(mockHermesConfig.baseUrl),
    baseUrl: mockHermesConfig.baseUrl,
    model: mockHermesConfig.model,
    streaming: mockHermesConfig.stream !== false,
    connected: true,
    lastTest: null,
    lastError: null,
    activeSessionID: mockHermes.activeSessionID,
    sessionCount: sessions.length,
    busy: false,
    sessions,
  };
}

function mockHermesEmit() {
  mockEmit("hermes:update", mockHermesSnapshot());
}

function mockHermesSession() {
  let session = mockHermes.sessions.find((item) => item.id === mockHermes.activeSessionID);
  if (!session) {
    session = {
      id: `hermes_${Date.now().toString(36)}`,
      title: "Hermes Session",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
    mockHermes.sessions.unshift(session);
    mockHermes.activeSessionID = session.id;
    persistMockHermes();
  }
  return session;
}

export function hermesList() {
  if (bridge) return bridge.hermesList();
  if (isRemote) return rpc("hermes:list");
  return Promise.resolve(mockHermesSnapshot());
}

export function hermesStatus() {
  if (bridge) return bridge.hermesStatus();
  if (isRemote) return rpc("hermes:status");
  const { sessions, ...status } = mockHermesSnapshot();
  return Promise.resolve(status);
}

export function hermesModels() {
  if (bridge) return bridge.hermesModels();
  if (isRemote) return rpc("hermes:models");
  return Promise.resolve({ ok: true, models: ["hermes-agent"], model: mockHermesConfig.model });
}

export function hermesTest() {
  if (bridge) return bridge.hermesTest();
  if (isRemote) return rpc("hermes:test");
  return Promise.resolve({ ok: true, models: ["hermes-agent"], model: mockHermesConfig.model });
}

export function hermesConfigure(payload) {
  if (bridge) return bridge.hermesConfigure(payload);
  if (isRemote) return rpc("hermes:configure", payload);
  mockHermesConfig = { ...mockHermesConfig, ...(payload || {}) };
  mockSettings.hermes = { ...(mockSettings.hermes || {}), ...(payload || {}) };
  mockHermesEmit();
  return Promise.resolve({ ok: true, status: mockHermesSnapshot() });
}

export function hermesSessionNew() {
  if (bridge) return bridge.hermesSessionNew();
  if (isRemote) return rpc("hermes:session-new");
  const session = {
    id: `hermes_${Date.now().toString(36)}`,
    title: "Hermes Session",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
  };
  mockHermes.sessions.unshift(session);
  mockHermes.activeSessionID = session.id;
  persistMockHermes();
  mockEmit("hermes:reset", { sessionID: session.id });
  mockHermesEmit();
  return Promise.resolve({ ok: true, sessionID: session.id });
}

export function hermesSessionSelect(id) {
  if (bridge) return bridge.hermesSessionSelect(id);
  if (isRemote) return rpc("hermes:session-select", id);
  if (!mockHermes.sessions.some((item) => item.id === id)) {
    return Promise.resolve({ ok: false, error: "Hermes session not found" });
  }
  mockHermes.activeSessionID = id;
  persistMockHermes();
  mockEmit("hermes:session", { sessionID: id });
  mockHermesEmit();
  return Promise.resolve({ ok: true, sessionID: id });
}

export function hermesSessionRemove(id) {
  if (bridge) return bridge.hermesSessionRemove(id);
  if (isRemote) return rpc("hermes:session-remove", id);
  mockHermes.sessions = mockHermes.sessions.filter((item) => item.id !== id);
  if (mockHermes.activeSessionID === id) mockHermes.activeSessionID = mockHermes.sessions[0]?.id || null;
  persistMockHermes();
  mockHermesEmit();
  return Promise.resolve({ ok: true });
}

export function hermesSessionClear() {
  if (bridge) return bridge.hermesSessionClear();
  if (isRemote) return rpc("hermes:session-clear");
  for (const timer of mockHermesTimers) clearTimeout(timer);
  mockHermesTimers = [];
  mockHermes = { activeSessionID: null, sessions: [] };
  persistMockHermes();
  mockEmit("hermes:reset", {});
  mockHermesEmit();
  return Promise.resolve({ ok: true });
}

export function hermesSessionGet(id) {
  if (bridge) return bridge.hermesSessionGet(id);
  if (isRemote) return rpc("hermes:session-get", id);
  const session = mockHermes.sessions.find((item) => item.id === id);
  return Promise.resolve(session ? { ok: true, session: structuredClone(session) } : { ok: false, error: "Not found" });
}

export function hermesSend(payload) {
  if (bridge) return bridge.hermesSend(payload);
  if (isRemote) return rpc("hermes:send", payload);
  const requestText = String(typeof payload === "string" ? payload : payload?.text || "").trim();
  if (!requestText) return Promise.resolve({ ok: false, error: "Empty message" });
  const session = mockHermesSession();
  session.messages.push({ id: `mock-${Date.now()}-u`, role: "user", text: requestText, timestamp: Date.now() });
  session.updatedAt = Date.now();
  persistMockHermes();
  mockHermesEmit();

  const reply = `Hermes Agent is in browser-preview mode. Your directive was received: **${requestText.slice(0, 120)}**. Connect the desktop gateway at \`${mockHermesConfig.baseUrl}\` for live tool-enabled responses.`;
  mockEmit("hermes:busy", { busy: true, detail: "Thinking", sessionID: session.id });
  const chunks = reply.match(/.{1,32}/gs) || [];
  chunks.forEach((chunk, index) => {
    const timer = setTimeout(() => mockEmit("hermes:delta", { text: chunk, kind: "text", sessionID: session.id }), 220 + index * 20);
    mockHermesTimers.push(timer);
  });
  const doneTimer = setTimeout(() => {
    session.messages.push({ id: `mock-${Date.now()}-a`, role: "assistant", text: reply, timestamp: Date.now() });
    session.updatedAt = Date.now();
    if (session.messages.length === 2) session.title = requestText.slice(0, 60);
    persistMockHermes();
    mockEmit("hermes:done", { sessionID: session.id, status: "completed", text: reply });
    mockEmit("hermes:busy", { busy: false, sessionID: session.id });
    mockHermesEmit();
    mockHermesTimers = [];
  }, 260 + chunks.length * 20);
  mockHermesTimers.push(doneTimer);
  return Promise.resolve({ ok: true, sessionID: session.id });
}

export function hermesAbort(sessionID) {
  if (bridge) return bridge.hermesAbort(sessionID);
  if (isRemote) return rpc("hermes:abort", sessionID);
  for (const timer of mockHermesTimers) clearTimeout(timer);
  mockHermesTimers = [];
  mockEmit("hermes:done", { sessionID: sessionID || mockHermes.activeSessionID, status: "stopped" });
  mockEmit("hermes:busy", { busy: false, sessionID: sessionID || mockHermes.activeSessionID });
  return Promise.resolve({ ok: true });
}

/* ---------- Telegram bridge ---------- */

const MOCK_TELEGRAM_KEY = "goliath-telegram-mock";
let mockTelegramConfig = structuredClone(DEFAULT_SETTINGS.telegram || {});
let mockTelegramMessages = [];
let mockTelegramTimers = [];
try {
  const stored = JSON.parse(window.localStorage?.getItem(MOCK_TELEGRAM_KEY) || "null");
  if (stored) {
    mockTelegramConfig = { ...mockTelegramConfig, ...(stored.config || {}) };
    if (Array.isArray(stored.messages)) mockTelegramMessages = stored.messages;
  }
} catch {
  /* ignore */
}

function persistMockTelegram() {
  try {
    window.localStorage?.setItem(MOCK_TELEGRAM_KEY, JSON.stringify({
      config: mockTelegramConfig,
      messages: mockTelegramMessages,
    }));
  } catch {
    /* ignore */
  }
}

function mockTelegramStatus() {
  return {
    ok: true,
    enabled: Boolean(mockTelegramConfig.enabled),
    configured: Boolean(mockTelegramConfig.botToken),
    chatId: mockTelegramConfig.chatId || "",
    pollInterval: mockTelegramConfig.pollInterval || 3000,
    autoReply: mockTelegramConfig.autoReply !== false,
    connected: Boolean(mockTelegramConfig.botToken),
    polling: Boolean(mockTelegramConfig.enabled && mockTelegramConfig.botToken),
    sessionID: null,
    lastTest: null,
    lastError: null,
    messageCount: mockTelegramMessages.length,
  };
}

function mockTelegramSnapshot() {
  return { ...mockTelegramStatus(), ok: true, messages: structuredClone(mockTelegramMessages) };
}

function mockTelegramEmit() {
  mockEmit("telegram:update", mockTelegramSnapshot());
}

function mockTelegramAppend(message) {
  const entry = {
    id: `tg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    direction: message.direction === "outgoing" ? "outgoing" : "incoming",
    chatId: message.chatId || mockTelegramConfig.chatId || "",
    username: message.username || "goliath-preview-bot",
    text: String(message.text || ""),
    timestamp: Date.now(),
    error: Boolean(message.error),
  };
  mockTelegramMessages.push(entry);
  if (mockTelegramMessages.length > 300) mockTelegramMessages = mockTelegramMessages.slice(-300);
  persistMockTelegram();
  mockEmit("telegram:message", structuredClone(entry));
  mockTelegramEmit();
  return entry;
}

export function telegramList() {
  if (bridge) return bridge.telegramList();
  if (isRemote) return rpc("telegram:list");
  return Promise.resolve(mockTelegramSnapshot());
}

export function telegramStatus() {
  if (bridge) return bridge.telegramStatus();
  if (isRemote) return rpc("telegram:status");
  return Promise.resolve(mockTelegramStatus());
}

export function telegramConfig() {
  if (bridge) return bridge.telegramConfig();
  if (isRemote) return rpc("telegram:config");
  return Promise.resolve({ ok: true, config: structuredClone(mockTelegramConfig), status: mockTelegramStatus() });
}

export function telegramConfigure(payload) {
  if (bridge) return bridge.telegramConfigure(payload);
  if (isRemote) return rpc("telegram:configure", payload);
  mockTelegramConfig = { ...mockTelegramConfig, ...(payload || {}) };
  mockSettings.telegram = { ...(mockSettings.telegram || {}), ...(payload || {}) };
  persistMockTelegram();
  mockTelegramEmit();
  return Promise.resolve({ ok: true, config: structuredClone(mockTelegramConfig), status: mockTelegramStatus() });
}

export function telegramTest() {
  if (bridge) return bridge.telegramTest();
  if (isRemote) return rpc("telegram:test");
  return Promise.resolve({ ok: true, bot: { id: 1, username: "goliath_preview_bot", firstName: "GOLIATH Preview" } });
}

export function telegramHistory() {
  if (bridge) return bridge.telegramHistory();
  if (isRemote) return rpc("telegram:history");
  return Promise.resolve({ ok: true, messages: structuredClone(mockTelegramMessages) });
}

export function telegramSend(payload) {
  if (bridge) return bridge.telegramSend(payload);
  if (isRemote) return rpc("telegram:send", payload);
  const value = String(typeof payload === "string" ? payload : payload?.text || "").trim();
  if (!value) return Promise.resolve({ ok: false, error: "Empty message" });
  mockTelegramAppend({ direction: "outgoing", text: value });
  mockEmit("telegram:busy", { busy: true, detail: "Awaiting preview reply" });
  const timer = setTimeout(() => {
    mockTelegramAppend({
      direction: "incoming",
      text: `Browser preview echo: ${value.slice(0, 180)}`,
      username: "goliath_preview_bot",
    });
    mockEmit("telegram:busy", { busy: false });
    mockTelegramTimers = [];
  }, 650);
  mockTelegramTimers.push(timer);
  return Promise.resolve({ ok: true, chunks: 1 });
}

export function telegramClear() {
  if (bridge) return bridge.telegramClear();
  if (isRemote) return rpc("telegram:clear");
  for (const timer of mockTelegramTimers) clearTimeout(timer);
  mockTelegramTimers = [];
  mockTelegramMessages = [];
  persistMockTelegram();
  mockEmit("telegram:reset", {});
  mockTelegramEmit();
  return Promise.resolve({ ok: true });
}
