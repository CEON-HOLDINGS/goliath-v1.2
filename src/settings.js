import defaults from "../shared/settings.json";
import resolutionProfiles from "../shared/resolutionProfiles.json";
import workflows from "../shared/workflows.json";
import cronJobs from "../shared/cronJobs.json";
import queueDefaults from "../shared/queueDefaults.json";

export const DEFAULT_SETTINGS = defaults;
export const DEFAULT_WORKFLOWS = workflows;
export const DEFAULT_CRON_JOBS = cronJobs;
export const DEFAULT_QUEUE = queueDefaults;
export const RESOLUTION_PROFILES = resolutionProfiles;

export const TEXT_SIZE_PRESETS = {
  small: { label: "Small", scale: 0.9 },
  medium: { label: "Normal", scale: 1 },
  large: { label: "Large", scale: 1.15 },
  xlarge: { label: "XL", scale: 1.3 },
};

export function normalizeDisplayId(value) {
  return value === "primary" ? "primary" : Number(value);
}

export function resolveDisplaySelection(settings, displays = []) {
  const configured = settings?.appearance?.displayId ?? "primary";
  if (configured === "primary" || displays.some((display) => String(display.id) === String(configured))) {
    return configured;
  }
  return displays.find((display) => display.current)?.id
    ?? displays.find((display) => display.primary)?.id
    ?? "primary";
}

export const ACCENTS = {
  cyan: { name: "Ion Cyan", color: "#38e8ff", rgb: "56, 232, 255" },
  purple: { name: "Arc Purple", color: "#a78bfa", rgb: "167, 139, 250" },
  green: { name: "Signal Green", color: "#34d399", rgb: "52, 211, 153" },
  amber: { name: "Alert Amber", color: "#fbbf24", rgb: "251, 191, 36" },
};

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function deepMerge(base, patch) {
  const result = { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    result[key] = isPlainObject(value) && isPlainObject(base?.[key]) ? deepMerge(base[key], value) : value;
  }
  return result;
}

export function getSetting(settings, section, key, fallback) {
  const value = settings?.[section]?.[key];
  return value === undefined || value === null ? fallback : value;
}

export const LAYOUT_LIMITS = {
  vitalsWidth: { min: 260, max: 720, default: 384 },
  gestureHeight: { min: 180, max: 460, default: 252 },
};

export function clampLayoutValue(key, value) {
  const limits = LAYOUT_LIMITS[key] || LAYOUT_LIMITS.vitalsWidth;
  const number = Number(value);
  if (!Number.isFinite(number)) return limits.default;
  return Math.min(limits.max, Math.max(limits.min, Math.round(number)));
}

export function normalizeLayoutSettings(value) {
  return {
    vitalsWidth: clampLayoutValue("vitalsWidth", value?.vitalsWidth ?? DEFAULT_SETTINGS.layout?.vitalsWidth),
    gestureHeight: clampLayoutValue("gestureHeight", value?.gestureHeight ?? DEFAULT_SETTINGS.layout?.gestureHeight),
  };
}

export const PERMISSION_KEYS = [
  "camera",
  "microphone",
  "terminal",
  "localFiles",
  "agentTools",
  "remoteControl",
];

export function normalizePermissionSettings(value) {
  const defaults = DEFAULT_SETTINGS.permissions || {};
  const source = isPlainObject(value) ? value : {};
  return PERMISSION_KEYS.reduce((result, key) => {
    result[key] = source[key] === undefined ? defaults[key] !== false : Boolean(source[key]);
    return result;
  }, {});
}

export function isFullAccess(settings) {
  const permissions = normalizePermissionSettings(settings?.permissions);
  return PERMISSION_KEYS.every((key) => permissions[key])
    && settings?.opencode?.toolPermissionMode === "full";
}

export function normalizeToolPermissionMode(value) {
  return value === "full" ? "full" : "prompt";
}

export function displayTemp(celsius, unit) {
  if (celsius == null || !Number.isFinite(celsius)) return null;
  return unit === "F" ? Math.round(celsius * 1.8 + 32) : Math.round(celsius);
}

export function tempSymbol(unit) {
  return unit === "F" ? "°F" : "°C";
}

