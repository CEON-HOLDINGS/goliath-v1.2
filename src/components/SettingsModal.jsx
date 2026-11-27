import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Box,
  Camera,
  Check,
  Cloud,
  Database,
  Eye,
  Hand,
  Info,
  Loader2,
  Mail,
  MessageCircle,
  Mic,
  Monitor,
  Palette,
  Play,
  Radio,
  RefreshCw,
  Globe2,
  History,
  Pencil,
  Plus,
  RotateCcw,
  ScanFace,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  TerminalSquare,
  Trash2,
  Type,
  X,
  Zap,
} from "lucide-react";
import {
  getInfo,
  hermesStatus,
  hermesTest,
  gmailConnect,
  gmailDisconnect,
  gmailRefresh,
  gmailStatus,
  isRemote,
  openLog,
  openExternal,
  subscribe,
  telegramStatus,
  telegramTest,
  windowAction,
} from "../api.js";
import {
  ACCENTS,
  DEFAULT_SETTINGS,
  LAYOUT_LIMITS,
  RESOLUTION_PROFILES,
  TEXT_SIZE_PRESETS,
  displayTemp,
  normalizeDomainSettings,
  normalizeDomainUrl,
  normalizeLayoutSettings,
  normalizeTempAlerts,
  resolveDisplaySelection,
  tempSymbol,
} from "../settings.js";
import {
  GESTURES,
  GESTURE_ACTIONS,
  actionDefinition,
  defaultBinding,
  resolveBinding,
} from "../gestures/gestureConfig.js";
import { RemoteSettings } from "./RemoteSettings.jsx";
import { CloudflareSettings } from "./CloudflareSettings.jsx";
import { PermissionsSettings } from "./PermissionsSettings.jsx";
import { ProvidersSettings } from "./ProvidersSettings.jsx";
import { VoiceSettings } from "./VoiceSettings.jsx";
import { CameraSourceSelect } from "./CameraSourceSelect.jsx";

const SECTIONS = [
  { id: "general", label: "General", icon: SlidersHorizontal, hint: "Startup & interface" },
  { id: "permissions", label: "Permissions", icon: ShieldCheck, hint: "Access & approvals" },
  { id: "telemetry", label: "Telemetry", icon: Activity, hint: "Sensors & refresh" },
  { id: "opencode", label: "OpenCode", icon: Terminal, hint: "AI link & model" },
  { id: "providers", label: "Model Providers", icon: Server, hint: "API · local · remote" },
  { id: "voice", label: "Voice", icon: Mic, hint: "Wake word & text to speech" },
  { id: "hermes", label: "Hermes Agent", icon: Radio, hint: "Gateway connector" },
  { id: "telegram", label: "Telegram", icon: MessageCircle, hint: "Two-way bot relay" },
  { id: "gmail", label: "Gmail", icon: Mail, hint: "OAuth & inbox" },
  { id: "memory", label: "Chat Memory", icon: Database, hint: "Recall & retention" },
  { id: "gestures", label: "Gestures", icon: Hand, hint: "Vision & air control" },
  { id: "faceId", label: "Face ID", icon: ScanFace, hint: "Operator recognition" },
  { id: "terminal", label: "Terminal", icon: TerminalSquare, hint: "Shell & console" },
  { id: "remote", label: "Remote", icon: Globe2, hint: "HTTPS & users" },
  { id: "cloudflare", label: "Cloudflare Tunnel", icon: Cloud, hint: "Public access" },
  { id: "appearance", label: "Appearance", icon: Palette, hint: "Theme & density" },
  { id: "about", label: "About", icon: Info, hint: "Build information" },
];

const SEARCH_KEYWORDS = {
  general: "startup boot scanline ambient glow status bar toast notifications interface",
  permissions: "camera microphone mic terminal folder agent tools approval full access capability",
  telemetry: "cpu gpu temperature temp fan network domain monitor refresh units alert",
  opencode: "model connection service session permission tool approval ai link",
  providers: "api key endpoint local remote hosted credentials provider test switch",
  voice: "wake word speech synthesis tts microphone always listening voice command",
  hermes: "gateway agent connector session directive",
  telegram: "bot token chat relay message bridge",
  gmail: "oauth inbox account connect label",
  memory: "recall retention chat history session database",
  gestures: "hand camera air cursor pinch vision binding",
  faceId: "enroll operator recognition face profile rename remove",
  terminal: "shell console pty command",
  remote: "https http users certificate password lan port session login access listener",
  cloudflare: "tunnel cloudflared token credentials quick public url access hostname",
  appearance: "theme accent color text size resolution 3d neural compact display layout resize panel divider width height",
  about: "version electron node platform build log documentation",
};

function Row({ label, hint, children, stacked }) {
  return (
    <div className={`settings-row ${stacked ? "stacked" : ""}`}>
      <div className="settings-row-copy">
        <div className="settings-row-label">{label}</div>
        {hint && <div className="settings-row-hint">{hint}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      data-air-target
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={disabled}
      className={`settings-toggle ${checked ? "on" : ""} ${disabled ? "disabled" : ""}`}
      onClick={() => !disabled && onChange(!checked)}
    >
      <span className="toggle-track"><span className="toggle-thumb" /></span>
      <span className="toggle-text">{checked ? "ON" : "OFF"}</span>
    </button>
  );
}

function Range({ value, min, max, step, onChange, format, label, disabled = false }) {
  const percent = ((value - min) / (max - min)) * 100;
  return (
    <div className={`settings-range ${disabled ? "disabled" : ""}`}>
      <input
        data-air-target
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ "--range-fill": `${percent}%` }}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="range-value">{format ? format(value) : value}</span>
    </div>
  );
}

