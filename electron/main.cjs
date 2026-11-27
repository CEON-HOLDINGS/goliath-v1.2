const { app, BrowserWindow, dialog, ipcMain, screen, session, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const os = require("node:os");
const { collectStats } = require("./monitors.cjs");
const { DomainMonitor } = require("./domains.cjs");
const { GoliathMcpServer } = require("./goliath-mcp.cjs");
const { CloudflareTunnelManager } = require("./cloudflare-tunnel.cjs");
const { TerminalManager } = require("./terminal.cjs");
const { RemoteServer } = require("./remote.cjs");
const { UserStore } = require("./users.cjs");
const { ChatMemoryStore } = require("./memory.cjs");
const { GmailConnection } = require("./gmail.cjs");
const { WorkflowManager } = require("./workflows.cjs");
const { CronManager } = require("./cron.cjs");
const { QueueManager } = require("./queue.cjs");
const { HermesConnector } = require("./hermes.cjs");
const { TelegramConnector } = require("./telegram.cjs");
const { ProviderManager, OPENCODE_ID, publicProvider } = require("./providers.cjs");
const DEFAULT_SETTINGS = require("../shared/settings.json");
const RESOLUTION_PROFILES = require("../shared/resolutionProfiles.json");

const isDev = Boolean(process.env.ELECTRON_START_URL);
// Use a stable profile directory for both source launches and the packaged build.
// A packaged app lives under resources/app, so deriving the name from app.getAppPath()
// would otherwise create a fresh profile every time the executable is rebuilt.
const DATA_DIR_NAME = "goliath-dashboard";
const LEGACY_DATA_DIR_NAME = ["jar", "vis-dashboard"].join("");
const appDataRoot = app.getPath("appData");
const legacyUserData = path.join(appDataRoot, LEGACY_DATA_DIR_NAME);
const userDataDir = path.join(appDataRoot, DATA_DIR_NAME);
try {
  if (
    legacyUserData !== userDataDir &&
    !fs.existsSync(userDataDir) &&
    fs.existsSync(legacyUserData)
  ) {
    fs.cpSync(legacyUserData, userDataDir, { recursive: true });
  }
} catch {
  // Migration is best-effort; defaults are created below if it fails.
}
app.setPath("userData", userDataDir);

const LOG_PATH = path.join(app.getPath("userData"), "goliath.log");
const STATE_PATH = path.join(app.getPath("userData"), "goliath-state.json");
const SETTINGS_PATH = path.join(app.getPath("userData"), "goliath-settings.json");
const FACES_PATH = path.join(app.getPath("userData"), "goliath-faces.json");
const USERS_PATH = path.join(app.getPath("userData"), "goliath-users.json");
const CERT_PATH = path.join(app.getPath("userData"), "goliath-remote-cert.json");
const MEMORY_PATH = path.join(app.getPath("userData"), "goliath-chat-memory.json");
const GMAIL_PATH = path.join(app.getPath("userData"), "goliath-gmail.json");
const WORKFLOWS_PATH = path.join(app.getPath("userData"), "goliath-workflows.json");
const CRON_PATH = path.join(app.getPath("userData"), "goliath-cron.json");
const QUEUE_PATH = path.join(app.getPath("userData"), "goliath-queue.json");
const HERMES_PATH = path.join(app.getPath("userData"), "goliath-hermes.json");
const TELEGRAM_PATH = path.join(app.getPath("userData"), "goliath-telegram.json");
const PROVIDERS_PATH = path.join(app.getPath("userData"), "goliath-providers.json");
const CLOUDFLARE_PATH = path.join(app.getPath("userData"), "goliath-cloudflare.json");

function preserveLegacyUserData() {
  const userDataDir = app.getPath("userData");
  const legacyPrefix = `${LEGACY_DATA_DIR_NAME.split("-")[0]}-`;
  try {
    for (const file of fs.readdirSync(userDataDir)) {
      const isLegacyLog = file === `${legacyPrefix}log`;
      const isLegacyData = file.startsWith(legacyPrefix);
      if (!isLegacyLog && !isLegacyData) continue;
      const currentName = isLegacyLog
        ? "goliath.log"
        : file.replace(legacyPrefix, "goliath-");
      const legacyPath = path.join(userDataDir, file);
      const currentPath = path.join(userDataDir, currentName);
      if (!fs.existsSync(currentPath)) fs.copyFileSync(legacyPath, currentPath);
    }
  } catch {
    // First launch or an unreadable directory: defaults will be created below.
  }
}
preserveLegacyUserData();

let telegramConnector = null;
const userStore = new UserStore(USERS_PATH);
let remoteServer = null;
let cloudflareTunnel = null;

let mainWindow;
let opencodeClient = null;
let opencodePromise = null;
let opencodeUrl = null;
let opencodeAttached = true;
let activeSessionID = null;
let defaultModel = null;
let preferredModel = null;
let eventLoopClient = null;
let settings = loadSettings();
const chatMemory = new ChatMemoryStore(MEMORY_PATH, settings.chatMemory || {});
const chatBuffers = new Map();
const terminalManager = new TerminalManager(send);
const workflowManager = new WorkflowManager({
  filePath: WORKFLOWS_PATH,
  log,
  getCwd: () => settings.terminal?.startDirectory || os.homedir(),
  send,
});
const cronManager = new CronManager({
  filePath: CRON_PATH,
  log,
  send,
  runWorkflow: (id) => workflowManager.run(id),
  fallbackCwd: () => settings.terminal?.startDirectory || os.homedir(),
});
cronManager.start();
const domainMonitor = new DomainMonitor({ log, send });
domainMonitor.configure(settings.telemetry?.domains);
const queueManager = new QueueManager({
  filePath: QUEUE_PATH,
  log,
  send,
  runWorkflow: (id) => workflowManager.run(id),
  fallbackCwd: () => settings.terminal?.startDirectory || os.homedir(),
});
const providers = new ProviderManager({
  filePath: PROVIDERS_PATH,
  log,
  send,
});
if (settings.providers?.activeId !== providers.getActiveId()) {
  settings = {
    ...settings,
    providers: { ...(settings.providers || {}), activeId: providers.getActiveId() },
  };
  saveSettings(settings);
}
const hermes = new HermesConnector({
  filePath: HERMES_PATH,
  log,
  send,
  getSettings: () => settings,
});
telegramConnector = new TelegramConnector({
  filePath: TELEGRAM_PATH,
  log,
  send,
  getSettings: () => settings,
  sendToAgent: (value, meta) => promptTelegramAgent(value, meta),
  getStatusText: () => telegramStatusReport(),
});
const gmail = new GmailConnection({
  filePath: GMAIL_PATH,
  log,
  getCredentials: () => settings.gmail || {},
  openExternal: (url) => shell.openExternal(url),
  onUpdate: () => send("gmail:status", gmail.status(settings.gmail || {})),
});

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepMerge(base, patch) {
  const result = { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    result[key] = isPlainObject(value) && isPlainObject(base?.[key])
      ? deepMerge(base[key], value)
      : value;
  }
  return result;
}

function loadSettings() {
  try {
    return deepMerge(DEFAULT_SETTINGS, JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf8")));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

function saveSettings(next) {
  try {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2));
  } catch (error) {
    log("Failed to save settings:", error.message);
  }
}

function resolveDisplay(displayId) {
  const displays = screen.getAllDisplays();
  if (
    displayId === "primary" ||
    displayId === undefined ||
    displayId === null ||
    displayId === ""
  ) {
    return { display: screen.getPrimaryDisplay(), fallback: false };
  }
  const display = displays.find((item) => String(item.id) === String(displayId));
  return display
    ? { display, fallback: false }
    : { display: screen.getPrimaryDisplay(), fallback: true };
}

function displaySummary(display, index, currentId, primaryId = screen.getPrimaryDisplay().id) {
  const isPrimary = display.id === primaryId;
  return {
    id: display.id,
    label: `Display ${index + 1}${isPrimary ? " · Primary" : ""}`,
    detail: `${display.bounds.width} × ${display.bounds.height}`,
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    primary: isPrimary,
    current: display.id === currentId,
  };
}

function listDisplays() {
  const displays = screen
    .getAllDisplays()
    .slice()
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  const currentId = mainWindow
    ? screen.getDisplayMatching(mainWindow.getBounds()).id
    : screen.getPrimaryDisplay().id;
  const primaryId = screen.getPrimaryDisplay().id;
  return displays.map((display, index) => displaySummary(display, index, currentId, primaryId));
}

function centerWindowOnDisplay(display, width, height) {
  const workArea = display.workArea;
  const safeWidth = Math.max(0, Math.min(Math.round(width), workArea.width - 16));
  const safeHeight = Math.max(0, Math.min(Math.round(height), workArea.height - 16));
  mainWindow.setBounds(
    {
      x: workArea.x + Math.max(0, Math.round((workArea.width - safeWidth) / 2)),
      y: workArea.y + Math.max(0, Math.round((workArea.height - safeHeight) / 2)),
      width: safeWidth,
      height: safeHeight,
    },
    true
  );
}

function applyDisplaySelection(displayId) {
  if (!mainWindow) return { ok: false, error: "Window not ready" };
  const { display, fallback } = resolveDisplay(displayId);
  const shouldMaximize = mainWindow.isMaximized() || settings.appearance?.resolution === "fit";

  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  const bounds = mainWindow.getBounds();
  centerWindowOnDisplay(display, bounds.width, bounds.height);
  if (shouldMaximize) mainWindow.maximize();

  return {
    ok: true,
    displayId: display.id,
    fallback,
    display: displaySummary(display, 0, display.id),
  };
}

function applyResolutionProfile(profileID, displayID = settings.appearance?.displayId) {
  if (!mainWindow) return { ok: false, error: "Window not ready" };
  const profile = RESOLUTION_PROFILES[profileID] || RESOLUTION_PROFILES.default;
  const { display } = resolveDisplay(displayID);

  if (!profile.width || !profile.height) {
    mainWindow.setPosition(display.workArea.x, display.workArea.y, true);
    if (!mainWindow.isMaximized()) mainWindow.maximize();
    return { ok: true, mode: "fit", displayId: display.id };
  }

  const workArea = display.workAreaSize;
  const width = Math.max(1100, Math.min(Math.round(profile.width), workArea.width - 32));
  const height = Math.max(700, Math.min(Math.round(profile.height), workArea.height - 32));

  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  centerWindowOnDisplay(display, width, height);
  return { ok: true, mode: profileID, width, height, displayId: display.id };
}

function applyAppearanceWindowSettings() {
  const displayResult = applyDisplaySelection(settings.appearance?.displayId);
  if (displayResult.ok && displayResult.fallback) {
    settings = {
      ...settings,
      appearance: { ...settings.appearance, displayId: displayResult.displayId },
    };
    saveSettings(settings);
  }
  applyResolutionProfile(settings.appearance?.resolution || "default", settings.appearance?.displayId);
  return displayResult;
}

function publicSettings(source = settings) {
  return {
    ...source,
    gmail: { ...(source.gmail || {}), clientSecret: "" },
    telegram: { ...(source.telegram || {}), botToken: "" },
    hermes: { ...(source.hermes || {}), apiKey: "" },
  };
}

function openCodeLocation() {
  return { directory: path.join(__dirname, "..") };
}

function permissionAllowed(key) {
  return settings?.permissions?.[key] !== false;
}

let goliathMcp = null;
let goliathMcpPromise = null;

async function ensureGoliathMcp() {
  if (goliathMcp?.info().running) {
    const info = goliathMcp.info();
    return { url: info.url, token: goliathMcp.token };
  }
  if (goliathMcpPromise) return goliathMcpPromise;
  goliathMcpPromise = (async () => {
    if (!goliathMcp) {
      goliathMcp = new GoliathMcpServer({
        log,
        getPublicSettings: () => publicSettings(),
        patchSettings: async (patch) => applySafeMcpSettingsPatch(patch),
        invoke: (method, params) => {
          const handler = IPC_HANDLERS[method];
          if (!handler) throw new Error(`Unknown local action: ${method}`);
          return handler(null, params);
        },
      });
    }
    return goliathMcp.start();
  })();
  try {
    return await goliathMcpPromise;
  } finally {
    goliathMcpPromise = null;
  }
}

const SAFE_MCP_SETTINGS_KEYS = {
  general: ["bootAnimation", "scanlines", "ambientGlow", "showStatusBar", "toastDuration"],
  layout: ["vitalsWidth", "gestureHeight"],
  appearance: ["accent", "viewMode", "neuralMotion", "compactMode", "textSize", "fontScale"],
  telemetry: [
    "temperatureUnit",
    "refreshInterval",
    "historyLength",
    "showCpuTemp",
    "showCpuLoad",
    "showGpu",
    "showRam",
    "showNetwork",
    "showDomains",
  ],
  terminal: ["fontSize", "scrollback"],
};

function safeMcpSettingsPatch(patch) {
  const result = {};
  for (const [section, keys] of Object.entries(SAFE_MCP_SETTINGS_KEYS)) {
    if (!isPlainObject(patch?.[section])) continue;
    const value = {};
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(patch[section], key)) value[key] = patch[section][key];
    }
    if (Object.keys(value).length) result[section] = value;
  }
  if (isPlainObject(patch?.agentTools?.goliathMcp)) {
    const value = {};
    for (const key of ["enabled", "autoRegister"]) {
      if (Object.prototype.hasOwnProperty.call(patch.agentTools.goliathMcp, key)) {
        value[key] = Boolean(patch.agentTools.goliathMcp[key]);
      }
    }
    if (Object.keys(value).length) result.agentTools = { goliathMcp: value };
  }
  return result;
}