const TEMP_ALERT_MIN = 20;
const TEMP_ALERT_MAX = 120;

function clampNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

export function normalizeTempAlerts(value) {
  const defaults = DEFAULT_SETTINGS.telemetry.tempAlerts;
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const cpuSource = source.cpu && typeof source.cpu === "object" && !Array.isArray(source.cpu) ? source.cpu : {};
  const gpuSource = source.gpu && typeof source.gpu === "object" && !Array.isArray(source.gpu) ? source.gpu : {};

  const cpuWarning = clampNumber(cpuSource.warning, defaults.cpu.warning, TEMP_ALERT_MIN, TEMP_ALERT_MAX - 1);
  const cpuCritical = clampNumber(cpuSource.critical, defaults.cpu.critical, cpuWarning + 1, TEMP_ALERT_MAX);
  const gpuWarning = clampNumber(gpuSource.warning, defaults.gpu.warning, TEMP_ALERT_MIN, TEMP_ALERT_MAX - 1);
  const gpuCritical = clampNumber(gpuSource.critical, defaults.gpu.critical, gpuWarning + 1, TEMP_ALERT_MAX);

  return {
    enabled: source.enabled === undefined ? defaults.enabled : Boolean(source.enabled),
    cpu: {
      enabled: cpuSource.enabled === undefined ? defaults.cpu.enabled : Boolean(cpuSource.enabled),
      warning: cpuWarning,
      critical: cpuCritical,
    },
    gpu: {
      enabled: gpuSource.enabled === undefined ? defaults.gpu.enabled : Boolean(gpuSource.enabled),
      warning: gpuWarning,
      critical: gpuCritical,
    },
    cooldownMs: clampNumber(source.cooldownMs, defaults.cooldownMs, 0, 300000),
  };
}

export function tempAlertLevel(celsius, config, globalEnabled = true) {
  if (globalEnabled === false || config?.enabled === false) return null;
  if (celsius == null || !Number.isFinite(Number(celsius))) return null;
  const warning = Number(config?.warning);
  const critical = Number(config?.critical);
  if (!Number.isFinite(warning) || !Number.isFinite(critical)) return null;
  const value = Number(celsius);
  if (value >= critical) return "critical";
  if (value >= warning) return "warning";
  return null;
}

export function tempAlertLimit(level, config) {
  if (level === "critical") return config?.critical;
  if (level === "warning") return config?.warning;
  return null;
}

export const VOICE_LANGUAGES = [
  { id: "en-US", label: "English (US)" },
  { id: "en-GB", label: "English (UK)" },
  { id: "es-ES", label: "Español" },
  { id: "fr-FR", label: "Français" },
  { id: "de-DE", label: "Deutsch" },
  { id: "it-IT", label: "Italiano" },
  { id: "pt-BR", label: "Português (BR)" },
  { id: "hi-IN", label: "हिन्दी" },
  { id: "ja-JP", label: "日本語" },
  { id: "ko-KR", label: "한국어" },
  { id: "zh-CN", label: "中文 (简体)" },
];