function Segmented({ value, options, onChange, label }) {
  return (
    <div className="settings-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          data-air-target
          className={value === option.value ? "selected" : ""}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function GroupTitle({ icon: Icon, children, hint }) {
  return (
    <div className="settings-group-title">
      {Icon && <Icon size={14} />}
      <span>{children}</span>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function SettingsModal({
  settings,
  onPatch,
  onReset,
  onClose,
  face,
  faces = [],
  cameraActive,
  onCapture,
  onRemoveFace,
  onRenameFace,
  onTestGesture,
  voice,
  authUser,
  displays = [],
  onChangeDisplay,
  initialSection = "general",
}) {
  const [section, setSection] = useState(initialSection);
  const [search, setSearch] = useState("");
  const [info, setInfo] = useState(null);
  const [selectedGesture, setSelectedGesture] = useState("open-palm");
  const [newName, setNewName] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");
  const [gmailState, setGmailState] = useState({ connected: false, configured: false });
  const [gmailBusy, setGmailBusy] = useState(null);
  const [gmailError, setGmailError] = useState(null);
  const [hermesState, setHermesState] = useState(null);
  const [hermesBusy, setHermesBusy] = useState(false);
  const [hermesError, setHermesError] = useState(null);
  const [telegramState, setTelegramState] = useState(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramError, setTelegramError] = useState(null);
  const [newDomain, setNewDomain] = useState("");
  const [domainError, setDomainError] = useState(null);

  const handleEnroll = async () => {
    if (!newName.trim()) {
      setCaptureError("Enter a name for this operator first");
      return;
    }
    setCapturing(true);
    setCaptureError(null);
    try {
      const result = await face.capture(newName.trim());
      onCapture?.(result);
      setNewName("");
    } catch (error) {
      setCaptureError(error.message || "Capture failed");
    } finally {
      setCapturing(false);
    }
  };

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    getInfo().then(setInfo);
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    gmailStatus()
      .then((value) => alive && setGmailState(value || { connected: false }))
      .catch((error) => alive && setGmailError(error.message));
    const unsubscribe = subscribe("gmail:status", (value) => {
      if (!alive) return;
      setGmailState(value || { connected: false });
      if (value?.error) setGmailError(value.error);
    });
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (section !== "gmail") return;
    gmailStatus()
      .then(setGmailState)
      .catch((error) => setGmailError(error.message));
  }, [section]);

  useEffect(() => {
    if (section !== "hermes") return;
    let alive = true;
    hermesStatus()
      .then((value) => alive && setHermesState(value || null))
      .catch((error) => alive && setHermesError(error.message));
    return () => {
      alive = false;
    };
  }, [section]);

  useEffect(() => {
    if (section !== "telegram") return;
    let alive = true;
    telegramStatus()
      .then((value) => alive && setTelegramState(value || null))
      .catch((error) => alive && setTelegramError(error.message));
    return () => {
      alive = false;
    };
  }, [section]);

  const update = (group, key, value) => onPatch({ [group]: { [key]: value } });
  const layout = normalizeLayoutSettings(settings.layout);
  const tempAlerts = normalizeTempAlerts(settings.telemetry.tempAlerts);
  const tempUnit = settings.telemetry.temperatureUnit || "C";
  const formatTemp = (value) => `${displayTemp(value, tempUnit)}${tempSymbol(tempUnit)}`;
  const patchTempAlerts = (patch) => onPatch({ telemetry: { tempAlerts: patch } });
  const setTempThreshold = (kind, level, value) => {
    patchTempAlerts(normalizeTempAlerts({
      ...tempAlerts,
      [kind]: { ...tempAlerts[kind], [level]: value },
    }));
  };
  const domains = normalizeDomainSettings(settings.telemetry.domains);
  const patchDomains = (patch) => onPatch({ telemetry: { domains: patch } });
  const addDomain = () => {
    const url = normalizeDomainUrl(newDomain);
    if (!url) {
      setDomainError("Enter a valid http(s) host or URL");
      return;
    }
    if (domains.items.includes(url)) {
      setDomainError("That domain is already monitored");
      return;
    }
    if (domains.items.length >= 20) {
      setDomainError("Maximum of 20 domains reached");
      return;
    }
    patchDomains({ ...domains, items: [...domains.items, url] });
    setNewDomain("");
    setDomainError(null);
  };
  const removeDomain = (url) => patchDomains({ ...domains, items: domains.items.filter((item) => item !== url) });

  const runGmailAction = async (kind, action) => {
    setGmailBusy(kind);
    setGmailError(null);
    try {
      const result = await action();
      if (result?.status) setGmailState(result.status);
      if (result && result.ok === false) setGmailError(result.error || "Gmail action failed");
      return result;
    } catch (error) {
      setGmailError(error.message || "Gmail action failed");
      return null;
    } finally {
      setGmailBusy(null);
    }
  };

  const runHermesTest = async () => {
    setHermesBusy(true);
    setHermesError(null);
    try {
      const result = await hermesTest({ model: settings?.hermes?.model });
      const connected = Boolean(result && result.ok !== false);
      setHermesState((current) => ({
        ...(current || {}),
        connected,
        models: result?.models || current?.models || [],
        lastError: connected ? null : result?.error || "Gateway unreachable",
        lastTest: { at: Date.now(), ok: connected, models: result?.models || [] },
      }));
      if (!connected) setHermesError(result?.error || "Hermes gateway unreachable");
    } catch (error) {
      const message = error.message || "Hermes gateway unreachable";
      setHermesError(message);
      setHermesState((current) => ({
        ...(current || {}),
        connected: false,
        lastError: message,
        lastTest: { at: Date.now(), ok: false, models: [] },
      }));
    } finally {
      setHermesBusy(false);
    }
  };

  const runTelegramTest = async () => {
    setTelegramBusy(true);
    setTelegramError(null);
    try {
      const result = await telegramTest();
      const connected = Boolean(result && result.ok !== false);
      setTelegramState((current) => ({
        ...(current || {}),
        connected,
        lastTest: result?.bot || null,
        lastError: connected ? null : result?.error || "Bot API unreachable",
      }));
      if (!connected) setTelegramError(result?.error || "Telegram bot API unreachable");
    } catch (error) {
      const message = error.message || "Telegram bot API unreachable";
      setTelegramError(message);
      setTelegramState((current) => ({
        ...(current || {}),
        connected: false,
        lastError: message,
      }));
    } finally {
      setTelegramBusy(false);
    }
  };

  const gmailPayload = () => ({
    clientId: settings?.gmail?.clientId,
    clientSecret: settings?.gmail?.clientSecret,
  });

  const chooseResolution = (profileID) => {
    const profile = RESOLUTION_PROFILES[profileID];
    if (!profile) return;
    onPatch({ appearance: { resolution: profileID, fontScale: profile.scale } });
    if (!isRemote) windowAction({ type: "resolution", profile: profileID });
  };

  const selectedDisplayId = resolveDisplaySelection(settings, displays);
  const gmailConnected = Boolean(gmailState?.connected);
  const gmailStats = gmailState?.stats || {};
  const gmailConfigured = Boolean(
    gmailState?.configured || (settings?.gmail?.clientId && settings?.gmail?.clientSecret)
  );
  const hermes = settings?.hermes || {};
  const hermesModels = hermesState?.lastTest?.models || [];
  const telegram = settings?.telegram || {};
  const gestureBindings = settings?.gestures?.bindings || {};
  const selectedMeta = GESTURES[selectedGesture] || GESTURES["open-palm"];
  const selectedBinding = resolveBinding(settings?.gestures, selectedGesture);
  const selectedAction = actionDefinition(selectedBinding?.action);

  const updateBinding = (name, patch) => {
    update("gestures", "bindings", {
      ...gestureBindings,
      [name]: { ...resolveBinding(settings?.gestures, name), ...patch },
    });
  };

  const changeBindingAction = (name, actionId) => {
    const definition = actionDefinition(actionId);
    if (!definition) return;
    const previous = resolveBinding(settings?.gestures, name);
    const stockLabels = new Set(Object.values(GESTURES).map((meta) => meta.defaultLabel));
    const previousActionLabel = actionDefinition(previous.action)?.label?.toUpperCase();
    const shouldRename = stockLabels.has(previous.label) || previous.label === previousActionLabel;
    updateBinding(name, {
      action: actionId,
      label: shouldRename ? definition.label.toUpperCase() : previous.label,
      value: definition.valueLabel ? previous.value : "",
    });
  };

  const testBinding = () => {
    if (!selectedBinding) return;
    onTestGesture?.({ ...selectedBinding, gesture: selectedGesture, test: true });
  };

  const query = search.trim().toLowerCase();
  const filteredSections = useMemo(() => {
    if (!query) return SECTIONS;
    return SECTIONS.filter((item) => (
      `${item.label} ${item.hint} ${item.id} ${SEARCH_KEYWORDS[item.id] || ""}`
        .toLowerCase()
        .includes(query)
    ));
  }, [query]);

  useEffect(() => {
    if (!filteredSections.length) return;
    if (!filteredSections.some((item) => item.id === section)) {
      setSection(filteredSections[0].id);
    }
  }, [filteredSections, section]);

  const active = SECTIONS.find((item) => item.id === section) || SECTIONS[0];

  return (
    <div className="settings-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="settings-modal panel" role="dialog" aria-modal="true" aria-label="GOLIATH settings" data-air-target>
        <div className="settings-titlebar">
          <div className="settings-brand">
            <span className="settings-mark"><SlidersHorizontal size={17} /></span>
            <div>
              <div className="eyebrow">SYSTEM CONFIGURATION</div>
              <h2>GOLIATH Settings</h2>
            </div>
          </div>
          <div className="settings-search">
            <Search size={14} />
            <input
              type="search"
              value={search}
              placeholder="Search settings…"
              aria-label="Search settings"
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && search) {
                  event.preventDefault();
                  event.stopPropagation();
                  setSearch("");
                }
              }}
            />
            {search && (
              <button
                type="button"
                className="settings-search-clear"
                aria-label="Clear search"
                onClick={() => setSearch("")}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button type="button" data-air-target className="settings-close" onClick={onClose} aria-label="Close settings">
            <X size={17} />
          </button>
        </div>

        <div className="settings-content">
          <nav className="settings-nav" aria-label="Settings sections">
            {filteredSections.map((item) => (
              <button
                key={item.id}
                type="button"
                data-air-target
                className={`settings-nav-item ${section === item.id ? "active" : ""}`}
                onClick={() => setSection(item.id)}
              >
                <item.icon size={15} />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
              </button>
            ))}
          </nav>

          <div className={`settings-pane ${filteredSections.length ? "" : "search-empty"}`}>
            <div className="settings-pane-head">
              <div className="eyebrow">CONFIG / {active.id.toUpperCase()}</div>
              <h3>{active.label}</h3>
              {query && (
                <div className="settings-search-summary" aria-live="polite">
                  {filteredSections.length
                    ? `${filteredSections.length} matching ${filteredSections.length === 1 ? "section" : "sections"}`
                    : "No matching sections"}
                </div>
              )}
            </div>

            {filteredSections.length === 0 && (
              <div className="settings-no-results">
                <Search size={24} />
                <strong>No settings found</strong>
                <span>Nothing matches “{search.trim()}”. Try a section name or a keyword like “voice”, “tunnel”, or “password”.</span>
              </div>
            )}

            {section === "general" && (
              <div className="settings-group">
                <GroupTitle icon={Monitor}>Interface behavior</GroupTitle>
                <Row label="Boot sequence" hint="Play the initialization animation on launch">
                  <Toggle label="Boot sequence" checked={settings.general.bootAnimation} onChange={(v) => update("general", "bootAnimation", v)} />
                </Row>
                <Row label="Scanline overlay" hint="CRT-style horizontal lines across the deck">
                  <Toggle label="Scanline overlay" checked={settings.general.scanlines} onChange={(v) => update("general", "scanlines", v)} />
                </Row>
                <Row label="Ambient glow" hint="Animated background light fields">
                  <Toggle label="Ambient glow" checked={settings.general.ambientGlow} onChange={(v) => update("general", "ambientGlow", v)} />
                </Row>
                <Row label="Status bar" hint="Show the telemetry footer strip">
                  <Toggle label="Status bar" checked={settings.general.showStatusBar} onChange={(v) => update("general", "showStatusBar", v)} />
                </Row>
                <Row label="Toast duration" hint="How long notifications remain visible">
                  <Range
                    label="Toast duration"
                    min={1000}
                    max={6000}
                    step={200}
                    value={settings.general.toastDuration}
                    format={(v) => `${(v / 1000).toFixed(1)} s`}
                    onChange={(v) => update("general", "toastDuration", v)}
                  />
                </Row>
              </div>
            )}

            {section === "permissions" && (
              <PermissionsSettings settings={settings} onPatch={onPatch} isRemote={isRemote} />
            )}

            {section === "telemetry" && (
              <div className="settings-group">
                <GroupTitle icon={Activity}>Sensor polling</GroupTitle>
                <Row label="Refresh interval" hint="How often hardware stats are sampled">
                  <Range
                    label="Refresh interval"
                    min={1000}
                    max={10000}
                    step={500}
                    value={settings.telemetry.refreshInterval}
                    format={(v) => `${(v / 1000).toFixed(1)} s`}
                    onChange={(v) => update("telemetry", "refreshInterval", v)}
                  />
                </Row>
                <Row label="Temperature unit" hint="Used by all temperature gauges">
                  <Segmented
                    label="Temperature unit"
                    value={settings.telemetry.temperatureUnit}
                    options={[{ value: "C", label: "°C" }, { value: "F", label: "°F" }]}
                    onChange={(v) => update("telemetry", "temperatureUnit", v)}
                  />
                </Row>
                <Row label="History depth" hint="Samples retained for sparklines">
                  <Range
                    label="History depth"
                    min={20}
                    max={100}
                    step={2}
                    value={settings.telemetry.historyLength}
                    format={(v) => `${v} samples`}
                    onChange={(v) => update("telemetry", "historyLength", v)}
                  />
                </Row>

                <GroupTitle icon={AlertTriangle} hint="Stored in °C · shown in the selected unit">Thermal alerts</GroupTitle>
                <Row label="Temperature alerts" hint="Toast when CPU or GPU temperatures cross a threshold">
                  <Toggle
                    label="Temperature alerts"
                    checked={tempAlerts.enabled}
                    onChange={(v) => patchTempAlerts({ enabled: v })}
                  />
                </Row>
                <Row label="CPU alerts" hint="Enable independent CPU warning and critical thresholds">
                  <Toggle
                    label="CPU temperature alerts"
                    checked={tempAlerts.cpu.enabled}
                    disabled={!tempAlerts.enabled}
                    onChange={(v) => patchTempAlerts({ cpu: { ...tempAlerts.cpu, enabled: v } })}
                  />
                </Row>
                <Row label="CPU warning" hint="Warning toast and amber gauge above this temperature">
                  <Range
                    label="CPU warning threshold"
                    min={20}
                    max={tempAlerts.cpu.critical - 1}
                    step={1}
                    value={tempAlerts.cpu.warning}
                    format={formatTemp}
                    disabled={!tempAlerts.enabled || !tempAlerts.cpu.enabled}
                    onChange={(v) => setTempThreshold("cpu", "warning", v)}
                  />
                </Row>
                <Row label="CPU critical" hint="Critical toast and red gauge above this temperature">
                  <Range
                    label="CPU critical threshold"
                    min={tempAlerts.cpu.warning + 1}
                    max={120}
                    step={1}
                    value={tempAlerts.cpu.critical}
                    format={formatTemp}
                    disabled={!tempAlerts.enabled || !tempAlerts.cpu.enabled}
                    onChange={(v) => setTempThreshold("cpu", "critical", v)}
                  />
                </Row>
                <Row label="GPU alerts" hint="Enable independent GPU warning and critical thresholds">
                  <Toggle
                    label="GPU temperature alerts"
                    checked={tempAlerts.gpu.enabled}
                    disabled={!tempAlerts.enabled}
                    onChange={(v) => patchTempAlerts({ gpu: { ...tempAlerts.gpu, enabled: v } })}
                  />
                </Row>
                <Row label="GPU warning" hint="Warning toast and amber gauge above this temperature">
                  <Range
                    label="GPU warning threshold"
                    min={20}
                    max={tempAlerts.gpu.critical - 1}
                    step={1}
                    value={tempAlerts.gpu.warning}
                    format={formatTemp}
                    disabled={!tempAlerts.enabled || !tempAlerts.gpu.enabled}
                    onChange={(v) => setTempThreshold("gpu", "warning", v)}
                  />
                </Row>
                <Row label="GPU critical" hint="Critical toast and red gauge above this temperature">
                  <Range
                    label="GPU critical threshold"
                    min={tempAlerts.gpu.warning + 1}
                    max={120}
                    step={1}
                    value={tempAlerts.gpu.critical}
                    format={formatTemp}
                    disabled={!tempAlerts.enabled || !tempAlerts.gpu.enabled}
                    onChange={(v) => setTempThreshold("gpu", "critical", v)}
                  />
                </Row>
                <Row label="Repeat delay" hint="How often an exceeded threshold can retrigger">
                  <Range
                    label="Alert repeat delay"
                    min={0}
                    max={300000}
                    step={15000}
                    value={tempAlerts.cooldownMs}
                    format={(v) => (v === 0 ? "Every sample" : `${Math.round(v / 1000)} s`)}
                    disabled={!tempAlerts.enabled}
                    onChange={(v) => patchTempAlerts({ cooldownMs: v })}
                  />
                </Row>

                <GroupTitle icon={Eye}>Visible metrics</GroupTitle>
                <Row label="CPU temperature" hint="Uses OS sensors, hardware monitors, or thermal-zone fallbacks">
                  <Toggle label="CPU temperature" checked={settings.telemetry.showCpuTemp !== false} onChange={(v) => update("telemetry", "showCpuTemp", v)} />
                </Row>
                <Row label="CPU load" hint="Total processor utilization sampled from the OS">
                  <Toggle label="CPU load" checked={settings.telemetry.showCpuLoad !== false} onChange={(v) => update("telemetry", "showCpuLoad", v)} />
                </Row>
                <Row label="GPU temperature & load" hint="NVIDIA cards use nvidia-smi when available">
                  <Toggle label="GPU gauges" checked={settings.telemetry.showGpu !== false} onChange={(v) => update("telemetry", "showGpu", v)} />
                </Row>
                <Row label="Memory" hint="RAM usage and swap statistics">
                  <Toggle label="Memory gauge" checked={settings.telemetry.showRam !== false} onChange={(v) => update("telemetry", "showRam", v)} />
                </Row>
                <Row label="Network traffic" hint="Download/upload speed and totals from active, non-virtual adapters">
                  <Toggle label="Network gauges" checked={settings.telemetry.showNetwork !== false} onChange={(v) => update("telemetry", "showNetwork", v)} />
                </Row>
                <Row label="Domain status" hint="Show the multi-domain health tile in System Vitals">
                  <Toggle label="Domain status" checked={settings.telemetry.showDomains !== false} onChange={(v) => update("telemetry", "showDomains", v)} />
                </Row>

                <GroupTitle icon={Globe2} hint={isRemote ? "Desktop only" : "HTTP(S) checks from this machine"}>Domain monitoring</GroupTitle>
                <Row label="Monitor domains" hint="Check each configured host on a schedule">
                  <Toggle label="Monitor domains" checked={domains.enabled} disabled={isRemote} onChange={(v) => patchDomains({ ...domains, enabled: v })} />
                </Row>
                <Row label="Check interval" hint="How often every domain is rechecked">
                  <Range
                    label="Domain check interval"
                    min={10000}
                    max={3600000}
                    step={10000}
                    value={domains.checkIntervalMs}
                    format={(v) => (v < 60000 ? `${Math.round(v / 1000)} s` : `${(v / 60000).toFixed(1)} min`)}
                    disabled={isRemote || !domains.enabled}
                    onChange={(v) => patchDomains({ ...domains, checkIntervalMs: v })}
                  />
                </Row>
                <Row label="Check timeout" hint="Stop a check that takes longer than this">
                  <Range
                    label="Domain check timeout"
                    min={1000}
                    max={30000}
                    step={500}
                    value={domains.timeoutMs}
                    format={(v) => `${(v / 1000).toFixed(1)} s`}
                    disabled={isRemote || !domains.enabled}
                    onChange={(v) => patchDomains({ ...domains, timeoutMs: v })}
                  />
                </Row>
                <Row label="Monitored hosts" hint="Add hosts or full URLs; up to 20, checked together in one tile" stacked>
                  <div className="domain-editor">
                    <div className="domain-add">
                      <input
                        className="settings-text"
                        aria-label="New domain"
                        placeholder={isRemote ? "Desktop only" : "example.com or https://example.com"}
                        value={newDomain}
                        disabled={isRemote}
                        onChange={(event) => setNewDomain(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !isRemote) addDomain();
                        }}
                      />
                      <button type="button" data-air-target onClick={addDomain} disabled={isRemote || !newDomain.trim()}>
                        <Plus size={14} /> ADD
                      </button>
                    </div>
                    {domainError && <div className="domain-error">{domainError}</div>}
                    {domains.items.length === 0 && (
                      <div className="domain-empty">No domains yet. Add a host or full URL above.</div>
                    )}
                    {domains.items.map((url) => (
                      <div className="domain-item" key={url}>
                        <Globe2 size={14} />
                        <span className="domain-url" title={url}>{url}</span>
                        <button
                          type="button"
                          data-air-target
                          title="Remove domain"
                          aria-label={`Remove ${url}`}
                          disabled={isRemote}
                          onClick={() => removeDomain(url)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </Row>
              </div>
            )}

            {section === "opencode" && (
              <div className="settings-group">
                <GroupTitle icon={Terminal}>AI link</GroupTitle>
                <Row
                  label="Model override"
                  hint="Format: providerID/modelID · leave blank to use your latest session model · applies to new sessions"
                  stacked
                >
                  <input
                    className="settings-text"
                    aria-label="Model override"
                    placeholder="auto (from active session)"
                    value={settings.opencode.modelOverride}
                    onChange={(event) => update("opencode", "modelOverride", event.target.value)}
                  />
                </Row>
                <Row label="Show reasoning" hint="Stream the assistant's thinking trace in the console">
                  <Toggle label="Show reasoning" checked={settings.opencode.showReasoning} onChange={(v) => update("opencode", "showReasoning", v)} />
                </Row>
                <div className="settings-note">
                  <Terminal size={14} />
                  <span>
                    The dashboard attaches to the OpenCode desktop service. Tool permission requests are surfaced
                    for approval unless Full access is enabled under Permissions → OpenCode tool approvals.
                  </span>
                </div>
              </div>
            )}

            {section === "providers" && (
              <ProvidersSettings isRemote={isRemote} settings={settings} onPatch={onPatch} />
            )}

            {section === "voice" && (
              <VoiceSettings
                isRemote={isRemote}
                settings={settings}
                onPatch={onPatch}
                voice={voice}
              />
            )}

            {section === "hermes" && (
              <div className="settings-group">
                <GroupTitle icon={Radio} hint="OpenAI-compatible agent gateway">Hermes Agent</GroupTitle>
                <Row label="Enable connector" hint="Show the Hermes tab and allow gateway chat">
                  <Toggle
                    label="Enable Hermes connector"
                    disabled={isRemote}
                    checked={hermes.enabled !== false}
                    onChange={(value) => update("hermes", "enabled", value)}
                  />
                </Row>
                <Row label="Gateway URL" hint="Default local endpoint: http://127.0.0.1:8642/v1" stacked>
                  <input
                    className="settings-text"
                    aria-label="Hermes gateway URL"
                    placeholder="http://127.0.0.1:8642/v1"
                    disabled={isRemote}
                    value={hermes.baseUrl || ""}
                    onChange={(event) => update("hermes", "baseUrl", event.target.value)}
                  />
                </Row>
                <Row label="API key" hint="Bearer token for the Hermes gateway · stored in the Electron main process" stacked>
                  <input
                    className="settings-text"
                    type="password"
                    autoComplete="off"
                    aria-label="Hermes API key"
                    placeholder={isRemote ? "Desktop only" : "Paste the API_SERVER_KEY value"}
                    disabled={isRemote}
                    value={hermes.apiKey || ""}
                    onChange={(event) => update("hermes", "apiKey", event.target.value)}
                  />
                </Row>
                <Row label="Model" hint="Type a model ID or pick one discovered by the connection test" stacked>
                  <input
                    className="settings-text"
                    list="hermes-model-options"
                    aria-label="Hermes model"
                    placeholder="hermes-agent"
                    disabled={isRemote}
                    value={hermes.model || ""}
                    onChange={(event) => update("hermes", "model", event.target.value)}
                  />
                  <datalist id="hermes-model-options">
                    {(hermesModels.length ? hermesModels : ["hermes-agent"]).map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                </Row>
                <Row label="System prompt" hint="Optional standing instructions prepended to every Hermes session" stacked>
                  <textarea
                    className="settings-text hermes-prompt"
                    rows={3}
                    aria-label="Hermes system prompt"
                    placeholder="You are Hermes, operating inside the GOLIATH dashboard..."
                    disabled={isRemote}
                    value={hermes.systemPrompt || ""}
                    onChange={(event) => update("hermes", "systemPrompt", event.target.value)}
                  />
                </Row>
                <Row label="Temperature" hint="Higher values make responses more expansive">
                  <Range
                    label="Hermes temperature"
                    min={0}
                    max={2}
                    step={0.05}
                    disabled={isRemote}
                    value={Number(hermes.temperature ?? 0.7)}
                    format={(value) => Number(value).toFixed(2)}
                    onChange={(value) => update("hermes", "temperature", value)}
                  />
                </Row>
                <Row label="Max tokens" hint="Upper bound for each generated response">
                  <input
                    className="settings-text settings-number"
                    type="number"
                    min={128}
                    max={32000}
                    step={128}
                    aria-label="Hermes max tokens"
                    disabled={isRemote}
                    value={hermes.maxTokens ?? 2048}
                    onChange={(event) => update("hermes", "maxTokens", Number(event.target.value))}
                  />
                </Row>
                <Row label="Response timeout" hint="Cancel a stalled gateway request">
                  <Range
                    label="Hermes timeout"
                    min={5000}
                    max={600000}
                    step={5000}
                    disabled={isRemote}
                    value={Number(hermes.timeout ?? 120000)}
                    format={(value) => `${Math.round(value / 1000)}s`}
                    onChange={(value) => update("hermes", "timeout", value)}
                  />
                </Row>
                <Row label="Stream responses" hint="Render text and tool progress as the gateway emits it">
                  <Toggle
                    label="Stream Hermes responses"
                    disabled={isRemote}
                    checked={hermes.stream !== false}
                    onChange={(value) => update("hermes", "stream", value)}
                  />
                </Row>
                <Row label="Context history" hint="Number of prior messages sent with each request">
                  <Range
                    label="Hermes history limit"
                    min={2}
                    max={100}
                    step={1}
                    disabled={isRemote}
                    value={Number(hermes.historyLimit ?? 20)}
                    format={(value) => `${value} msg`}
                    onChange={(value) => update("hermes", "historyLimit", value)}
                  />
                </Row>
                <Row label="Reasoning trace" hint="Show reasoning content when the gateway provides it">
                  <Toggle
                    label="Show Hermes reasoning"
                    disabled={isRemote}
                    checked={hermes.showReasoning !== false}
                    onChange={(value) => update("hermes", "showReasoning", value)}
                  />
                </Row>
                <Row
                  label="Connection test"
                  hint={hermesState?.lastError || "Queries /v1/models and discovers available model IDs"}
                  stacked
                >
                  <div className="hermes-settings-actions">
                    <span className={`hermes-settings-status ${hermesState?.connected ? "good" : ""}`}>
                      {hermesBusy ? "TESTING" : hermesState?.connected ? "LINKED" : "NOT TESTED"}
                    </span>
                    <button
                      type="button"
                      data-air-target
                      className="gmail-action primary"
                      disabled={isRemote || hermesBusy || !hermes.baseUrl}
                      onClick={runHermesTest}
                    >
                      {hermesBusy ? <Loader2 size={13} className="spin" /> : <Radio size={13} />}
                      Test gateway
                    </button>
                  </div>
                </Row>
                <div className="settings-note">
                  <Radio size={14} />
                  <span>
                    Start Hermes Agent with <code>API_SERVER_ENABLED=true</code> and{" "}
                    <code>API_SERVER_KEY=your-secret-key</code>, then run <code>hermes gateway</code>. The API key never
                    reaches the renderer or remote clients; it is attached as a Bearer token by the Electron main process.
                    Remote browsers can view Hermes sessions but cannot change settings or session state.
                  </span>
                </div>
              </div>
            )}

            {section === "telegram" && settings.telegram && (
              <div className="settings-group">
                <GroupTitle icon={MessageCircle} hint="Two-way bot relay through the Bot API">Telegram</GroupTitle>
                <Row label="Enable bridge" hint="Poll Telegram and relay messages through the OpenCode agent">
                  <Toggle
                    label="Enable Telegram bridge"
                    disabled={isRemote}
                    checked={telegram.enabled === true}
                    onChange={(value) => update("telegram", "enabled", value)}
                  />
                </Row>
                <Row label="Bot token" hint="Token from @BotFather · stored in the Electron main process" stacked>
                  <input
                    className="settings-text"
                    type="password"
                    autoComplete="off"
                    aria-label="Telegram bot token"
                    placeholder={isRemote ? "Desktop only" : "123456:ABCDEF..."}
                    disabled={isRemote}
                    value={telegram.botToken || ""}
                    onChange={(event) => update("telegram", "botToken", event.target.value)}
                  />
                </Row>
                <Row label="Allowed chat IDs" hint="Comma or space separated · blank accepts any chat" stacked>
                  <input
                    className="settings-text"
                    aria-label="Allowed Telegram chat IDs"
                    placeholder="123456789, -1001234567890"
                    disabled={isRemote}
                    value={telegram.chatId || ""}
                    onChange={(event) => update("telegram", "chatId", event.target.value)}
                  />
                </Row>
                <Row label="Auto reply" hint="Send agent replies back to Telegram automatically">
                  <Toggle
                    label="Telegram auto reply"
                    disabled={isRemote}
                    checked={telegram.autoReply !== false}
                    onChange={(value) => update("telegram", "autoReply", value)}
                  />
                </Row>
                <Row label="Poll interval" hint="How often the desktop app checks for new messages">
                  <Range
                    label="Telegram poll interval"
                    min={1000}
                    max={60000}
                    step={1000}
                    disabled={isRemote}
                    value={Number(telegram.pollInterval ?? 3000)}
                    format={(value) => `${(value / 1000).toFixed(0)}s`}
                    onChange={(value) => update("telegram", "pollInterval", value)}
                  />
                </Row>
                <Row label="Agent timeout" hint="How long to wait for a reply before reporting an error">
                  <Range
                    label="Telegram agent timeout"
                    min={5000}
                    max={600000}
                    step={5000}
                    disabled={isRemote}
                    value={Number(telegram.timeout ?? 120000)}
                    format={(value) => `${Math.round(value / 1000)}s`}
                    onChange={(value) => update("telegram", "timeout", value)}
                  />
                </Row>
                <Row label="Greeting / status text" hint="Returned by /ping and appended to /status" stacked>
                  <input
                    className="settings-text"
                    aria-label="Telegram status text"
                    placeholder="GOLIATH online · ready"
                    disabled={isRemote}
                    value={telegram.statusText || ""}
                    onChange={(event) => update("telegram", "statusText", event.target.value)}
                  />
                </Row>
                <Row
                  label="Connection test"
                  hint={telegramError || telegramState?.lastError || "Calls Telegram getMe with the configured token"}
                  stacked
                >
                  <div className="hermes-settings-actions">
                    <span className={`hermes-settings-status ${telegramState?.connected ? "good" : ""}`}>
                      {telegramBusy ? "TESTING" : telegramState?.connected ? "LINKED" : "NOT TESTED"}
                    </span>
                    <button
                      type="button"
                      data-air-target
                      className="gmail-action primary"
                      disabled={isRemote || telegramBusy || !telegram.botToken}
                      onClick={runTelegramTest}
                    >
                      {telegramBusy ? <Loader2 size={13} className="spin" /> : <MessageCircle size={13} />}
                      Test bot
                    </button>
                  </div>
                </Row>
                <div className="settings-note">
                  <MessageCircle size={14} />
                  <span>
                    Create a bot with <code>@BotFather</code>, paste its token here, then message the bot from Telegram.
                    Use <code>/ping</code>, <code>/status</code>, or <code>/panel &lt;name&gt;</code>; ordinary messages
                    are relayed to OpenCode and the reply is delivered back to Telegram. Restrict access with allowed
                    chat IDs before exposing the bot. The token is blanked for remote clients, and all configuration,
                    sending, testing, and history clearing are desktop-only.
                  </span>
                </div>
              </div>
            )}

            {section === "gmail" && settings.gmail && (
              <div className="settings-group">
                <GroupTitle icon={Mail}>Gmail connection</GroupTitle>
                <div className={`gmail-card ${gmailConnected ? "connected" : ""}`}>
                  <div className="gmail-card-head">
                    <div className="gmail-identity">
                      <div className="gmail-avatar">
                        {gmailState?.picture ? (
                          <img src={gmailState.picture} alt="" />
                        ) : (
                          <Mail size={16} />
                        )}
                      </div>
                      <div className="gmail-meta">
                        <strong>
                          {gmailConnected
                            ? gmailState?.name || gmailState?.email || "Gmail linked"
                            : "Not connected"}
                        </strong>
                        <span>
                          {gmailConnected
                            ? gmailState?.email || "Google account connected"
                            : "Connect a Google account to read inbox metadata"}
                        </span>
                      </div>
                    </div>
                    <span className={`gmail-badge ${gmailConnected ? "connected" : ""}`}>
                      {gmailConnected ? "LINKED" : "OFFLINE"}
                    </span>
                  </div>

                  {gmailConnected && (
                    <div className="gmail-stats">
                      <div className="gmail-stat">
                        <strong>{gmailStats.unread ?? "--"}</strong>
                        <span>UNREAD</span>
                      </div>
                      <div className="gmail-stat">
                        <strong>{gmailStats.messagesTotal ?? "--"}</strong>
                        <span>MESSAGES</span>
                      </div>
                      <div className="gmail-stat">
                        <strong>{gmailStats.threadsTotal ?? "--"}</strong>
                        <span>THREADS</span>
                      </div>
                    </div>
                  )}

                  {(gmailError || gmailState?.error) && (
                    <div className="gmail-error">{gmailError || gmailState.error}</div>
                  )}

                  <div className="gmail-actions">
                    {gmailConnected ? (
                      <>
                        <button
                          type="button"
                          data-air-target
                          className="gmail-action primary"
                          disabled={Boolean(gmailBusy)}
                          onClick={() => runGmailAction("refresh", () => gmailRefresh())}
                        >
                          {gmailBusy === "refresh" ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                          Refresh
                        </button>
                        <button
                          type="button"
                          data-air-target
                          className="gmail-action"
                          disabled={Boolean(gmailBusy)}
                          onClick={() => runGmailAction("disconnect", () => gmailDisconnect())}
                        >
                          Disconnect
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        data-air-target
                        className="gmail-action primary"
                        disabled={!gmailConfigured || Boolean(gmailBusy) || isRemote}
                        onClick={() => runGmailAction("connect", () => gmailConnect(gmailPayload()))}
                      >
                        {gmailBusy === "connect" ? <Loader2 size={13} className="spin" /> : <Mail size={13} />}
                        {isRemote ? "Desktop only" : "Connect Gmail"}
                      </button>
                    )}
                    <button
                      type="button"
                      data-air-target
                      className="gmail-action"
                      onClick={() => openExternal("https://console.cloud.google.com/apis/credentials")}
                    >
                      OAuth setup
                    </button>
                  </div>

                  <div className="gmail-setup">
                    Authorized redirect URI{" "}
                    <code>{gmailState?.redirectUri || "http://127.0.0.1:49211/callback"}</code>
                  </div>
                </div>

                <GroupTitle icon={Info}>OAuth credentials</GroupTitle>
                <Row
                  label="Client ID"
                  hint="Google Cloud → APIs & Services → Credentials → OAuth client ID"
                  stacked
                >
                  <input
                    className="settings-text"
                    type="text"
                    aria-label="Gmail Client ID"
                    autoComplete="off"
                    placeholder="xxxxxxxx.apps.googleusercontent.com"
                    disabled={isRemote}
                    value={settings.gmail.clientId || ""}
                    onChange={(event) => update("gmail", "clientId", event.target.value)}
                  />
                </Row>
                <Row
                  label="Client Secret"
                  hint="Kept on this host and hidden from remote browser sessions"
                  stacked
                >
                  <input
                    className="settings-text"
                    type="password"
                    aria-label="Gmail Client Secret"
                    autoComplete="off"
                    placeholder="Google OAuth client secret"
                    disabled={isRemote}
                    value={settings.gmail.clientSecret || ""}
                    onChange={(event) => update("gmail", "clientSecret", event.target.value)}
                  />
                </Row>
                <Row label="Header status chip" hint="Show Gmail connection state in the top bar">
                  <Toggle
                    label="Header Gmail chip"
                    checked={settings.gmail.showHeaderStatus !== false}
                    disabled={isRemote}
                    onChange={(value) => update("gmail", "showHeaderStatus", value)}
                  />
                </Row>
                <div className="settings-note">
                  <Mail size={14} />
                  <span>
                    Uses Google OAuth 2.0 with PKCE and read-only Gmail access. Tokens stay on the host in{" "}
                    <strong>goliath-gmail.json</strong>. Connect and disconnect are desktop-only actions.
                  </span>
                </div>
              </div>
            )}

            {section === "memory" && settings.chatMemory && (
              <div className="settings-group">
                <GroupTitle icon={Database}>Persistent context</GroupTitle>
                <Row label="Save chat memory" hint="Keep messages locally so they survive app restarts">
                  <Toggle
                    label="Save chat memory"
                    checked={settings.chatMemory.enabled}
                    onChange={(v) => update("chatMemory", "enabled", v)}
                  />
                </Row>
                <Row label="Restore last conversation" hint="Reload remembered messages when the dashboard starts">
                  <Toggle
                    label="Restore last conversation"
                    checked={settings.chatMemory.restoreOnLaunch}
                    onChange={(v) => update("chatMemory", "restoreOnLaunch", v)}
                  />
                </Row>
                <Row label="Import OpenCode history" hint="Bring existing messages from the active OpenCode session into memory">
                  <Toggle
                    label="Import OpenCode history"
                    checked={settings.chatMemory.importOpenCodeHistory}
                    onChange={(v) => update("chatMemory", "importOpenCodeHistory", v)}
                  />
                </Row>
                <GroupTitle icon={History}>Retention</GroupTitle>
                <Row label="Remembered sessions" hint="How many conversations stay searchable">
                  <Range
                    label="Remembered sessions"
                    min={5}
                    max={100}
                    step={5}
                    value={settings.chatMemory.maxSessions}
                    format={(v) => `${v} sessions`}
                    onChange={(v) => update("chatMemory", "maxSessions", v)}
                  />
                </Row>
                <Row label="Messages per session" hint="Oldest messages are trimmed first when the limit is reached">
                  <Range
                    label="Messages per session"
                    min={50}
                    max={1000}
                    step={50}
                    value={settings.chatMemory.maxMessages}
                    format={(v) => `${v} messages`}
                    onChange={(v) => update("chatMemory", "maxMessages", v)}
                  />
                </Row>
                <div className="settings-note">
                  <Database size={14} />
                  <span>
                    Memory is stored on the host in <strong>goliath-chat-memory.json</strong>. Use the history button in
                    the chat header to search, recall, forget, or clear conversations.
                  </span>
                </div>
              </div>
            )}

            {section === "gestures" && (
              <div className="settings-group">
                <GroupTitle icon={Camera}>Vision subsystem</GroupTitle>
                <Row
                  label="Camera source"
                  hint="Choose which connected camera feeds gestures and Face ID · refresh after granting permission to see names"
                >
                  <CameraSourceSelect
                    value={settings.gestures.cameraDeviceId || ""}
                    onChange={(deviceId) => update("gestures", "cameraDeviceId", deviceId)}
                  />
                </Row>
                <Row label="Gesture actions" hint="Master switch for all hand-gesture commands">
                  <Toggle label="Gesture actions" checked={settings.gestures.enabled} onChange={(v) => update("gestures", "enabled", v)} />
                </Row>
                <Row label="Sensitivity" hint="Pinch threshold — lower is more sensitive">
                  <Range
                    label="Gesture sensitivity"
                    min={0.6}
                    max={1.6}
                    step={0.05}
                    value={settings.gestures.sensitivity}
                    format={(v) => v.toFixed(2)}
                    onChange={(v) => update("gestures", "sensitivity", v)}
                  />
                </Row>
                <Row label="Air control on start" hint="Enable the fingertip cursor when the camera starts">
                  <Toggle label="Air control on start" checked={settings.gestures.airControlByDefault} onChange={(v) => update("gestures", "airControlByDefault", v)} />
                </Row>
                <Row label="Action cooldown" hint="Minimum delay between repeated gestures">
                  <Range
                    label="Action cooldown"
                    min={400}
                    max={2500}
                    step={100}
                    value={settings.gestures.cooldown}
                    format={(v) => `${(v / 1000).toFixed(1)} s`}
                    onChange={(v) => update("gestures", "cooldown", v)}
                  />
                </Row>
                <Row label="Stability frames" hint="Consecutive frames required to confirm a gesture">
                  <Range
                    label="Stability frames"
                    min={3}
                    max={10}
                    step={1}
                    value={settings.gestures.stabilityFrames}
                    format={(v) => `${v} frames`}
                    onChange={(v) => update("gestures", "stabilityFrames", v)}
                  />
                </Row>
                <GroupTitle icon={Hand}>Enabled gestures</GroupTitle>
                <div className="gesture-toggle-grid">
                  {Object.entries(GESTURES).map(([name, meta]) => (
                    <button
                      key={name}
                      type="button"
                      data-air-target
                      className={`gesture-toggle ${settings.gestures[meta.setting] ? "on" : ""}`}
                      onClick={() => update("gestures", meta.setting, !settings.gestures[meta.setting])}
                    >
                      <span>{meta.icon}</span>
                      {meta.defaultLabel}
                      {settings.gestures[meta.setting] && <Check size={12} />}
                    </button>
                  ))}
                </div>

                <GroupTitle icon={Zap} hint="Tap a gesture to rebind it">Action bindings</GroupTitle>
                <div className="binding-editor">
                  <div className="binding-tabs">
                    {Object.entries(GESTURES).map(([name, meta]) => {
                      const binding = resolveBinding(settings.gestures, name);
                      const enabled = settings.gestures.enabled !== false && settings.gestures[meta.setting] !== false;
                      return (
                        <button
                          key={name}
                          type="button"
                          data-air-target
                          className={`binding-tab ${selectedGesture === name ? "selected" : ""} ${enabled ? "" : "disabled"}`}
                          onClick={() => setSelectedGesture(name)}
                          title={enabled ? binding.label : `${binding.label} (disabled)`}
                        >
                          <span>{meta.icon}</span>
                          <strong>{binding.label}</strong>
                        </button>
                      );
                    })}
                  </div>

                  {selectedBinding && (
                    <div className="binding-fields">
                      <Row label="Action" hint={selectedAction?.hint || "Choose what this gesture does"} stacked>
                        <select
                          className="settings-select"
                          aria-label={`${selectedMeta.defaultLabel} action`}
                          value={selectedBinding.action}
                          onChange={(event) => changeBindingAction(selectedGesture, event.target.value)}
                        >
                          {GESTURE_ACTIONS.map((action) => (
                            <option key={action.id} value={action.id}>
                              {action.label}
                            </option>
                          ))}
                        </select>
                      </Row>
                      <Row label="Deck label" hint="Shown on the gesture stage and in the action log" stacked>
                        <input
                          className="settings-text"
                          aria-label={`${selectedMeta.defaultLabel} label`}
                          maxLength={48}
                          value={selectedBinding.label}
                          onChange={(event) => updateBinding(selectedGesture, { label: event.target.value })}
                        />
                      </Row>
                      {selectedAction?.valueLabel && (
                        <Row label={selectedAction.valueLabel} hint={selectedAction.valueHint} stacked>
                          <textarea
                            className="settings-text binding-value"
                            aria-label={`${selectedMeta.defaultLabel} ${selectedAction.valueLabel}`}
                            rows={3}
                            maxLength={500}
                            placeholder={selectedAction.placeholder}
                            value={selectedBinding.value}
                            onChange={(event) => updateBinding(selectedGesture, { value: event.target.value })}
                          />
                        </Row>
                      )}
                      <div className="binding-actions">
                        <button type="button" data-air-target className="binding-test" onClick={testBinding}>
                          <Play size={12} /> Test action
                        </button>
                        <button
                          type="button"
                          data-air-target
                          onClick={() => update("gestures", "bindings", {
                            ...gestureBindings,
                            [selectedGesture]: defaultBinding(selectedGesture),
                          })}
                        >
                          <RotateCcw size={12} /> Reset binding
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="settings-note">
                  <Zap size={14} />
                  <span>
                    Bindings are saved to the host and update the gesture deck immediately. Preset prompts are sent to
                    OpenCode; terminal commands run in the local shell when the gesture fires.
                  </span>
                </div>
              </div>
            )}

            {section === "faceId" && (
              <div className="settings-group">
                <GroupTitle icon={ScanFace}>Recognition engine</GroupTitle>
                <Row label="Face recognition" hint="Identify the operator from the webcam feed">
                  <Toggle label="Face recognition" checked={settings.faceId.enabled} onChange={(v) => update("faceId", "enabled", v)} />
                </Row>
                <Row label="Match threshold" hint="Higher values require a closer landmark match">
                  <Range
                    label="Match threshold"
                    min={0.6}
                    max={0.95}
                    step={0.01}
                    value={settings.faceId.confidenceThreshold}
                    format={(v) => v.toFixed(2)}
                    onChange={(v) => update("faceId", "confidenceThreshold", v)}
                  />
                </Row>
                <Row label="Gate gestures" hint="Only accept hand commands from a recognized operator">
                  <Toggle
                    label="Gate gestures"
                    checked={settings.faceId.requireFaceForGestures}
                    onChange={(v) => update("faceId", "requireFaceForGestures", v)}
                  />
                </Row>
                <Row label="Show identity" hint="Display the recognized operator in the gesture panel">
                  <Toggle label="Show identity" checked={settings.faceId.showIdentity} onChange={(v) => update("faceId", "showIdentity", v)} />
                </Row>

                <GroupTitle icon={Camera} hint={face?.state?.status ? face.state.status.toUpperCase() : "IDLE"}>
                  Enrolled operators
                </GroupTitle>
                <div className="face-enroll">
                  <input
                    className="settings-text"
                    aria-label="Operator name"
                    placeholder="Operator name"
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                    onKeyDown={(event) => event.key === "Enter" && !capturing && handleEnroll()}
                  />
                  <button type="button" data-air-target onClick={handleEnroll} disabled={capturing || !cameraActive || !settings.faceId.enabled}>
                    {capturing ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
                    {capturing ? "CAPTURING" : "CAPTURE"}
                  </button>
                </div>
                {captureError && <div className="face-error">{captureError}</div>}
                {!cameraActive && (
                  <div className="settings-note">
                    <Camera size={14} />
                    <span>Enable the camera in the Gesture panel before enrolling a face.</span>
                  </div>
                )}
                <div className="face-profiles">
                  {faces.length === 0 && <div className="face-empty">No operators enrolled yet</div>}
                  {faces.map((profile) => (
                    <div key={profile.id} className="face-profile">
                      <ScanFace size={14} />
                      {editingId === profile.id ? (
                        <input
                          className="settings-text face-edit"
                          aria-label="Rename operator"
                          value={editName}
                          autoFocus
                          onChange={(event) => setEditName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              onRenameFace?.(profile.id, editName);
                              setEditingId(null);
                            }
                            if (event.key === "Escape") setEditingId(null);
                          }}
                        />
                      ) : (
                        <span className="face-name">{profile.name}</span>
                      )}
                      <span className="face-meta">{new Date(profile.createdAt).toLocaleDateString()}</span>
                      <button
                        type="button"
                        data-air-target
                        title="Rename"
                        onClick={() => {
                          setEditingId(profile.id);
                          setEditName(profile.name);
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button type="button" data-air-target title="Remove" onClick={() => onRemoveFace?.(profile.id)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="settings-note">
                  <Info size={14} />
                  <span>
                    Face signatures are geometry derived from 478 facial landmarks and stored only on this machine —
                    no images are saved and nothing leaves the device.
                  </span>
                </div>
              </div>
            )}

            {section === "terminal" && (
              <div className="settings-group">
                <GroupTitle icon={TerminalSquare}>Local shell</GroupTitle>
                <Row label="Terminal access" hint="Show the Terminal tab and allow Ctrl + ` to open it">
                  <Toggle label="Terminal access" checked={settings.terminal.enabled} onChange={(v) => update("terminal", "enabled", v)} />
                </Row>
                <Row label="Font size" hint="Character size in the terminal viewport">
                  <Range
                    label="Terminal font size"
                    min={10}
                    max={18}
                    step={1}
                    value={settings.terminal.fontSize}
                    format={(v) => `${v} px`}
                    onChange={(v) => update("terminal", "fontSize", v)}
                  />
                </Row>
                <Row label="Scrollback" hint="Lines retained in the terminal buffer">
                  <Range
                    label="Terminal scrollback"
                    min={500}
                    max={10000}
                    step={500}
                    value={settings.terminal.scrollback}
                    format={(v) => `${v} lines`}
                    onChange={(v) => update("terminal", "scrollback", v)}
                  />
                </Row>
                <Row
                  label="Start directory"
                  hint="Leave blank to start in your home directory · changes apply on terminal restart"
                  stacked
                >
                  <input
                    className="settings-text"
                    aria-label="Terminal start directory"
                    placeholder="default (home directory)"
                    value={settings.terminal.startDirectory}
                    onChange={(event) => update("terminal", "startDirectory", event.target.value)}
                  />
                </Row>
                <div className="settings-note">
                  <Terminal size={14} />
                  <span>
                    Commands execute in a real local shell via the desktop app. Use <strong>help</strong> for built-ins
                    including <strong>goliath status</strong> and <strong>goliath theme</strong>. Full-screen TTY programs
                    (editors, interactive prompts) are not supported.
                  </span>
                </div>
              </div>
            )}

            {section === "remote" && settings.remote && (
              <RemoteSettings settings={settings} onPatch={onPatch} authUser={authUser} />
            )}

            {section === "cloudflare" && <CloudflareSettings />}

            {section === "appearance" && (
              <div className="settings-group">
                <GroupTitle icon={Palette}>Active accent</GroupTitle>
                <div className="accent-grid">
                  {Object.entries(ACCENTS).map(([key, accent]) => (
                    <button
                      key={key}
                      type="button"
                      data-air-target
                      className={`accent-swatch ${settings.appearance.accent === key ? "selected" : ""}`}
                      style={{ "--swatch": accent.color, "--swatch-rgb": accent.rgb }}
                      onClick={() => update("appearance", "accent", key)}
                    >
                      <span className="accent-dot" />
                      <span>{accent.name}</span>
                      {settings.appearance.accent === key && <Check size={13} />}
                    </button>
                  ))}
                </div>

                <GroupTitle icon={Box}>Interface depth</GroupTitle>
                <Row label="Render mode" hint="3D adds spatial depth and activates the live neural memory visualizer" stacked>
                  <Segmented
                    label="Render mode"
                    value={settings.appearance.viewMode || "2d"}
                    options={[
                      { value: "2d", label: "2D Flat" },
                      { value: "3d", label: "3D Spatial" },
                    ]}
                    onChange={(value) => update("appearance", "viewMode", value)}
                  />
                </Row>
                {(settings.appearance.viewMode || "2d") === "3d" && (
                  <Row label="Neural motion" hint="Rotate and pulse the memory and system networks">
                    <Toggle
                      label="Neural motion"
                      checked={settings.appearance.neuralMotion !== false}
                      onChange={(value) => update("appearance", "neuralMotion", value)}
                    />
                  </Row>
                )}
                <div className="settings-note">
                  <Box size={14} />
                  <span>
                    <strong>3D Spatial</strong> gives the deck depth and turns the <strong>Neural</strong> tab into a
                    rotating memory constellation and neural system map. Drag a scene to orbit it and scroll to zoom.
                    2D keeps the classic flat interface.
                  </span>
                </div>

                <GroupTitle icon={Monitor}>Display resolution</GroupTitle>
                <div className="resolution-grid">
                  {Object.entries(RESOLUTION_PROFILES).map(([key, profile]) => (
                    <button
                      key={key}
                      type="button"
                      data-air-target
                      className={`resolution-option ${settings.appearance.resolution === key ? "selected" : ""}`}
                      onClick={() => chooseResolution(key)}
                      title={`${profile.label} · ${profile.detail}`}
                    >
                      <strong>{profile.label}</strong>
                      <span>{profile.detail}</span>
                      {settings.appearance.resolution === key && <Check size={13} />}
                    </button>
                  ))}
                </div>
                <div className="settings-note">
                  <Monitor size={14} />
                  <span>
                    Desktop profiles resize the GOLIATH window and clamp to your current display. Remote browsers apply
                    the matching interface scale only.
                  </span>
                </div>

                <GroupTitle icon={Monitor}>Display output</GroupTitle>
                <Row label="Target display" hint="Move the GOLIATH window to a connected monitor">
                  <select
                    aria-label="Target display"
                    className="settings-select"
                    value={selectedDisplayId}
                    disabled={isRemote || displays.length === 0}
                    onChange={(event) => onChangeDisplay?.(event.target.value)}
                  >
                    <option value="primary">Primary display</option>
                    {displays.map((display) => (
                      <option key={display.id} value={display.id}>
                        {display.label} · {display.detail}{display.current ? " · Active" : ""}
                      </option>
                    ))}
                  </select>
                </Row>
                <div className="settings-note">
                  <Monitor size={14} />
                  <span>
                    Choose a monitor here or from the footer selector. Remote browsers can preview this setting but
                    cannot move the host window.
                  </span>
                </div>

                <GroupTitle icon={Type}>Text size</GroupTitle>
                <Row label="Readability" hint="Scale labels, chat text, menus, and controls independently of UI zoom">
                  <Segmented
                    label="Text size"
                    value={settings.appearance.textSize || "medium"}
                    options={Object.entries(TEXT_SIZE_PRESETS).map(([key, preset]) => ({
                      value: key,
                      label: preset.label,
                    }))}
                    onChange={(value) => update("appearance", "textSize", value)}
                  />
                </Row>

                <GroupTitle icon={Monitor}>Density</GroupTitle>
                <Row label="Compact mode" hint="Reduce panel padding and spacing">
                  <Toggle label="Compact mode" checked={settings.appearance.compactMode} onChange={(v) => update("appearance", "compactMode", v)} />
                </Row>
                <Row label="Interface scale" hint="Adjust text and control sizing">
                  <Range
                    label="Interface scale"
                    min={0.9}
                    max={1.15}
                    step={0.05}
                    value={settings.appearance.fontScale}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => update("appearance", "fontScale", v)}
                  />
                </Row>

                <GroupTitle icon={SlidersHorizontal}>Panel layout</GroupTitle>
                <div className="settings-note">
                  <SlidersHorizontal size={14} />
                  <span>
                    Drag the divider between the telemetry and console panels, or above the gesture dock, to resize the
                    command deck. Double-click a divider to reset it.
                  </span>
                </div>
                <Row label="Telemetry panel width" hint="Width of the left system status column">
                  <Range
                    label="Telemetry panel width"
                    min={LAYOUT_LIMITS.vitalsWidth.min}
                    max={LAYOUT_LIMITS.vitalsWidth.max}
                    step={8}
                    value={layout.vitalsWidth}
                    format={(v) => `${v}px`}
                    onChange={(v) => update("layout", "vitalsWidth", v)}
                  />
                </Row>
                <Row label="Gesture panel height" hint="Height of the camera and gesture dock">
                  <Range
                    label="Gesture panel height"
                    min={LAYOUT_LIMITS.gestureHeight.min}
                    max={LAYOUT_LIMITS.gestureHeight.max}
                    step={8}
                    value={layout.gestureHeight}
                    format={(v) => `${v}px`}
                    onChange={(v) => update("layout", "gestureHeight", v)}
                  />
                </Row>
                <Row label="Reset layout" hint="Restore the default panel sizes">
                  <button
                    type="button"
                    data-air-target
                    className="settings-done"
                    onClick={() => onPatch({ layout: { ...DEFAULT_SETTINGS.layout } })}
                  >
                    <RotateCcw size={13} /> Reset panels
                  </button>
                </Row>
              </div>
            )}

            {section === "about" && (
              <div className="settings-about">
                <div className="about-mark">
                  <div className="about-ring" />
                  <span>GOLIATH</span>
                </div>
                <div className="about-title">COMMAND DECK</div>
                <div className="about-sub">A local AI command console with live telemetry and hand-gesture control.</div>
                <div className="about-table">
                  <div><span>Version</span><strong>v{info?.displayVersion || "1.2"} ({info?.version || "1.2.0"})</strong></div>
                  <div><span>Electron</span><strong>{info?.electron || "--"}</strong></div>
                  <div><span>Node</span><strong>{info?.node || "--"}</strong></div>
                  <div><span>Platform</span><strong>{info ? `${info.platform} / ${info.arch || "--"}` : "--"}</strong></div>
                </div>
                <div className="about-actions">
                  <button type="button" data-air-target onClick={() => openLog()}>
                    <Eye size={14} /> Open log file
                  </button>
                  <button type="button" data-air-target onClick={() => openExternal("https://opencode.ai/docs/")}>
                    OpenCode docs
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="settings-footer">
          <button type="button" data-air-target className="settings-reset" onClick={onReset} disabled={isRemote} title={isRemote ? "Resetting settings is desktop-only" : undefined}>
            <RotateCcw size={13} /> Reset to defaults
          </button>
          <button type="button" data-air-target className="settings-done" onClick={onClose}>
            <Check size={14} /> Done
          </button>
        </div>
      </div>
    </div>
  );
}