async function applySafeMcpSettingsPatch(patch) {
  const safe = safeMcpSettingsPatch(patch);
  if (!Object.keys(safe).length) return { ok: false, error: "No allowed settings in patch" };
  const result = IPC_HANDLERS["settings:set"](null, safe);
  return { ...result, settings: publicSettings(result?.settings || settings) };
}

function publicSkills(result) {
  return {
    ok: result?.ok !== false,
    location: result?.location || null,
    skills: (Array.isArray(result?.data) ? result.data : []).map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: skill.description || "",
      autoinvoke: Boolean(skill.autoinvoke),
    })),
  };
}

async function registerGoliathMcp(client) {
  if (!client) return { ok: false, error: "OpenCode is offline" };
  const config = settings.agentTools?.goliathMcp || {};
  if (!permissionAllowed("agentTools")) {
    return { ok: false, skipped: true, error: "Agent tools are disabled in Permissions" };
  }
  if (config.enabled === false || config.autoRegister === false) {
    return { ok: false, skipped: true, error: "GOLIATH MCP is disabled in agent tools settings" };
  }
  const local = await ensureGoliathMcp();
  const location = openCodeLocation();
  try {
    // The bearer token changes on every launch, so replace any stale entry.
    await client.experimental.mcp.remove({ server: "goliath", location });
  } catch {
    /* no stale entry to remove */
  }
  try {
    await client.experimental.mcp.add({
      server: "goliath",
      config: {
        type: "remote",
        url: local.url,
        headers: { Authorization: `Bearer ${local.token}` },
      },
      location,
    });
  } catch (error) {
    log("GOLIATH MCP registration failed:", error.message);
    return { ok: false, error: error.message };
  }
  try {
    await client.experimental.mcp.connect({ server: "goliath", location });
  } catch (error) {
    log("GOLIATH MCP connect note:", error.message);
  }
  return { ok: true, ...goliathMcp.info(), url: local.url };
}

function emitSettings() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("settings:changed", settings);
  }
  remoteServer?.broadcast("settings:changed", publicSettings());
}

function opencodeDetailText() {
  return `${opencodeAttached ? "linked" : "local"} · ${defaultModel || "ready"}`;
}

function activeCustomProvider() {
  return providers.getActiveId() === OPENCODE_ID ? null : providers.activeProvider();
}

function consoleModelLabel() {
  const provider = activeCustomProvider();
  return provider ? `${provider.name}/${provider.model}` : defaultModel;
}

function consoleDetailText() {
  const provider = activeCustomProvider();
  if (provider) return `${provider.location} · ${provider.protocol} · ${provider.model}`;
  return opencodeDetailText();
}

function emitConsoleModel(extra = {}) {
  const provider = activeCustomProvider();
  send("opencode:model", {
    model: consoleModelLabel(),
    sessionID: activeSessionID,
    detail: consoleDetailText(),
    providerId: providers.getActiveId(),
    providerName: provider?.name || "OpenCode",
    ...extra,
  });
}

function emitConsoleStatus(payload = {}) {
  const provider = activeCustomProvider();
  if (provider) {
    send("opencode:status", {
      ...payload,
      status: "online",
      detail: consoleDetailText(),
      model: consoleModelLabel(),
      sessionID: activeSessionID,
      providerId: provider.id,
      providerName: provider.name,
    });
    return;
  }
  send("opencode:status", {
    ...payload,
    providerId: OPENCODE_ID,
    providerName: "OpenCode",
  });
}

function selectActiveProvider(id) {
  const result = providers.select(id);
  if (!result.ok) return result;
  settings = {
    ...settings,
    providers: { ...(settings.providers || {}), activeId: providers.getActiveId() },
  };
  saveSettings(settings);
  if (activeSessionID) abortCustomSession(activeSessionID);
  activeSessionID = null;
  saveState({ ...loadState(), sessionID: null, model: preferredModel });
  emitSettings();
  emitConsoleModel();
  send("chat:reset", {});
  send("chat:busy", { busy: false });
  return result;
}