function clampFloat(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export function normalizeVoiceSettings(value) {
  const defaults = DEFAULT_SETTINGS.voice;
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const wakeWord = String(source.wakeWord ?? defaults.wakeWord).trim().slice(0, 40) || defaults.wakeWord;
  const language = VOICE_LANGUAGES.some((item) => item.id === source.language)
    ? source.language
    : defaults.language;
  return {
    enabled: source.enabled === undefined ? defaults.enabled : Boolean(source.enabled),
    wakeWord,
    language,
    sensitivity: clampFloat(source.sensitivity, defaults.sensitivity, 0, 1),
    wakeSound: source.wakeSound === undefined ? defaults.wakeSound : Boolean(source.wakeSound),
    requireWakeForCommands: source.requireWakeForCommands === undefined
      ? defaults.requireWakeForCommands
      : Boolean(source.requireWakeForCommands),
    autoSend: source.autoSend === undefined ? defaults.autoSend : Boolean(source.autoSend),
    vadSilenceMs: clampNumber(source.vadSilenceMs, defaults.vadSilenceMs, 300, 5000),
    maxCommandSeconds: clampNumber(source.maxCommandSeconds, defaults.maxCommandSeconds, 2, 60),
    showHeaderStatus: source.showHeaderStatus === undefined
      ? defaults.showHeaderStatus
      : Boolean(source.showHeaderStatus),
  };
}

const TTS_PROVIDER_IDS = ["browser", "puter", "endpoint"];
const TTS_PUTER_ENGINE_IDS = ["standard", "neural", "generative"];

export function normalizeTtsSettings(value) {
  const defaults = DEFAULT_SETTINGS.tts;
  const source = isPlainObject(value) ? value : {};
  const puter = isPlainObject(source.puter) ? source.puter : {};
  const endpoint = isPlainObject(source.endpoint) ? source.endpoint : {};
  const events = {};
  for (const [key, fallback] of Object.entries(defaults.events)) {
    events[key] = source.events?.[key] === undefined ? fallback : Boolean(source.events[key]);
  }

  return {
    enabled: source.enabled === undefined ? defaults.enabled : Boolean(source.enabled),
    provider: TTS_PROVIDER_IDS.includes(source.provider) ? source.provider : defaults.provider,
    voiceURI: String(source.voiceURI ?? defaults.voiceURI).slice(0, 200),
    language: VOICE_LANGUAGES.some((item) => item.id === source.language)
      ? source.language
      : defaults.language,
    rate: clampFloat(source.rate, defaults.rate, 0.5, 2),
    pitch: clampFloat(source.pitch, defaults.pitch, 0.5, 2),
    volume: clampFloat(source.volume, defaults.volume, 0, 1),
    interrupt: source.interrupt === undefined ? defaults.interrupt : Boolean(source.interrupt),
    fallback: source.fallback === undefined ? defaults.fallback : Boolean(source.fallback),
    maxChars: clampNumber(source.maxChars, defaults.maxChars, 100, 4000),
    events,
    puter: {
      engine: TTS_PUTER_ENGINE_IDS.includes(puter.engine) ? puter.engine : defaults.puter.engine,
      provider: String(puter.provider ?? defaults.puter.provider).slice(0, 60),
      voice: String(puter.voice ?? defaults.puter.voice).slice(0, 80),
    },
    endpoint: {
      url: String(endpoint.url ?? defaults.endpoint.url).slice(0, 500),
      voice: String(endpoint.voice ?? defaults.endpoint.voice).slice(0, 80),
    },
  };
}

export function normalizeDomainUrl(value) {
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

export function normalizeDomainSettings(value) {
  const defaults = DEFAULT_SETTINGS.telemetry.domains;
  const source = isPlainObject(value) ? value : {};
  const items = Array.isArray(source.items)
    ? source.items.map(normalizeDomainUrl).filter(Boolean)
    : [];
  return {
    enabled: source.enabled === undefined ? defaults.enabled : Boolean(source.enabled),
    checkIntervalMs: clampNumber(source.checkIntervalMs, defaults.checkIntervalMs, 10000, 3600000),
    timeoutMs: clampNumber(source.timeoutMs, defaults.timeoutMs, 1000, 30000),
    items: [...new Set(items)].slice(0, 20),
  };
}

export function normalizeProjectEntry(value, index = 0) {
  if (!isPlainObject(value)) return null;
  const projectPath = String(value.path ?? "").trim().slice(0, 1000);
  if (!projectPath) return null;
  const fallbackName = projectPath.split(/[\\/]/).filter(Boolean).pop() || `Project ${index + 1}`;
  return {
    id: String(value.id ?? "").trim().slice(0, 120) || `project_${Date.now().toString(36)}_${index}`,
    name: String(value.name ?? "").trim().slice(0, 80) || fallbackName.slice(0, 80),
    path: projectPath,
    notes: String(value.notes ?? "").slice(0, 2000),
    workflowId: String(value.workflowId ?? "").trim().slice(0, 120),
    createdAt: Number(value.createdAt) || Date.now(),
    lastOpenedAt: Number(value.lastOpenedAt) || null,
  };
}

export function normalizeProjectsSettings(value) {
  const source = isPlainObject(value) ? value : {};
  const items = Array.isArray(source.items)
    ? source.items.map(normalizeProjectEntry).filter(Boolean)
    : [];
  return {
    items: items.slice(0, 50),
  };
}