function refreshPreferredModel() {
  const override = parseModelOverride(settings.opencode?.modelOverride);
  const persisted = loadState().model;
  preferredModel = override || (persisted?.id && persisted?.providerID ? persisted : null);
  defaultModel = preferredModel ? `${preferredModel.providerID}/${preferredModel.id}` : null;
  emitConsoleModel();
}

function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" ")}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_PATH, `${line}\n`);
  } catch {
    /* ignore log failures */
  }
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  remoteServer?.broadcast(channel, payload);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
  } catch {
    return {};
  }
}

function saveState(state) {
  try {
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
  } catch {
    /* ignore */
  }
}

function memoryEnabled() {
  return settings?.chatMemory?.enabled !== false;
}

function beginChatBuffer(sessionID) {
  if (!sessionID) return;
  chatBuffers.set(sessionID, { text: "", reasoning: "", done: false });
  if (memoryEnabled()) chatMemory.setActive(sessionID);
}

function addChatDelta(sessionID, kind, text) {
  const buffer = chatBuffers.get(sessionID);
  if (!buffer || typeof text !== "string") return;
  buffer[kind] = (buffer[kind] || "") + text;
}

function finishChatBuffer(sessionID) {
  const buffer = chatBuffers.get(sessionID);
  if (!buffer || buffer.done) return null;
  buffer.done = true;
  const text = buffer.text.trim();
  const reasoning = buffer.reasoning.trim();
  if (!text && !reasoning) return null;
  const entry = {
    id: crypto.randomUUID(),
    role: "assistant",
    text: text || "(no text output)",
    reasoning: reasoning || null,
    timestamp: Date.now(),
  };
  if (memoryEnabled() && sessionID) {
    chatMemory.append(sessionID, [entry]);
    send("memory:updated", { sessionID });
  }
  return entry;
}

const customControllers = new Map();

function customConsoleMessages(provider, sessionID, currentText) {
  const limit = Math.min(Math.max(Number(settings.chatMemory?.historyLimit) || 20, 2), 100);
  const stored = memoryEnabled() && sessionID ? chatMemory.get(sessionID) : null;
  const history = stored?.messages || [];
  const messages = [];
  if (provider.systemPrompt) {
    messages.push({ role: "system", content: String(provider.systemPrompt).slice(0, 12000) });
  }
  const recent = history.slice(-limit);
  const last = recent[recent.length - 1];
  const alreadyStored = last?.role === "user" && last.text === currentText;
  for (const message of recent) {
    if (!["user", "assistant"].includes(message.role) || !message.text) continue;
    messages.push({ role: message.role, content: message.text });
  }
  if (currentText && !alreadyStored) messages.push({ role: "user", content: currentText });
  return messages;
}

async function sendToCustomProvider(provider, sessionID, text) {
  if (!provider) return { ok: false, error: "No provider selected" };
  if (customControllers.has(sessionID)) {
    return { ok: false, error: "A response is already streaming" };
  }
  const controller = new AbortController();
  customControllers.set(sessionID, controller);
  send("chat:busy", { busy: true, detail: `Thinking · ${provider.name}` });
  try {
    const messages = customConsoleMessages(provider, sessionID, text);
    await providers.stream(provider.id, messages, controller, (delta) => {
      if (delta.progress) {
        send("chat:activity", { tool: delta.progress, status: "running" });
      }
      if (delta.reasoning) {
        addChatDelta(sessionID, "reasoning", delta.reasoning);
        send("chat:delta", { text: delta.reasoning, kind: "reasoning", sessionID });
      }
      if (delta.text) {
        addChatDelta(sessionID, "text", delta.text);
        send("chat:delta", { text: delta.text, kind: "text", sessionID });
      }
    });
    finishChatBuffer(sessionID);
    send("chat:activity", { tool: null, status: "done" });
    send("chat:busy", { busy: false });
    send("chat:done", { sessionID, providerId: provider.id });
    return { ok: true, sessionID, providerId: provider.id };
  } catch (error) {
    const interrupted = controller.signal.aborted;
    finishChatBuffer(sessionID);
    if (memoryEnabled() && sessionID && !interrupted) {
      chatMemory.append(sessionID, [{ role: "error", text: String(error.message), timestamp: Date.now() }]);
      notifyMemory({ sessionID });
    }
    if (interrupted) {
      send("chat:busy", { busy: false, detail: "Interrupted" });
      send("chat:done", { sessionID, stopped: true });
    } else {
      log("Custom provider chat failed:", error.stack || error.message);
      send("chat:error", { message: error.message });
      send("chat:busy", { busy: false });
    }
    return { ok: interrupted, sessionID, error: interrupted ? null : error.message };
  } finally {
    if (customControllers.get(sessionID) === controller) customControllers.delete(sessionID);
  }
}

function abortCustomSession(sessionID) {
  const controller = customControllers.get(sessionID);
  if (!controller) return false;
  controller.abort();
  return true;
}

function notifyMemory(payload = {}) {
  send("memory:updated", payload);
}

const telegramReplyWaiters = new Map();

function settleTelegramReply(sessionID, result) {
  const waiter = telegramReplyWaiters.get(sessionID);
  if (!waiter) return;
  clearTimeout(waiter.timer);
  telegramReplyWaiters.delete(sessionID);
  waiter.resolve(result);
}

function observeTelegramAgentEvent(type, data) {
  const sessionID = data?.sessionID;
  if (!sessionID || sessionID !== telegramConnector?.getSessionID()) return;
  const waiter = telegramReplyWaiters.get(sessionID);
  if (!waiter) return;

  if (type === "session.text.delta") {
    const delta = typeof data.delta === "string" ? data.delta : "";
    if (!delta) return;
    addChatDelta(sessionID, "text", delta);
    waiter.text += delta;
    return;
  }
  if (type === "session.execution.succeeded" || type === "session.idle") {
    finishChatBuffer(sessionID);
    settleTelegramReply(sessionID, { ok: true, text: waiter.text.trim() });
    return;
  }
  if (type === "session.execution.interrupted") {
    finishChatBuffer(sessionID);
    settleTelegramReply(sessionID, { ok: true, text: waiter.text.trim() || "Interrupted" });
    return;
  }
  if (type === "session.execution.failed") {
    finishChatBuffer(sessionID);
    const error = data.error || {};
    settleTelegramReply(sessionID, { ok: false, error: String(error.message || error.name || "Agent request failed") });
  }
}

function waitForTelegramReply(sessionID, timeout) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      telegramReplyWaiters.delete(sessionID);
      resolve({ ok: false, error: "Timed out waiting for the agent" });
    }, timeout);
    telegramReplyWaiters.set(sessionID, { text: "", timer, resolve });
  });
}

async function telegramStatusReport() {
  const unit = settings?.telemetry?.temperatureUnit === "F" ? "F" : "C";
  const formatTemp = (value) => {
    if (value == null || !Number.isFinite(Number(value))) return "--";
    const converted = unit === "F" ? Number(value) * 1.8 + 32 : Number(value);
    return `${Math.round(converted)}°${unit}`;
  };
  let stats = null;
  try {
    const result = await collectStats();
    stats = result?.data || null;
  } catch {
    /* telemetry is optional in the status report */
  }
  return [
    "GOLIATH STATUS",
    `CPU ${formatTemp(stats?.cpu?.temp)} · ${stats?.cpu?.usage != null ? `${Math.round(stats.cpu.usage)}% load` : "load --"}`,
    `GPU ${formatTemp(stats?.gpu?.temp)}${stats?.gpu?.name ? ` · ${stats.gpu.name}` : ""}`,
    `RAM ${stats?.ram?.percent != null ? `${Math.round(stats.ram.percent)}%` : "--"}`,
    `Agent ${opencodeClient ? "online" : "offline"} · ${defaultModel || "model --"}`,
    settings?.telegram?.statusText || "GOLIATH online · ready",
  ].join("\n");
}

async function promptTelegramAgent(value, meta = {}) {
  const requestText = String(value || "").trim().slice(0, 12000);
  if (!requestText) return { ok: false, error: "Empty message" };
  let sessionID = telegramConnector?.getSessionID() || null;
  try {
    const { client } = await ensureOpenCode();
    if (!sessionID) {
      const created = await client.session.create({
        title: "Telegram Bridge",
        model: preferredModel || undefined,
        location: { directory: path.join(__dirname, "..") },
      });
      sessionID = created.id;
      telegramConnector?.setSessionID(sessionID);
    }
    beginChatBuffer(sessionID);
    if (memoryEnabled()) {
      chatMemory.append(sessionID, [{
        role: "user",
        text: requestText,
        timestamp: Date.now(),
        source: meta?.username ? `telegram:${meta.username}` : "telegram",
      }], { title: "Telegram Bridge" });
      notifyMemory({ sessionID });
    }
    const waiter = waitForTelegramReply(sessionID, settings?.telegram?.timeout || 120000);
    await client.session.prompt({ sessionID, text: requestText });
    return await waiter;
  } catch (error) {
    settleTelegramReply(sessionID, { ok: false, error: error.message });
    finishChatBuffer(sessionID);
    if (memoryEnabled() && sessionID) {
      chatMemory.append(sessionID, [{ role: "error", text: String(error.message), timestamp: Date.now() }]);
      notifyMemory({ sessionID });
    }
    log("Telegram agent relay failed:", error.stack || error.message);
    return { ok: false, error: error.message };
  }
}

function openCodeEntries(items) {
  const entries = [];
  for (const item of items || []) {
    const timestamp = Number(item.time?.created) || Date.now();
    if (item.type === "user" && typeof item.text === "string") {
      entries.push({ id: item.id, role: "user", text: item.text, timestamp });
      continue;
    }
    if (item.type !== "assistant" || !Array.isArray(item.content)) continue;
    const text = item.content
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n\n")
      .trim();
    const reasoning = item.content
      .filter((part) => part?.type === "reasoning" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n\n")
      .trim();
    if (!text && !reasoning) continue;
    entries.push({
      id: item.id,
      role: "assistant",
      text: text || "(no text output)",
      reasoning: reasoning || null,
      timestamp,
    });
  }
  return entries;
}

async function importOpenCodeHistory(sessionID, client) {
  if (!sessionID || !memoryEnabled() || !client?.message?.list) return null;
  try {
    const response = await client.message.list({
      sessionID,
      limit: Math.min(Math.max(Number(settings.chatMemory?.historyLimit) || 200, 20), 200),
      order: "desc",
    });
    const entries = openCodeEntries(response?.data).reverse();
    if (!entries.length) return null;
    const session = chatMemory.replace(sessionID, entries, { title: "GOLIATH Console" });
    chatMemory.setActive(sessionID);
    notifyMemory({ sessionID, imported: true });
    return session;
  } catch (error) {
    log("Chat memory import failed:", error.message);
    return null;
  }
}

// Attaching to it is far more reliable than spawning the (often stale) CLI on PATH.
function findDesktopCli() {
  try {
    const cliRoot = path.join(app.getPath("appData"), "ai.opencode.desktop", "cli");
    if (!fs.existsSync(cliRoot)) return null;
    const binary = process.platform === "win32" ? "opencode-cli.exe" : "opencode-cli";
    const versions = fs
      .readdirSync(cliRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .reverse();
    for (const version of versions) {
      const candidate = path.join(cliRoot, version, binary);
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch {
    /* ignore */
  }
  return null;
}

async function connectToService() {
  const { Service } = await import("@opencode/client/service");
  let endpoint = await Service.discover().catch(() => null);
  let attached = true;
  if (!endpoint) {
    // No running service: start one with the version-matched desktop CLI when available.
    const cli = findDesktopCli();
    endpoint = await Service.ensure(cli ? { command: [cli, "serve", "--service"] } : undefined);
    attached = false;
  }
  return { endpoint, attached, headers: Service.headers(endpoint) };
}

function parseModelOverride(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const [providerID, id] = value.trim().split("/", 2);
  return providerID && id ? { providerID, id } : null;
}

async function resolveModel(client, state) {
  const override = parseModelOverride(settings.opencode?.modelOverride) || parseModelOverride(process.env.GOLIATH_MODEL);
  if (override) return override;

  const configured = state.model;
  if (configured?.id && configured?.providerID) return configured;

  // Prefer the model of the most recently active session — it is known to work.
  try {
    const sessions = await client.session.list({ limit: 8 });
    for (const item of sessions.data || []) {
      const model = item.model;
      if (model?.id && model?.providerID) {
        return { id: model.id, providerID: model.providerID, variant: model.variant };
      }
    }
  } catch {
    /* fall through */
  }

  try {
    const model = await client.model.default();
    if (model?.id && model?.providerID) return { id: model.id, providerID: model.providerID };
  } catch {
    /* fall through */
  }
  return null;
}

async function ensureOpenCode() {
  if (opencodeClient) return { client: opencodeClient, url: opencodeUrl };
  if (opencodePromise) return opencodePromise;

  opencodePromise = (async () => {
    emitConsoleStatus({ status: "starting", detail: "Locating OpenCode service" });

    try {
      const { endpoint, attached, headers } = await connectToService();
      const { OpenCode } = await import("@opencode/client");
      const client = OpenCode.make({ baseUrl: endpoint.url, headers });
      opencodeClient = client;
      opencodeUrl = endpoint.url;

      const state = loadState();
      const model = await resolveModel(client, state);
      preferredModel = model;
      defaultModel = model ? `${model.providerID}/${model.id}` : null;
      opencodeAttached = attached;

      activeSessionID = state.sessionID || null;
      if (activeSessionID) {
        try {
          await client.session.get({ sessionID: activeSessionID });
        } catch {
          activeSessionID = null;
        }
      }

      if (activeSessionID && settings.chatMemory?.importOpenCodeHistory !== false) {
        await importOpenCodeHistory(activeSessionID, client);
      }

      if (eventLoopClient !== client) {
        eventLoopClient = client;
        startEventLoop(client);
      }

      registerGoliathMcp(client)
        .then((result) => log("GOLIATH MCP registration", result))
        .catch((error) => log("GOLIATH MCP registration failed:", error.message));

      log("OpenCode connected", {
        url: endpoint.url,
        attached,
        model: defaultModel,
        session: activeSessionID,
      });
      emitConsoleStatus({
        status: "online",
        detail: opencodeDetailText(),
        url: endpoint.url,
        model: defaultModel,
        sessionID: activeSessionID,
      });
      return { client, url: endpoint.url };
    } catch (error) {
      log("OpenCode failed to connect:", error.stack || error.message);
      emitConsoleStatus({ status: "error", detail: error.message });
      opencodeClient = null;
      throw error;
    } finally {
      opencodePromise = null;
    }
  })();

  return opencodePromise;
}

const WATCHED_EVENTS = [
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.idle",
  "session.text.delta",
  "session.text.ended",
  "session.reasoning.delta",
  "session.tool.called",
  "session.tool.progress",
  "session.tool.success",
  "session.tool.failed",
  "permission.asked",
  "session.model.selected",
];

function toolName(event) {
  const data = event.data || {};
  const tool = data.tool || data.name || data.id;
  return typeof tool === "string" ? tool : "tool";
}

async function startEventLoop(client) {
  let needsOnlineStatus = false;
  while (opencodeClient === client) {
    try {
      for await (const event of client.event.subscribe({ types: WATCHED_EVENTS })) {
        if (opencodeClient !== client) return;
        if (needsOnlineStatus) {
          needsOnlineStatus = false;
          emitConsoleStatus({
            status: "online",
            detail: opencodeDetailText(),
            url: opencodeUrl,
            model: defaultModel,
            sessionID: activeSessionID,
          });
        }
        const data = event.data || {};
        const telegramSessionID = telegramConnector?.getSessionID() || null;
        const isTelegramSession = Boolean(telegramSessionID && data.sessionID === telegramSessionID);
        observeTelegramAgentEvent(event.type, data);
        // Telegram owns its own agent session and reply stream; do not leak it into the chat console.
        if (isTelegramSession && event.type !== "permission.asked") continue;
        // Never forward other sessions' events — including while no session is selected.
        if (data.sessionID && data.sessionID !== activeSessionID && !isTelegramSession) continue;

        switch (event.type) {
          case "session.text.delta":
            addChatDelta(data.sessionID, "text", data.delta || "");
            send("chat:delta", { text: data.delta || "", kind: "text", sessionID: data.sessionID });
            break;
          case "session.text.ended":
            // Final text is already delivered via deltas; use this as a completion hint.
            send("chat:activity", { tool: null, status: "done" });
            break;
          case "session.reasoning.delta":
            addChatDelta(data.sessionID, "reasoning", data.delta || "");
            send("chat:delta", { text: data.delta || "", kind: "reasoning", sessionID: data.sessionID });
            break;
          case "session.execution.started":
            send("chat:busy", { busy: true, detail: "Processing" });
            break;
          case "session.execution.succeeded":
            finishChatBuffer(data.sessionID);
            send("chat:activity", { tool: null, status: "done" });
            send("chat:busy", { busy: false });
            send("chat:done", { sessionID: data.sessionID });
            break;
          case "session.execution.failed": {
            finishChatBuffer(data.sessionID);
            const error = data.error || {};
            const message = error.message || error.name || "OpenCode request failed";
            if (memoryEnabled() && data.sessionID) {
              chatMemory.append(data.sessionID, [{ role: "error", text: String(message), timestamp: Date.now() }]);
            }
            send("chat:error", { message: String(message) });
            send("chat:busy", { busy: false });
            break;
          }
          case "session.execution.interrupted":
            finishChatBuffer(data.sessionID);
            send("chat:busy", { busy: false, detail: "Interrupted" });
            break;
          case "session.idle":
            finishChatBuffer(data.sessionID);
            send("chat:busy", { busy: false });
            send("chat:done", { sessionID: data.sessionID });
            break;
          case "session.tool.called":
            send("chat:activity", { tool: toolName(event), status: "running" });
            break;
          case "session.tool.success":
          case "session.tool.failed":
            send("chat:activity", {
              tool: toolName(event),
              status: event.type === "session.tool.success" ? "done" : "error",
            });
            break;
          case "permission.asked": {
            const fullToolAccess = settings?.opencode?.toolPermissionMode === "full";
            if (fullToolAccess && opencodeClient && data.sessionID && data.id) {
              opencodeClient.permission
                .reply({ sessionID: data.sessionID, requestID: data.id, decision: "always" })
                .then(() => {
                  send("chat:activity", { tool: "permissions", status: "done", detail: "Auto-approved" });
                  log("OpenCode tool request auto-approved", { action: data.action, sessionID: data.sessionID });
                })
                .catch((error) => log("OpenCode auto-approval failed:", error.message));
              break;
            }
            send("permission:request", {
              requestID: data.id,
              sessionID: data.sessionID,
              action: data.action,
              resources: data.resources,
              message: data.message,
            });
            break;
          }
          case "session.model.selected":
            if (data.model) {
              const model = typeof data.model === "string" ? data.model : data.model.modelID || data.model.id;
              if (model) {
                defaultModel = model;
                emitConsoleStatus({ status: "online", model, sessionID: activeSessionID });
              }
            }
            break;
          default:
            break;
        }
      }
    } catch (error) {
      log("Event stream disconnected:", error.message);
    }
    if (opencodeClient !== client) return;
    await sleep(1500);
    if (opencodeClient === client) {
      needsOnlineStatus = true;
      emitConsoleStatus({ status: "reconnecting", detail: "Reconnecting to event stream" });
    }
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: "#05070d",
    frame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const url = isDev
    ? process.env.ELECTRON_START_URL
    : `file://${path.join(__dirname, "..", "dist", "index.html").replace(/\\/g, "/")}`;
  mainWindow.loadURL(url);
  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    applyAppearanceWindowSettings();
    if (isDev) mainWindow.webContents.openDevTools({ mode: "detach" });
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (webContents !== mainWindow?.webContents) return callback(false);
    if (permission === "media") return callback(true);
    return callback(false);
  });
  createWindow();
  telegramConnector?.start();

  remoteServer = new RemoteServer({
    users: userStore,
    invoke: invokeForRemote,
    onSocketClosed: (terminalId) => terminalManager.destroy(terminalId),
    logger: log,
    certPath: CERT_PATH,
  });
  syncRemoteServer().catch((error) => log("Remote listener failed to start:", error.message));

  cloudflareTunnel = new CloudflareTunnelManager({
    filePath: CLOUDFLARE_PATH,
    appPath: app.getAppPath(),
    logger: log,
    onStatus: (status) => send("cloudflare:status", status),
  });
  if (cloudflareTunnel.config.autoStart) {
    cloudflareTunnel
      .start()
      .catch((error) => log("Cloudflare tunnel auto-start failed:", error.message));
  }
});
app.on("before-quit", () => {
  if (cloudflareTunnel?.status().running) cloudflareTunnel.stop().catch(() => {});
});
app.on("window-all-closed", () => app.quit());
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

function loadFaces() {
  try {
    const parsed = JSON.parse(fs.readFileSync(FACES_PATH, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFaces(faces) {
  try {
    fs.writeFileSync(FACES_PATH, JSON.stringify(faces, null, 2));
  } catch (error) {
    log("Failed to save face profiles:", error.message);
  }
}

const IPC_HANDLERS = {
  "stats:get": async () => {
    try {
      return { ok: true, data: await collectStats() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  },

  "domain:status": () => ({ ok: true, data: domainMonitor.snapshot() }),

  "domain:check": async () => {
    const data = await domainMonitor.checkAll();
    return { ok: true, data };
  },

  "agent:skills": async () => {
    try {
      if (!permissionAllowed("agentTools")) {
        return { ok: false, error: "Agent tools are disabled in Permissions", skills: [] };
      }
      if (activeCustomProvider()) {
        return { ok: false, error: "Skills are available with the OpenCode provider", skills: [] };
      }
      const { client } = await ensureOpenCode();
      const result = await client.skill.list({ location: openCodeLocation() });
      return publicSkills(result);
    } catch (error) {
      return { ok: false, error: error.message, skills: [] };
    }
  },

  "agent:skill-activate": async (_event, payload) => {
    try {
      if (!permissionAllowed("agentTools")) return { ok: false, error: "Agent tools are disabled in Permissions" };
      if (activeCustomProvider()) {
        return { ok: false, error: "Skills are available with the OpenCode provider" };
      }
      const id = typeof payload === "string" ? payload : payload?.id;
      if (typeof id !== "string" || !id.trim()) return { ok: false, error: "Skill id required" };
      const { client } = await ensureOpenCode();
      let sessionID = activeSessionID;
      if (!sessionID) {
        const created = await client.session.create({
          title: "GOLIATH Console",
          model: preferredModel || undefined,
          location: openCodeLocation(),
        });
        sessionID = created.id;
        activeSessionID = sessionID;
        saveState({ sessionID, model: preferredModel });
        send("chat:session", { sessionID });
        emitConsoleModel();
      }
      await client.experimental.session.skill({ sessionID, id: id.trim(), resume: true });
      send("agent:action", { type: "skill", id: id.trim(), sessionID });
      return { ok: true, sessionID, id: id.trim() };
    } catch (error) {
      log("Skill activation failed:", error.message);
      return { ok: false, error: error.message };
    }
  },

  "agent:mcp-list": async () => {
    try {
      if (!permissionAllowed("agentTools")) {
        return { ok: false, error: "Agent tools are disabled in Permissions", servers: [] };
      }
      const { client } = await ensureOpenCode();
      const result = await client.mcp.list({ location: openCodeLocation() });
      return { ok: true, location: result?.location || null, servers: result?.data || [] };
    } catch (error) {
      return { ok: false, error: error.message, servers: [] };
    }
  },

  "agent:mcp-connect": async (_event, server) => {
    try {
      if (!permissionAllowed("agentTools")) return { ok: false, error: "Agent tools are disabled in Permissions" };
      const { client } = await ensureOpenCode();
      const name = typeof server === "string" ? server : server?.name;
      if (typeof name !== "string" || !name.trim()) return { ok: false, error: "Server name required" };
      await client.experimental.mcp.connect({ server: name.trim(), location: openCodeLocation() });
      return { ok: true, name: name.trim() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  },

  "agent:mcp-disconnect": async (_event, server) => {
    try {
      if (!permissionAllowed("agentTools")) return { ok: false, error: "Agent tools are disabled in Permissions" };
      const { client } = await ensureOpenCode();
      const name = typeof server === "string" ? server : server?.name;
      if (typeof name !== "string" || !name.trim()) return { ok: false, error: "Server name required" };
      await client.experimental.mcp.disconnect({ server: name.trim(), location: openCodeLocation() });
      return { ok: true, name: name.trim() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  },

  "agent:mcp-install": async () => {
    try {
      if (!permissionAllowed("agentTools")) return { ok: false, error: "Agent tools are disabled in Permissions" };
      const { client } = await ensureOpenCode();
      return await registerGoliathMcp(client);
    } catch (error) {
      return { ok: false, error: error.message };
    }
  },

  "agent:mcp-status": () => ({
    ok: true,
    permissionGranted: permissionAllowed("agentTools"),
    enabled: permissionAllowed("agentTools") && settings.agentTools?.goliathMcp?.enabled !== false,
    autoRegister: settings.agentTools?.goliathMcp?.autoRegister !== false,
    ...(goliathMcp?.info() || { running: false, url: null, name: "goliath", toolCount: 0 }),
  }),

  "opencode:init": async () => {
    try {
      const custom = activeCustomProvider();
      if (custom) {
        emitConsoleModel();
        return {
          ok: true,
          sessionID: activeSessionID,
          model: consoleModelLabel(),
          providerId: custom.id,
          providerName: custom.name,
          providerCount: providers.snapshot().providers.length,
          custom: true,
        };
      }
      const { client } = await ensureOpenCode();
      emitConsoleModel();
      return {
        ok: true,
        sessionID: activeSessionID,
        model: defaultModel,
        providerId: OPENCODE_ID,
        providerName: "OpenCode",
        providerCount: (await client.provider.list().catch(() => ({ data: [] })))?.data?.length || 0,
      };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  },

  "chat:send": async (_event, text) => {
    try {
      if (typeof text !== "string" || !text.trim()) return { ok: false, error: "Empty message" };
      const requestText = text.trim();
      const customProvider = activeCustomProvider();
      if (customProvider) {
        if (!customProvider.enabled) return { ok: false, error: "This provider is disabled" };
        if (!activeSessionID) {
          activeSessionID = `custom_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
          saveState({ ...loadState(), sessionID: activeSessionID });
          send("chat:session", { sessionID: activeSessionID });
          emitConsoleModel();
        }
        beginChatBuffer(activeSessionID);
        if (memoryEnabled()) {
          chatMemory.append(activeSessionID, [{ role: "user", text: requestText, timestamp: Date.now() }], {
            title: `${customProvider.name} Console`,
          });
          notifyMemory({ sessionID: activeSessionID });
        }
        return await sendToCustomProvider(customProvider, activeSessionID, requestText);
      }
      const { client } = await ensureOpenCode();
      if (!activeSessionID) {
        const created = await client.session.create({
          title: "GOLIATH Console",
          model: preferredModel || undefined,
          location: { directory: path.join(__dirname, "..") },
        });
        activeSessionID = created.id;
        saveState({ sessionID: activeSessionID, model: preferredModel });
        send("chat:session", { sessionID: activeSessionID });
      }
      beginChatBuffer(activeSessionID);
      if (memoryEnabled()) {
        chatMemory.append(activeSessionID, [{ role: "user", text: requestText, timestamp: Date.now() }], {
          title: "GOLIATH Console",
        });
        notifyMemory({ sessionID: activeSessionID });
      }
      send("chat:busy", { busy: true, detail: "Thinking" });
      await client.session.prompt({ sessionID: activeSessionID, text: requestText });
      return { ok: true, sessionID: activeSessionID };
    } catch (error) {
      finishChatBuffer(activeSessionID);
      if (memoryEnabled() && activeSessionID) {
        chatMemory.append(activeSessionID, [{ role: "error", text: String(error.message), timestamp: Date.now() }]);
        notifyMemory({ sessionID: activeSessionID });
      }
      log("chat:send failed:", error.stack || error.message);
      send("chat:error", { message: error.message });
      send("chat:busy", { busy: false });
      return { ok: false, error: error.message };
    }
  },

  "chat:new-session": async () => {
    if (activeSessionID) abortCustomSession(activeSessionID);
    activeSessionID = null;
    saveState({ ...loadState(), sessionID: null, model: preferredModel });
    refreshPreferredModel();
    send("chat:reset", {});
    send("chat:busy", { busy: false });
    return { ok: true };
  },

  "chat:interrupt": async () => {
    if (!activeSessionID) return { ok: false, error: "No active session" };
    if (activeCustomProvider()) {
      const aborted = abortCustomSession(activeSessionID);
      return aborted
        ? { ok: true }
        : { ok: false, error: "No active provider response" };
    }
    if (!opencodeClient) return { ok: false, error: "OpenCode is offline" };
    try {
      await opencodeClient.session.interrupt({ sessionID: activeSessionID });
      send("chat:busy", { busy: false, detail: "Interrupted" });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  },

  "permission:reply": async (_event, { requestID, sessionID, decision }) => {
    if (!opencodeClient || !sessionID || !requestID) return { ok: false, error: "Missing permission context" };
    try {
      await opencodeClient.permission.reply({ sessionID, requestID, decision });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  },

  "memory:list": () => ({
    ok: true,
    enabled: memoryEnabled(),
    activeSessionID: chatMemory.getActiveSessionID(),
    sessions: chatMemory.summaries(),
  }),

  "memory:get": (_event, sessionID) => {
    const session = chatMemory.get(sessionID);
    return session ? { ok: true, session } : { ok: false, error: "Memory session not found" };
  },

  "memory:search": (_event, payload) => {
    const query = typeof payload === "string" ? payload : payload?.query;
    const limit = typeof payload === "object" ? payload?.limit : 40;
    return { ok: true, results: chatMemory.search(query, limit || 40) };
  },

  "memory:remove": (_event, sessionID) => {
    const result = chatMemory.remove(sessionID);
    if (result.ok) notifyMemory({ removed: sessionID });
    return result;
  },

  "memory:clear": () => {
    const result = chatMemory.clear();
    notifyMemory({ cleared: true });
    return result;
  },

  "chat:select-session": async (_event, sessionID) => {
    if (typeof sessionID !== "string" || !sessionID.trim()) return { ok: false, error: "Session required" };
    if (sessionID.startsWith("custom_")) {
      const session = chatMemory.get(sessionID);
      if (!session) return { ok: false, error: "Memory session not found" };
      if (activeSessionID && activeSessionID !== sessionID) abortCustomSession(activeSessionID);
      activeSessionID = sessionID;
      saveState({ ...loadState(), sessionID });
      chatMemory.setActive(sessionID);
      send("chat:reset", {});
      send("chat:session", { sessionID });
      emitConsoleModel();
      notifyMemory({ sessionID });
      return { ok: true, session };
    }
    try {
      const { client } = await ensureOpenCode();
      const info = await client.session.get({ sessionID });
      activeSessionID = sessionID;
      if (info?.model?.id && info?.model?.providerID) {
        preferredModel = { id: info.model.id, providerID: info.model.providerID, variant: info.model.variant };
        defaultModel = `${preferredModel.providerID}/${preferredModel.id}`;
      }
      saveState({ sessionID, model: preferredModel });
      if (settings.chatMemory?.importOpenCodeHistory !== false) {
        await importOpenCodeHistory(sessionID, client);
      }
      chatMemory.setActive(sessionID);
      send("chat:reset", {});
      send("chat:session", { sessionID });
      send("opencode:model", {
        model: defaultModel,
        sessionID,
        detail: opencodeDetailText(),
      });
      notifyMemory({ sessionID });
      return { ok: true, session: chatMemory.get(sessionID) };
    } catch (error) {
      log("Session recall failed:", error.message);
      return { ok: false, error: error.message };
    }
  },

  "chat:import-history": async () => {
    if (!activeSessionID) return { ok: false, error: "No active session" };
    const { client } = await ensureOpenCode();
    const session = await importOpenCodeHistory(activeSessionID, client);
    return session
      ? { ok: true, session }
      : { ok: false, error: "No importable messages found" };
  },

  "app:window": (_event, action) => {
    if (!mainWindow) return { ok: false, error: "Window not ready" };
    if (action === "minimize") {
      mainWindow.minimize();
      return { ok: true };
    }
    if (action === "maximize") {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
      return { ok: true };
    }
    if (action === "close") {
      mainWindow.close();
      return { ok: true };
    }
    if (action && typeof action === "object" && action.type === "resolution") {
      return applyResolutionProfile(action.profile);
    }
    if (action && typeof action === "object" && action.type === "display") {
      const result = applyDisplaySelection(action.displayId);
      if (result.ok && result.fallback) {
        settings = {
          ...settings,
          appearance: { ...settings.appearance, displayId: result.displayId },
        };
        saveSettings(settings);
        emitSettings();
      }
      return result;
    }
    return { ok: false, error: "Unknown window action" };
  },

  "app:displays": () => ({
    ok: true,
    displays: listDisplays(),
    primaryDisplayId: screen.getPrimaryDisplay().id,
  }),

  "app:info": () => ({
    version: app.getVersion(),
    displayVersion: "1.2",
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    node: process.versions.node,
    remote: remoteServer?.getInfo().running || false,
  }),

  "gmail:status": (_event, payload) => gmail.status(payload || {}),
  "gmail:connect": async (_event, payload) => gmail.connect(payload || {}),
  "gmail:disconnect": (_event, payload) => gmail.disconnect(payload || {}),
  "gmail:refresh": async (_event, payload) => gmail.refresh(payload || {}),

  "faces:list": () => loadFaces(),

  "faces:add": (_event, profile) => {
    const signature = profile?.signature;
    if (typeof profile?.name !== "string" || !profile.name.trim() || !Array.isArray(signature) || !signature.length) {
      return { ok: false, error: "A name and a captured face signature are required" };
    }
    const faces = loadFaces();
    const entry = {
      id: `face_${Date.now().toString(36)}`,
      name: profile.name.trim().slice(0, 48),
      signature: signature.map((value) => Number(value)),
      createdAt: Date.now(),
    };
    faces.push(entry);
    saveFaces(faces);
    return { ok: true, profile: entry, faces };
  },

  "faces:remove": (_event, id) => {
    const faces = loadFaces().filter((face) => face.id !== id);
    saveFaces(faces);
    return { ok: true, faces };
  },

  "faces:rename": (_event, { id, name }) => {
    if (typeof name !== "string" || !name.trim()) return { ok: false, error: "Name required" };
    const faces = loadFaces().map((face) => (face.id === id ? { ...face, name: name.trim().slice(0, 48) } : face));
    saveFaces(faces);
    return { ok: true, faces };
  },

  "settings:get": () => structuredClone(settings),

  "settings:set": (_event, patch) => {
    if (!isPlainObject(patch)) return { ok: false, error: "Invalid settings patch" };
    settings = deepMerge(settings, patch);
    saveSettings(settings);
    if (Object.prototype.hasOwnProperty.call(patch, "opencode")) refreshPreferredModel();
    if (Object.prototype.hasOwnProperty.call(patch, "chatMemory")) {
      chatMemory.configure(settings.chatMemory || {});
      notifyMemory({ settings: true });
    }
    if (Object.prototype.hasOwnProperty.call(patch, "hermes")) hermes.configure(settings.hermes || {});
    if (Object.prototype.hasOwnProperty.call(patch, "telegram")) telegramConnector?.configure(settings.telegram || {});
    if (Object.prototype.hasOwnProperty.call(patch, "telemetry") && Object.prototype.hasOwnProperty.call(patch.telemetry || {}, "domains")) {
      domainMonitor.configure(settings.telemetry?.domains);
    }
    if (Object.prototype.hasOwnProperty.call(patch, "agentTools")) {
      if (settings.agentTools?.goliathMcp?.enabled === false) {
        goliathMcp?.stop().catch(() => {});
      } else if (opencodeClient) {
        registerGoliathMcp(opencodeClient).catch((error) => log("GOLIATH MCP update failed:", error.message));
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, "providers")) {
      const requested = patch.providers?.activeId;
      settings = {
        ...settings,
        providers: { ...(settings.providers || {}), activeId: providers.getActiveId() },
      };
      if (requested && requested !== providers.getActiveId()) {
        const result = selectActiveProvider(requested);
        if (!result.ok) {
          emitSettings();
          return { ok: false, error: result.error, settings: structuredClone(settings) };
        }
        settings = deepMerge(settings, { providers: { activeId: providers.getActiveId() } });
        saveSettings(settings);
      }
    }
    emitSettings();
    if (Object.prototype.hasOwnProperty.call(patch, "remote")) {
      syncRemoteServer().catch((error) => log("Remote settings update failed:", error.message));
    }
    return { ok: true, settings: structuredClone(settings) };
  },

  "settings:reset": () => {
    settings = structuredClone(DEFAULT_SETTINGS);
    saveSettings(settings);
    chatMemory.configure(settings.chatMemory || {});
    hermes.configure(settings.hermes || {});
    telegramConnector?.configure(settings.telegram || {});
    domainMonitor.configure(settings.telemetry?.domains);
    if (activeSessionID) abortCustomSession(activeSessionID);
    providers.resetSelection();
    settings = {
      ...settings,
      providers: { ...(settings.providers || {}), activeId: providers.getActiveId() },
    };
    activeSessionID = null;
    saveState({ ...loadState(), sessionID: null, model: preferredModel });
    send("chat:reset", {});
    refreshPreferredModel();
    notifyMemory({ settings: true });
    applyAppearanceWindowSettings();
    emitSettings();
    syncRemoteServer().catch((error) => log("Remote reset failed:", error.message));
    return { ok: true, settings: structuredClone(settings) };
  },

  "app:open-external": (_event, url) => {
    if (typeof url === "string" && /^https?:\/\//.test(url)) shell.openExternal(url);
  },

  "app:open-path": (_event, payload) => {
    if (!permissionAllowed("localFiles")) return { ok: false, error: "Local folder access is disabled in Permissions" };
    const id = typeof payload === "string" ? "" : payload?.id;
    let target = typeof payload === "string" ? payload : payload?.path;
    if (id) {
      const project = (settings.projects?.items || []).find((item) => item.id === id);
      if (!project) return { ok: false, error: "Project not found" };
      target = project.path;
    }
    if (typeof target !== "string" || !target.trim()) return { ok: false, error: "A local path is required" };
    let resolved;
    try {
      resolved = path.resolve(target.trim());
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        return { ok: false, error: "Folder does not exist on this machine" };
      }
    } catch (error) {
      return { ok: false, error: error.message };
    }
    shell.openPath(resolved);
    return { ok: true, path: resolved };
  },

  "app:pick-folder": async () => {
    if (!permissionAllowed("localFiles")) return { ok: false, error: "Local folder access is disabled in Permissions" };
    if (!mainWindow) return { ok: false, error: "Window not ready" };
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openDirectory", "createDirectory"],
      title: "Add a GOLIATH project folder",
    });
    if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true };
    return { ok: true, path: result.filePaths[0] };
  },

  "app:open-log": () => {
    if (fs.existsSync(LOG_PATH)) shell.showItemInFolder(LOG_PATH);
    return { ok: true, path: LOG_PATH };
  },

  "term:create": (_event, options) => terminalManager.create("main", options || {}),
  "term:input": (_event, data) => terminalManager.input("main", data),
  "term:resize": (_event, { cols, rows }) => terminalManager.resize("main", cols, rows),
  "term:abort": () => terminalManager.abort("main"),
  "term:destroy": () => {
    terminalManager.destroy("main");
    return { ok: true };
  },

  "workflow:list": () => workflowManager.list(),
  "workflow:save": (_event, payload) => workflowManager.saveWorkflow(payload),
  "workflow:remove": (_event, id) => workflowManager.remove(id),
  "workflow:run": (_event, id) => workflowManager.run(id),
  "workflow:stop": (_event, id) => workflowManager.stop(id),
  "workflow:clear-history": () => workflowManager.clearHistory(),

  "cron:list": () => cronManager.list(),
  "cron:preview": (_event, expression) => cronManager.preview(expression),
  "cron:save": (_event, payload) => cronManager.saveJob(payload),
  "cron:remove": (_event, id) => cronManager.remove(id),
  "cron:run": (_event, id) => cronManager.run(id, true),
  "cron:toggle": (_event, payload) => cronManager.toggle(payload?.id, payload?.enabled),
  "cron:clear-history": () => cronManager.clearHistory(),

  "queue:list": () => queueManager.list(),
  "queue:add": (_event, payload) => queueManager.add(payload),
  "queue:update": (_event, payload) => queueManager.update(payload?.id, payload),
  "queue:remove": (_event, id) => queueManager.remove(id),
  "queue:move": (_event, payload) => queueManager.move(payload?.id, payload?.direction),
  "queue:requeue": (_event, id) => queueManager.requeue(id),
  "queue:cancel": (_event, id) => queueManager.cancel(id),
  "queue:pause": (_event, paused) => queueManager.pause(paused),
  "queue:configure": (_event, payload) => queueManager.configure(payload),
  "queue:clear-completed": () => queueManager.clearCompleted(),
  "queue:clear-all": () => queueManager.clearAll(),

  "providers:list": () => providers.list(),
  "providers:status": () => ({
    ok: true,
    activeId: providers.getActiveId(),
    activeProvider: providers.activeProvider()
      ? publicProvider(providers.activeProvider())
      : null,
    providers: providers.list().providers,
  }),
  "providers:config": (_event, id) => providers.publicConfig(id),
  "providers:save": (_event, payload) => {
    const result = providers.saveProvider(payload);
    if (result.ok && providers.getActiveId() === result.provider.id) emitConsoleModel();
    return result;
  },
  "providers:remove": (_event, id) => {
    const result = providers.removeProvider(id);
    if (result.ok && providers.getActiveId() === OPENCODE_ID) {
      settings = {
        ...settings,
        providers: { ...(settings.providers || {}), activeId: OPENCODE_ID },
      };
      saveSettings(settings);
      emitConsoleModel();
    }
    return result;
  },
  "providers:select": (_event, id) => selectActiveProvider(id),
  "providers:models": (_event, selector) => providers.listModels(selector),
  "providers:test": (_event, selector) => providers.test(selector),
  "providers:abort": (_event, id) => providers.abort(id),

  "hermes:list": () => hermes.list(),
  "hermes:status": () => hermes.status(),
  "hermes:models": () => hermes.listModels(),
  "hermes:test": (_event, payload) => hermes.test(payload || {}),
  "hermes:configure": (_event, payload) => {
    if (!isPlainObject(payload)) return { ok: false, error: "Invalid Hermes configuration" };
    settings = deepMerge(settings, { hermes: payload });
    saveSettings(settings);
    hermes.configure(settings.hermes);
    emitSettings();
    return { ok: true, status: hermes.status(), settings: structuredClone(settings) };
  },
  "hermes:session-new": () => hermes.newSession(),
  "hermes:session-select": (_event, sessionID) => hermes.selectSession(sessionID),
  "hermes:session-remove": (_event, sessionID) => hermes.removeSession(sessionID),
  "hermes:session-clear": () => hermes.clearSessions(),
  "hermes:session-get": (_event, sessionID) => hermes.getSession(sessionID),
  "hermes:send": (_event, payload) => hermes.send(payload),
  "hermes:abort": (_event, sessionID) => hermes.abort(sessionID),

  "telegram:list": () => telegramConnector.list(),
  "telegram:status": () => telegramConnector.status(),
  "telegram:history": () => telegramConnector.history(),
  "telegram:config": () => ({
    ok: true,
    config: telegramConnector.publicConfig(),
    status: telegramConnector.status(),
  }),
  "telegram:configure": (_event, payload) => {
    if (!isPlainObject(payload)) return { ok: false, error: "Invalid Telegram configuration" };
    settings = deepMerge(settings, { telegram: payload });
    saveSettings(settings);
    const result = telegramConnector.configure(settings.telegram);
    emitSettings();
    return { ...result, settings: structuredClone(settings) };
  },
  "telegram:test": () => telegramConnector.test(),
  "telegram:send": (_event, payload) =>
    telegramConnector.sendText(
      typeof payload === "string" ? payload : payload?.text,
      typeof payload === "string" ? null : payload?.chatId
    ),
  "telegram:clear": () => telegramConnector.clearHistory(),

  "remote:info": () => remoteServer?.getInfo() || {
    running: false,
    enabled: settings?.remote?.enabled !== false,
    host: settings?.remote?.host || "0.0.0.0",
    port: Number(settings?.remote?.port) || 8443,
    url: null,
    lanUrls: [],
    https: { enabled: settings?.remote?.enabled !== false, running: false },
    http: {
      enabled: settings?.remote?.httpEnabled === true,
      running: false,
      port: Number(settings?.remote?.httpPort) || 8080,
      url: null,
      lanUrls: [],
    },
    sessions: 0,
    clients: 0,
  },
  "remote:users": () => ({ ok: true, users: userStore.list() }),
  "remote:user-add": (_event, payload) => userStore.create(payload || {}),
  "remote:user-remove": (_event, id) => userStore.remove(id),
  "remote:user-password": (_event, payload) =>
    userStore.setPassword(payload?.id, payload?.password, payload?.forceChange),
  "remote:user-role": (_event, payload) => userStore.setRole(payload?.id, payload?.role),
  "remote:cert-regenerate": async () => {
    if (!remoteServer) return { ok: false, error: "Remote server is not available" };
    return { ok: true, info: await remoteServer.regenerateCertificate() };
  },

  "cloudflare:status": () => cloudflareTunnel?.status() || { running: false },
  "cloudflare:config": () => ({
    ok: true,
    config: cloudflareTunnel?.publicConfig() || {},
    binary: cloudflareTunnel?.binaryInfo() || { available: false, path: null, version: null },
  }),
  "cloudflare:configure": (_event, payload) =>
    cloudflareTunnel?.configure(payload || {}) || { ok: false, error: "Tunnel manager is not available" },
  "cloudflare:secret": (_event, payload) =>
    cloudflareTunnel?.setSecret(payload?.kind, payload?.value) ||
    { ok: false, error: "Tunnel manager is not available" },
  "cloudflare:start": () =>
    cloudflareTunnel?.start().then(
      (status) => ({ ok: true, status }),
      (error) => ({ ok: false, error: error.message })
    ) || Promise.resolve({ ok: false, error: "Tunnel manager is not available" }),
  "cloudflare:stop": async () => {
    if (!cloudflareTunnel) return { ok: false, error: "Tunnel manager is not available" };
    await cloudflareTunnel.stop();
    return { ok: true };
  },
  "cloudflare:restart": () =>
    cloudflareTunnel?.restart().then(
      (status) => ({ ok: true, status }),
      (error) => ({ ok: false, error: error.message })
    ) || Promise.resolve({ ok: false, error: "Tunnel manager is not available" }),
};

for (const [channel, handler] of Object.entries(IPC_HANDLERS)) {
  ipcMain.handle(channel, handler);
}

function invokeForRemote(method, params, context) {
  if (method.startsWith("term:")) {
    const id = context?.terminalId || "remote";
    switch (method) {
      case "term:create":
        return terminalManager.create(id, params || {});
      case "term:input":
        return terminalManager.input(id, params);
      case "term:resize":
        return terminalManager.resize(id, params?.cols, params?.rows);
      case "term:abort":
        return terminalManager.abort(id);
      case "term:destroy":
        terminalManager.destroy(id);
        return { ok: true };
      default:
        break;
    }
  }
  // Remote clients cannot manipulate the desktop window or reveal local file paths.
  if (
    method === "app:window" ||
    method === "app:displays" ||
    method === "app:open-log" ||
    method === "app:open-path" ||
    method === "app:pick-folder" ||
    method === "settings:reset" ||
    method === "domain:check" ||
    method === "agent:skill-activate" ||
    method === "agent:mcp-connect" ||
    method === "agent:mcp-disconnect" ||
    method === "agent:mcp-install" ||
    method === "gmail:connect" ||
    method === "gmail:disconnect" ||
    method === "workflow:save" ||
    method === "workflow:remove" ||
    method === "workflow:run" ||
    method === "workflow:stop" ||
    method === "workflow:clear-history" ||
    method === "cron:save" ||
    method === "cron:remove" ||
    method === "cron:run" ||
    method === "cron:toggle" ||
    method === "cron:clear-history" ||
    method === "queue:add" ||
    method === "queue:update" ||
    method === "queue:remove" ||
    method === "queue:move" ||
    method === "queue:requeue" ||
    method === "queue:cancel" ||
    method === "queue:pause" ||
    method === "queue:configure" ||
    method === "queue:clear-completed" ||
    method === "queue:clear-all" ||
    method === "providers:config" ||
    method === "providers:save" ||
    method === "providers:remove" ||
    method === "providers:select" ||
    method === "providers:models" ||
    method === "providers:test" ||
    method === "providers:abort" ||
    method === "hermes:configure" ||
    method === "hermes:session-new" ||
    method === "hermes:session-select" ||
    method === "hermes:session-remove" ||
    method === "hermes:session-clear" ||
    method === "hermes:send" ||
    method === "hermes:abort" ||
    method === "hermes:test" ||
    method === "hermes:models" ||
    method === "telegram:config" ||
    method === "telegram:configure" ||
    method === "telegram:test" ||
    method === "telegram:send" ||
    method === "telegram:clear" ||
    method === "cloudflare:config" ||
    method === "cloudflare:configure" ||
    method === "cloudflare:secret" ||
    method === "cloudflare:start" ||
    method === "cloudflare:stop" ||
    method === "cloudflare:restart"
  ) {
    return { ok: false, error: "This action is desktop-only" };
  }
  if (method === "settings:get") {
    const result = IPC_HANDLERS[method]();
    return {
      ...result,
      gmail: { ...(result.gmail || {}), clientSecret: "" },
      hermes: { ...(result.hermes || {}), apiKey: "" },
      telegram: { ...(result.telegram || {}), botToken: "" },
    };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "gmail")) {
    return { ok: false, error: "Gmail credentials are desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "hermes")) {
    return { ok: false, error: "Hermes connection settings are desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "telegram")) {
    return { ok: false, error: "Telegram credentials are desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "providers")) {
    return { ok: false, error: "Model provider configuration is desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "voice")) {
    return { ok: false, error: "Voice settings are desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "remote")) {
    return { ok: false, error: "Remote listener settings are desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "cloudflare")) {
    return { ok: false, error: "Cloudflare tunnel settings are desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "agentTools")) {
    return { ok: false, error: "Agent tool settings are desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "permissions")) {
    return { ok: false, error: "Permission settings are desktop-only" };
  }
  if (
    method === "settings:set" &&
    isPlainObject(params) &&
    Object.prototype.hasOwnProperty.call(params.opencode || {}, "toolPermissionMode")
  ) {
    return { ok: false, error: "Tool approval settings are desktop-only" };
  }
  if (method === "settings:set" && isPlainObject(params) && Object.prototype.hasOwnProperty.call(params, "projects")) {
    return { ok: false, error: "Local projects are desktop-only" };
  }
  if (
    method === "settings:set" &&
    isPlainObject(params) &&
    isPlainObject(params.telemetry) &&
    Object.prototype.hasOwnProperty.call(params.telemetry, "domains")
  ) {
    return { ok: false, error: "Domain monitoring settings are desktop-only" };
  }
  const handler = IPC_HANDLERS[method];
  if (!handler) throw new Error(`Unknown remote method: ${method}`);
  const result = handler(null, params);
  if (method === "settings:set" && result?.settings) {
    return { ...result, settings: publicSettings(result.settings) };
  }
  return result;
}

async function syncRemoteServer() {
  if (!remoteServer) return;
  const config = settings.remote || {};
  const wantHttps = config.enabled !== false;
  const wantHttp = config.httpEnabled === true;
  if (!wantHttps && !wantHttp) {
    if (remoteServer.getInfo().running) {
      await remoteServer.stop();
      log("Remote listeners disabled");
    }
    return;
  }
  await remoteServer.start(config);
}

app.on("before-quit", () => {
  terminalManager.destroyAll();
  for (const id of [...workflowManager.running.keys()]) workflowManager.stop(id);
  cronManager.stop();
  domainMonitor.dispose();
  queueManager.shutdown();
  providers.dispose();
  hermes.dispose();
  telegramConnector?.dispose();
  remoteServer?.stop().catch(() => {});
  goliathMcp?.stop().catch(() => {});
  log("GOLIATH shutting down");
});
