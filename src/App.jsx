import React, { useCallback, useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle, Bot, Box, Clock, Cpu, FolderOpen, Gauge, HardDrive, List, MessageCircle, Monitor, Network, Radio, ShieldCheck, TerminalSquare, Workflow } from "lucide-react";
import {
  getDisplays,
  getDomainStatuses,
  getInfo,
  gmailStatus,
  isRemote,
  getSettings,
  getStats,
  initOpenCode,
  listFaces,
  removeFace,
  renameFace,
  resetSettings,
  selectChatSession,
  setSettings,
  subscribe,
  windowAction,
} from "./api.js";
import { useFaceRecognition } from "./faces/useFaceRecognition.js";
import { useVoiceAssistant } from "./voice/useVoiceAssistant.js";
import { parseVoiceCommand } from "./voice/voiceCommands.js";
import { cancelSpeech, speak } from "./voice/speak.js";
import {
  ACCENTS,
  TEXT_SIZE_PRESETS,
  displayTemp,
  tempSymbol,
  clampLayoutValue,
  deepMerge,
  LAYOUT_LIMITS,
  normalizeDisplayId,
  normalizeLayoutSettings,
  normalizeTempAlerts,
  normalizeVoiceSettings,
  resolveDisplaySelection,
  tempAlertLevel,
  tempAlertLimit,
} from "./settings.js";
import { Header } from "./components/Header.jsx";
import { VitalsPanel } from "./components/Vitals.jsx";
import { ChatPanel } from "./components/ChatPanel.jsx";
import { GesturePanel } from "./components/GesturePanel.jsx";
import { TerminalPanel } from "./components/TerminalPanel.jsx";
import { WorkflowPanel } from "./components/WorkflowPanel.jsx";
import { CronPanel } from "./components/CronPanel.jsx";
import { QueuePanel } from "./components/QueuePanel.jsx";
import { ProjectsPanel } from "./components/ProjectsPanel.jsx";
import { HermesPanel } from "./components/HermesPanel.jsx";
import { TelegramPanel } from "./components/TelegramPanel.jsx";
import { NeuralPanel } from "./components/NeuralPanel.jsx";
import { SettingsModal } from "./components/SettingsModal.jsx";
import { RemoteAuth } from "./components/RemoteAuth.jsx";

const EMPTY_HISTORY = {
  cpuTemp: [],
  cpuLoad: [],
  gpuTemp: [],
  gpuLoad: [],
  ram: [],
  networkRx: [],
  networkTx: [],
};

function App() {
  const [authUser, setAuthUser] = useState(isRemote ? null : { username: "operator", role: "admin" });
  if (isRemote && !authUser) return <RemoteAuth onAuthenticated={setAuthUser} />;
  return <Dashboard authUser={authUser} />;
}

export default App;

function appendHistory(history, stats, length) {
  if (!stats) return history;
  const push = (key, value) => [...(history[key] || []), value].slice(-length);
  return {
    cpuTemp: push("cpuTemp", stats.cpu?.temp),
    cpuLoad: push("cpuLoad", stats.cpu?.usage),
    gpuTemp: push("gpuTemp", stats.gpu?.temp),
    gpuLoad: push("gpuLoad", stats.gpu?.utilization),
    ram: push("ram", stats.ram?.percent),
    networkRx: push("networkRx", stats.network?.rxSec),
    networkTx: push("networkTx", stats.network?.txSec),
  };
}

function describeThermalAlert(kind, level, celsius, config, unit) {
  const limit = tempAlertLimit(level, config);
  const measured = `${displayTemp(celsius, unit)}${tempSymbol(unit)}`;
  const threshold = `${displayTemp(limit, unit)}${tempSymbol(unit)}`;
  const label = level === "critical" ? "CRITICAL" : "WARNING";
  return `${kind.toUpperCase()} THERMAL ${label} · ${measured} / LIMIT ${threshold}`;
}

function Dashboard({ authUser }) {
  const [settings, setSettingsState] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState("general");
  const [gmail, setGmail] = useState({ connected: false, configured: false });
  const [rightTab, setRightTab] = useState("chat");
  const [stats, setStats] = useState(null);
  const [history, setHistory] = useState(EMPTY_HISTORY);
  const [domainStatus, setDomainStatus] = useState({ statuses: [], checkedAt: null, config: null });
  const [opencode, setOpencode] = useState({ status: "connecting", detail: "Establishing link" });
  const [cameraStatus, setCameraStatus] = useState("idle");
  const [airControl, setAirControl] = useState(false);
  const [command, setCommand] = useState(null);
  const [focusPanel, setFocusPanel] = useState(null);
  const [toast, setToast] = useState(null);
  const [booting, setBooting] = useState(false);
  const [info, setInfo] = useState(null);
  const [faces, setFaces] = useState([]);
  const [displays, setDisplays] = useState([]);
  const toastTimer = useRef(null);
  const panelIndex = useRef(0);
  const cameraVideoRef = useRef(null);
  const gridRef = useRef(null);
  const layoutDragRef = useRef(null);
  const layoutDraftRef = useRef(null);
  const [layoutDraft, setLayoutDraft] = useState(null);
  const settingsRef = useRef(settings);
  const tempAlertStateRef = useRef({
    cpu: { level: null, lastAt: 0 },
    gpu: { level: null, lastAt: 0 },
  });
  settingsRef.current = settings;
  const savedLayout = normalizeLayoutSettings(settings?.layout);
  const layout = layoutDraft || savedLayout;

  const face = useFaceRecognition({
    videoRef: cameraVideoRef,
    active: cameraStatus === "active",
    enabled: settings?.faceId?.enabled === true,
    threshold: settings?.faceId?.confidenceThreshold ?? 0.82,
    faces,
  });
  const faceRef = useRef(face);
  faceRef.current = face;

  const refreshFaces = useCallback(() => {
    listFaces().then((value) => setFaces(Array.isArray(value) ? value : []));
  }, []);

  const refreshDisplays = useCallback(() => {
    if (isRemote) return Promise.resolve();
    return getDisplays().then((value) => setDisplays(Array.isArray(value) ? value : []));
  }, []);

  useEffect(() => {
    refreshFaces();
    refreshDisplays();
  }, [refreshFaces, refreshDisplays]);

  const showToast = useCallback((message, severity = "info", speechEvent = "actionConfirmations") => {
    setToast({ message, severity });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), settingsRef.current?.general?.toastDuration || 2200);
    if (speechEvent) speak(message, settingsRef.current, { event: speechEvent });
  }, []);

  // Load persisted settings and react to changes from the main process.
  useEffect(() => {
    let alive = true;
    getSettings().then((value) => alive && setSettingsState(value));
    const unsubscribers = [
      subscribe("settings:changed", (value) => alive && setSettingsState(value)),
      subscribe("opencode:model", (payload) =>
        alive && setOpencode((prev) => ({
          ...prev,
          model: payload.model,
          detail: payload.detail || prev.detail,
          providerId: payload.providerId || prev.providerId || "opencode",
          providerName: payload.providerName || prev.providerName || "OpenCode",
        }))
      ),
    ];
    return () => {
      alive = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe?.());
    };
  }, []);

  // Domain health is pushed by the main process; poll as a fallback for remote/preview clients.
  useEffect(() => {
    let alive = true;
    const unsubscribers = [
      subscribe("domain:status", (value) => alive && setDomainStatus(value || { statuses: [] })),
    ];
    const refresh = () => {
      getDomainStatuses()
        .then((result) => alive && setDomainStatus(result?.data || result || { statuses: [] }))
        .catch(() => {});
    };
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      alive = false;
      clearInterval(timer);
      unsubscribers.forEach((unsubscribe) => unsubscribe?.());
    };
  }, []);

  // Threshold edits should re-evaluate immediately on the next sample.
  const alertConfigKey = JSON.stringify(normalizeTempAlerts(settings?.telemetry?.tempAlerts));
  useEffect(() => {
    tempAlertStateRef.current = {
      cpu: { level: null, lastAt: 0 },
      gpu: { level: null, lastAt: 0 },
    };
  }, [alertConfigKey]);

  // Gmail link state is pushed by the main process after connect/refresh/disconnect.
  useEffect(() => {
    let alive = true;
    gmailStatus().then((value) => alive && setGmail(value || { connected: false }));
    const unsubscribe = subscribe("gmail:status", (value) => alive && setGmail(value));
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  // Workflows, cron schedules, and queued tasks can drive the dashboard: toasts and panel focus.
  useEffect(() => {
    const handleAutomationAction = (payload) => {
      if (!payload) return;
      if (payload.type === "toast") {
        showToast(payload.message || "GOLIATH automation complete");
        return;
      }
      if (payload.type === "chat") {
        setRightTab("chat");
        setCommand({ type: "send-text", text: payload.text || "", nonce: Date.now() });
        return;
      }
      if (payload.type === "panel") {
        const panel = payload.panel;
        if (panel === "chat" || panel === "terminal" || panel === "workflow" || panel === "cron" || panel === "queue" || panel === "hermes" || panel === "telegram" || panel === "neural") {
          setRightTab(panel);
          if (panel === "chat") setCommand({ type: "focus", nonce: Date.now() });
        } else {
          setFocusPanel(panel);
        }
      }
    };
    const unsubscribers = [
      subscribe("workflow:action", handleAutomationAction),
      subscribe("cron:action", handleAutomationAction),
      subscribe("queue:action", handleAutomationAction),
      subscribe("telegram:action", handleAutomationAction),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  }, [showToast]);

  // A remote session can expire or be revoked by an administrator.
  useEffect(() => {
    if (!isRemote) return undefined;
    return subscribe("auth:required", () => window.location.reload());
  }, []);

  const updateSettings = useCallback((patch) => {
    setSettingsState((prev) => deepMerge(prev || {}, patch));
    setSettings(patch).then((result) => {
      if (result?.ok && result.settings) setSettingsState(result.settings);
    });
  }, []);

  const saveLayout = useCallback((next) => {
    updateSettings({ layout: normalizeLayoutSettings(next) });
  }, [updateSettings]);

  const beginLayoutResize = useCallback((axis, event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const current = normalizeLayoutSettings(settingsRef.current?.layout);
    const min = LAYOUT_LIMITS[axis === "x" ? "vitalsWidth" : "gestureHeight"].min;
    const max = axis === "x"
      ? Math.min(
          LAYOUT_LIMITS.vitalsWidth.max,
          Math.max(min, (gridRef.current?.clientWidth || window.innerWidth) - 420 - 24)
        )
      : Math.min(
          LAYOUT_LIMITS.gestureHeight.max,
          Math.max(min, Math.round(window.innerHeight * 0.62))
        );
    const initial = Math.min(max, Math.max(min, current[axis === "x" ? "vitalsWidth" : "gestureHeight"]));
    layoutDragRef.current = {
      axis,
      pointerId: event.pointerId,
      origin: axis === "x" ? event.clientX : event.clientY,
      initial,
      min,
      max,
      changed: false,
    };
    layoutDraftRef.current = current;
  }, []);

  const moveLayoutResize = useCallback((event) => {
    const drag = layoutDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const key = drag.axis === "x" ? "vitalsWidth" : "gestureHeight";
    const delta = drag.axis === "x" ? event.clientX - drag.origin : drag.origin - event.clientY;
    const value = Math.min(drag.max, Math.max(drag.min, drag.initial + delta));
    const next = {
      ...normalizeLayoutSettings(settingsRef.current?.layout),
      ...(layoutDraftRef.current || {}),
      [key]: Math.round(value),
    };
    drag.changed = true;
    layoutDraftRef.current = next;
    setLayoutDraft(next);
  }, []);

  const finishLayoutResize = useCallback((event) => {
    const drag = layoutDragRef.current;
    if (!drag || (event?.pointerId != null && drag.pointerId !== event.pointerId)) return;
    layoutDragRef.current = null;
    try {
      event?.currentTarget?.releasePointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture may already have been released by the browser.
    }
    const next = layoutDraftRef.current;
    layoutDraftRef.current = null;
    setLayoutDraft(null);
    if (drag.changed && next) saveLayout(next);
  }, [saveLayout]);

  const handleLayoutKeyDown = useCallback((axis, event) => {
    const key = axis === "x" ? "vitalsWidth" : "gestureHeight";
    const current = normalizeLayoutSettings(settingsRef.current?.layout)[key];
    const step = event.shiftKey ? 40 : 16;
    let value;
    if (event.key === "Home") value = LAYOUT_LIMITS[key].default;
    else if (event.key === "End") value = LAYOUT_LIMITS[key].max;
    else if (axis === "x" && event.key === "ArrowLeft") value = current - step;
    else if (axis === "x" && event.key === "ArrowRight") value = current + step;
    else if (axis === "y" && event.key === "ArrowUp") value = current - step;
    else if (axis === "y" && event.key === "ArrowDown") value = current + step;
    else return;
    event.preventDefault();
    saveLayout({ ...normalizeLayoutSettings(settingsRef.current?.layout), [key]: value });
  }, [saveLayout]);

  const resetAllSettings = useCallback(() => {
    resetSettings().then((result) => {
      if (result?.ok && result.settings) setSettingsState(result.settings);
      refreshDisplays();
      showToast("SETTINGS RESTORED TO DEFAULTS");
    });
  }, [refreshDisplays, showToast]);

  const selectedDisplayId = resolveDisplaySelection(settings, displays);
  const handleDisplayChange = useCallback(
    (value) => {
      const displayId = normalizeDisplayId(value);
      const selected = displays.find((item) => String(item.id) === String(displayId));
      const label = displayId === "primary"
        ? "PRIMARY DISPLAY"
        : (selected?.label || "DISPLAY").replace(" · Primary", "");
      updateSettings({ appearance: { displayId } });
      if (!isRemote) {
        Promise.resolve(windowAction({ type: "display", displayId }))
          .then(() => refreshDisplays())
          .catch(() => refreshDisplays());
      }
      showToast(`DISPLAY · ${label.toUpperCase()}`);
    },
    [displays, refreshDisplays, showToast, updateSettings]
  );

  const removeFaceProfile = useCallback((id) => {
    removeFace(id).then((result) => result?.faces && setFaces(result.faces));
  }, []);

  const renameFaceProfile = useCallback((id, name) => {
    renameFace(id, name).then((result) => result?.faces && setFaces(result.faces));
  }, []);

  const onFaceCaptured = useCallback(
    (result) => {
      if (result?.faces) setFaces(result.faces);
      showToast("OPERATOR PROFILE ENROLLED");
    },
    [showToast]
  );

  const handleTerminalAction = useCallback(
    (payload) => {
      if (payload?.action === "theme") updateSettings({ appearance: { accent: payload.value } });
    },
    [updateSettings]
  );

  const terminalEnabled = settings?.terminal?.enabled !== false;

  const openProjectTerminal = useCallback(
    (cwd) => {
      if (!terminalEnabled) {
        showToast("TERMINAL IS DISABLED IN SETTINGS", "error");
        return;
      }
      setRightTab("terminal");
      setCommand({ type: "terminal-cwd", cwd, nonce: Date.now() });
    },
    [terminalEnabled, showToast]
  );

  // Ctrl + ` toggles the terminal console.
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && (event.code === "Backquote" || event.key === "`")) {
        event.preventDefault();
        if (terminalEnabled) setRightTab((tab) => (tab === "terminal" ? "chat" : "terminal"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [terminalEnabled]);

  useEffect(() => {
    if (!terminalEnabled) setRightTab("chat");
  }, [terminalEnabled]);

  // Apply appearance settings to the document.
  useEffect(() => {
    if (!settings) return;
    const accent = ACCENTS[settings.appearance.accent] || ACCENTS.cyan;
    const root = document.documentElement;
    root.style.setProperty("--accent", accent.color);
    root.style.setProperty("--accent-rgb", accent.rgb);
    root.style.setProperty("--cyan", accent.color);
    root.style.setProperty("--line-bright", `rgba(${accent.rgb}, 0.42)`);
    root.style.setProperty("--line", `rgba(${accent.rgb}, 0.19)`);
    root.style.setProperty("--font-scale", String(settings.appearance.fontScale));
    const textSize = settings.appearance.textSize || "medium";
    root.style.setProperty("--text-scale", String(TEXT_SIZE_PRESETS[textSize]?.scale || 1));
    root.dataset.textSize = textSize;
    root.dataset.viewMode = settings.appearance.viewMode === "3d" ? "3d" : "2d";
  }, [settings?.appearance?.accent, settings?.appearance?.fontScale, settings?.appearance?.textSize, settings?.appearance?.viewMode]);

  // Telemetry polling.
  const refreshInterval = settings?.telemetry?.refreshInterval || 2000;
  const historyLength = settings?.telemetry?.historyLength || 42;
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const result = await getStats();
      if (!alive) return;
      if (result?.ok && result.data) {
        setStats(result.data);
        setHistory((prev) => appendHistory(prev, result.data, historyLength));

        const alertConfig = normalizeTempAlerts(settingsRef.current?.telemetry?.tempAlerts);
        const unit = settingsRef.current?.telemetry?.temperatureUnit || "C";
        const now = Date.now();
        const nextAlertState = {};
        for (const kind of ["cpu", "gpu"]) {
          const celsius = result.data[kind]?.temp;
          const level = tempAlertLevel(celsius, alertConfig[kind], alertConfig.enabled);
          const previous = tempAlertStateRef.current[kind] || { level: null, lastAt: 0 };
          const changed = level !== previous.level;
          let lastAt = previous.lastAt || 0;
          if (!level) {
            lastAt = 0;
          } else if (changed || now - lastAt >= alertConfig.cooldownMs) {
            showToast(
              describeThermalAlert(kind, level, celsius, alertConfig[kind], unit),
              level === "critical" ? "critical" : "warning",
              "thermalAlerts"
            );
            lastAt = now;
          } else if (!lastAt) {
            lastAt = now;
          }
          nextAlertState[kind] = { level, lastAt };
        }
        tempAlertStateRef.current = nextAlertState;
      }
    };
    poll();
    const timer = setInterval(poll, refreshInterval);
    getInfo().then((value) => alive && setInfo(value));
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [refreshInterval, historyLength, showToast]);

  // Boot animation.
  useEffect(() => {
    if (!settings) return;
    if (!settings.general.bootAnimation) {
      setBooting(false);
      return;
    }
    const timer = setTimeout(() => setBooting(false), 1100);
    return () => clearTimeout(timer);
  }, [settings?.general?.bootAnimation]);

  useEffect(() => {
    const unsubscribe = subscribe("opencode:status", (payload) =>
      setOpencode((prev) => ({
        ...prev,
        ...payload,
        providerId: payload.providerId || prev.providerId || "opencode",
        providerName: payload.providerName || prev.providerName || "OpenCode",
      }))
    );
    initOpenCode().then((result) => {
      if (!result?.ok) {
        setOpencode({ status: "error", detail: result?.error || "Unable to start OpenCode" });
      } else {
        setOpencode((prev) => ({
          ...prev,
          status: "online",
          detail: result.model ? `model: ${result.model}` : "linked",
          model: result.model || prev?.model || null,
          sessionID: result.sessionID || null,
          providerId: result.providerId || prev?.providerId || "opencode",
          providerName: result.providerName || prev?.providerName || "OpenCode",
        }));
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const focusDashboardPanel = useCallback(
    (panel, message) => {
      setFocusPanel(panel);
      if (["chat", "terminal", "workflow", "cron", "queue", "hermes", "telegram", "neural"].includes(panel)) setRightTab(panel);
      showToast(message || `FOCUS: ${panel.toUpperCase()}`);
    },
    [showToast]
  );

  const sendCommand = useCallback((type, payload = {}) => {
    setCommand({ type, ...payload, id: Date.now() + Math.random() });
  }, []);

  const openNeuralMemorySession = useCallback(
    (sessionID) => {
      if (!sessionID) return;
      setRightTab("chat");
      setFocusPanel("chat");
      sendCommand("open-session", { sessionID });
      showToast("MEMORY NODE LINKED TO CONSOLE");
    },
    [sendCommand, showToast]
  );

  const focusNeuralNode = useCallback(
    (node) => {
      if (node?.id === "settings") {
        setSettingsSection("appearance");
        setSettingsOpen(true);
        return;
      }
      const tabByNode = {
        opencode: "chat",
        hermes: "hermes",
        telegram: "telegram",
        terminal: "terminal",
        workflow: "workflow",
        cron: "cron",
        queue: "queue",
        neural: "neural",
      };
      const tab = tabByNode[node?.id];
      if (tab) {
        if (tab === "terminal" && !terminalEnabled) {
          showToast("TERMINAL IS DISABLED IN SETTINGS");
          return;
        }
        setRightTab(tab);
        focusDashboardPanel(tab, `${node.label || tab.toUpperCase()} · SUBSYSTEM FOCUSED`);
        if (tab === "terminal") sendCommand("terminal-focus");
        return;
      }
      if (node?.id === "gestures" || node?.id === "face") {
        focusDashboardPanel("gesture", `${node.label} · SENSOR FOCUSED`);
        return;
      }
      if (node?.id === "gmail" || node?.id === "remote") {
        setSettingsSection(node.id);
        setSettingsOpen(true);
        return;
      }
      showToast(`${node?.label || "NODE"} · LINK ACTIVE`);
    },
    [focusDashboardPanel, sendCommand, showToast, terminalEnabled]
  );

  const runDashboardAction = useCallback(
    (request, source = "gesture") => {
      const payload = typeof request === "string" ? { action: request } : request || {};
      const action = payload.action;
      if (!action) return;
      const testing = payload.test === true;
      if (source === "gesture" && !testing) {
        if (settingsRef.current && !settingsRef.current.gestures.enabled) return;
        if (settingsRef.current?.faceId?.requireFaceForGestures && !faceRef.current?.state?.identity) {
          showToast("FACE ID REQUIRED · GESTURE BLOCKED");
          return;
        }
      }

      const value = String(payload.value || "").trim();
      const label = payload.label || (source === "voice" ? "VOICE" : "GESTURE");

      switch (action) {
        case "overview":
          showToast(value || "SYSTEM SWEEP COMPLETE · ALL SUBSYSTEMS NOMINAL");
          sendCommand("scroll-up");
          break;
        case "toggle-air":
          setAirControl((current) => {
            showToast(current ? "AIR CONTROL DISENGAGED" : "AIR CONTROL ENGAGED · PINCH TO SELECT");
            return !current;
          });
          break;
        case "focus-chat":
        case "focus":
          setRightTab("chat");
          sendCommand("focus");
          focusDashboardPanel("chat", `${label} · CONSOLE FOCUSED`);
          break;
        case "focus-vitals":
          focusDashboardPanel("vitals", `${label} · VITALS FOCUSED`);
          break;
        case "focus-terminal":
          if (!terminalEnabled) {
            showToast("TERMINAL IS DISABLED IN SETTINGS");
            break;
          }
          sendCommand("terminal-focus");
          focusDashboardPanel("terminal", `${label} · TERMINAL FOCUSED`);
          break;
        case "focus-gesture":
          focusDashboardPanel("gesture", `${label} · GESTURE DECK FOCUSED`);
          break;
        case "focus-neural":
          focusDashboardPanel("neural", `${label} · NEURAL CORE FOCUSED`);
          break;
        case "focus-telegram":
          focusDashboardPanel("telegram", `${label} · TELEGRAM FOCUSED`);
          break;
        case "next-panel": {
          const panels = terminalEnabled
            ? ["vitals", "chat", "neural", "telegram", "terminal", "gesture"]
            : ["vitals", "chat", "neural", "telegram", "gesture"];
          panelIndex.current = (panelIndex.current + 1) % panels.length;
          const next = panels[panelIndex.current];
          focusDashboardPanel(next);
          if (next === "terminal") sendCommand("terminal-focus");
          break;
        }
        case "send-draft":
        case "send":
          setRightTab("chat");
          sendCommand("send");
          focusDashboardPanel("chat", `${label} · COMMAND TRANSMITTED`);
          break;
        case "send-text":
          if (!value) {
            showToast("NO PRESET PROMPT CONFIGURED");
            break;
          }
          setRightTab("chat");
          sendCommand("send-text", { text: value });
          focusDashboardPanel("chat", `${label} · PRESET PROMPT SENT`);
          break;
        case "clear-draft":
          setRightTab("chat");
          sendCommand("clear");
          focusDashboardPanel("chat", `${label} · DRAFT CLEARED`);
          break;
        case "set-draft":
          setRightTab("chat");
          sendCommand("set-draft", { text: value });
          focusDashboardPanel("chat", `${label} · DRAFT LOADED`);
          break;
        case "chat-prompt":
          if (!value) {
            showToast("NO PRESET PROMPT CONFIGURED");
            break;
          }
          setRightTab("chat");
          sendCommand("send-text", { text: value });
          focusDashboardPanel("chat", `${label} · PRESET PROMPT SENT`);
          break;
        case "terminal-command":
          if (!terminalEnabled) {
            showToast("TERMINAL IS DISABLED IN SETTINGS");
            break;
          }
          if (!value) {
            showToast("NO TERMINAL COMMAND CONFIGURED");
            break;
          }
          setRightTab("terminal");
          sendCommand("terminal-input", { data: `${value}\r` });
          focusDashboardPanel("terminal", `${label} · COMMAND SENT TO SHELL`);
          break;
        case "custom-toast":
          showToast(value || label);
          break;
        case "toggle-settings":
          setSettingsOpen((open) => {
            showToast(open ? "SETTINGS CLOSED" : "SETTINGS OPENED");
            return !open;
          });
          break;
        case "theme-cycle": {
          const keys = Object.keys(ACCENTS);
          const current = settingsRef.current?.appearance?.accent || "cyan";
          const next = keys[(keys.indexOf(current) + 1) % keys.length];
          updateSettings({ appearance: { accent: next } });
          showToast(`ACCENT · ${ACCENTS[next]?.name?.toUpperCase() || next}`);
          break;
        }
        case "pinch":
          showToast(value || "SELECTION REGISTERED");
          break;
        default:
          showToast(`UNKNOWN ${source === "voice" ? "VOICE" : "GESTURE"} ACTION · ${action}`);
          break;
      }
    },
    [focusDashboardPanel, sendCommand, showToast, terminalEnabled, updateSettings]
  );

  const handleGestureAction = useCallback(
    (request) => runDashboardAction(request, "gesture"),
    [runDashboardAction]
  );

  const handleVoiceCommand = useCallback(
    (text) => {
      const parsed = parseVoiceCommand(text, {
        autoSend: normalizeVoiceSettings(settingsRef.current?.voice).autoSend,
      });
      if (!parsed) return;
      runDashboardAction(parsed, "voice");
      speak(`Command acknowledged: ${String(text).slice(0, 80)}`, settingsRef.current, {
        event: "voiceAcknowledgements",
      });
      showToast(`VOICE HEARD · ${String(text).slice(0, 72)}`);
    },
    [runDashboardAction, showToast]
  );

  const voice = useVoiceAssistant({ settings, isRemote, onCommand: handleVoiceCommand });

  useEffect(() => () => cancelSpeech(), []);

  // Initialize air control from settings once the camera becomes active.
  useEffect(() => {
    if (cameraStatus === "active" && settings?.gestures?.airControlByDefault) setAirControl(true);
  }, [cameraStatus, settings?.gestures?.airControlByDefault]);

  const unit = settings?.telemetry?.temperatureUnit || "C";
  const cpuTemp = displayTemp(stats?.cpu?.temp, unit);
  const gpuTemp = displayTemp(stats?.gpu?.temp, unit);
  const ramUsed = stats?.ram?.used ? (stats.ram.used / 1024 ** 3).toFixed(0) : "--";
  const ramTotal = stats?.ram?.total ? (stats.ram.total / 1024 ** 3).toFixed(0) : "--";
  const general = settings?.general || {};
  const voiceConfig = normalizeVoiceSettings(settings?.voice);
  const alertConfig = normalizeTempAlerts(settings?.telemetry?.tempAlerts);
  const alertLevels = {
    cpu: tempAlertLevel(stats?.cpu?.temp, alertConfig.cpu, alertConfig.enabled),
    gpu: tempAlertLevel(stats?.gpu?.temp, alertConfig.gpu, alertConfig.enabled),
  };
  const thermalLevel = alertLevels.cpu === "critical" || alertLevels.gpu === "critical"
    ? "critical"
    : alertLevels.cpu === "warning" || alertLevels.gpu === "warning"
      ? "warning"
      : null;
  const StatusIcon = thermalLevel ? AlertTriangle : ShieldCheck;
  const statusLabel = thermalLevel === "critical"
    ? "THERMAL CRITICAL"
    : thermalLevel === "warning"
      ? "THERMAL WARNING"
      : "SYSTEM NOMINAL";

  return (
    <div
      className={`app-shell ${settings?.appearance?.compactMode ? "compact" : ""} ${settings?.appearance?.viewMode === "3d" ? "view-3d" : "view-2d"}`}
      style={{
        zoom: settings?.appearance?.fontScale || 1,
        "--vitals-width": `${layout.vitalsWidth}px`,
        "--gesture-height": `${layout.gestureHeight}px`,
      }}
    >
      {general.ambientGlow !== false && (
        <>
          <div className="ambient ambient-one" />
          <div className="ambient ambient-two" />
        </>
      )}
      <div className="grid-overlay" />
      {general.scanlines !== false && <div className="scanlines" />}

      <Header
        opencode={opencode}
        camera={cameraStatus === "active"}
        airControl={airControl}
        voice={{
          ...voice,
          visible: !isRemote && voiceConfig.enabled && (
            voiceConfig.showHeaderStatus !== false
            || ["listening", "requesting", "reconnecting", "error"].includes(voice.status)
          ),
        }}
        info={info}
        gmail={gmail}
        showGmail={settings?.gmail?.showHeaderStatus !== false}
        onOpenSettings={() => {
          setSettingsSection("general");
          setSettingsOpen(true);
        }}
        onOpenGmail={() => {
          setSettingsSection("gmail");
          setSettingsOpen(true);
        }}
        onOpenTerminal={() => setRightTab("terminal")}
        terminalEnabled={terminalEnabled}
        terminalActive={rightTab === "terminal"}
      />

      <main className="dashboard-grid" ref={gridRef}>
        <div className={`dashboard-column ${focusPanel === "vitals" ? "panel-focused" : ""}`}>
          <VitalsPanel stats={stats} history={history} settings={settings} alertLevels={alertLevels} domainStatus={domainStatus} />
        </div>
        <div
          className="panel-resizer panel-resizer-x"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize telemetry panel"
          aria-valuemin={LAYOUT_LIMITS.vitalsWidth.min}
          aria-valuemax={LAYOUT_LIMITS.vitalsWidth.max}
          aria-valuenow={layout.vitalsWidth}
          tabIndex={0}
          title="Drag to resize · double-click to reset"
          onPointerDown={(event) => beginLayoutResize("x", event)}
          onPointerMove={moveLayoutResize}
          onPointerUp={finishLayoutResize}
          onPointerCancel={finishLayoutResize}
          onKeyDown={(event) => handleLayoutKeyDown("x", event)}
          onDoubleClick={() => saveLayout({ ...savedLayout, vitalsWidth: LAYOUT_LIMITS.vitalsWidth.default })}
        >
          <span className="panel-resizer-grip" />
        </div>
        <div className={`dashboard-column chat-column ${focusPanel === "chat" || focusPanel === "terminal" || focusPanel === "workflow" || focusPanel === "cron" || focusPanel === "queue" || focusPanel === "hermes" || focusPanel === "telegram" || focusPanel === "projects" || focusPanel === "neural" ? "panel-focused" : ""}`}>
          <div className="console-stack">
            <div className="console-tabs" role="tablist" aria-label="Console mode">
              <button
                data-air-target
                role="tab"
                aria-selected={rightTab === "chat"}
                className={rightTab === "chat" ? "active" : ""}
                onClick={() => setRightTab("chat")}
              >
                <Bot size={13} /> AI CONSOLE
              </button>
              <button
                data-air-target
                role="tab"
                aria-selected={rightTab === "hermes"}
                className={rightTab === "hermes" ? "active" : ""}
                onClick={() => setRightTab("hermes")}
              >
                <Radio size={13} /> HERMES
              </button>
              <button
                data-air-target
                role="tab"
                aria-selected={rightTab === "telegram"}
                className={rightTab === "telegram" ? "active" : ""}
                onClick={() => setRightTab("telegram")}
              >
                <MessageCircle size={13} /> TELEGRAM
              </button>
              {terminalEnabled && (
                <button
                  data-air-target
                  role="tab"
                  aria-selected={rightTab === "terminal"}
                  className={rightTab === "terminal" ? "active" : ""}
                  onClick={() => setRightTab("terminal")}
                >
                  <TerminalSquare size={13} /> TERMINAL
                </button>
              )}
              <button
                data-air-target
                role="tab"
                aria-selected={rightTab === "projects"}
                className={rightTab === "projects" ? "active" : ""}
                onClick={() => setRightTab("projects")}
              >
                <FolderOpen size={13} /> PROJECTS
              </button>
              <button
                data-air-target
                role="tab"
                aria-selected={rightTab === "workflow"}
                className={rightTab === "workflow" ? "active" : ""}
                onClick={() => setRightTab("workflow")}
              >
                <Workflow size={13} /> WORKFLOWS
              </button>
              <button
                data-air-target
                role="tab"
                aria-selected={rightTab === "cron"}
                className={rightTab === "cron" ? "active" : ""}
                onClick={() => setRightTab("cron")}
              >
                <Clock size={13} /> CRON
              </button>
              <button
                data-air-target
                role="tab"
                aria-selected={rightTab === "queue"}
                className={rightTab === "queue" ? "active" : ""}
                onClick={() => setRightTab("queue")}
              >
                <List size={13} /> QUEUE
              </button>
              <button
                data-air-target
                role="tab"
                aria-selected={rightTab === "neural"}
                className={rightTab === "neural" ? "active" : ""}
                onClick={() => setRightTab("neural")}
              >
                {settings?.appearance?.viewMode === "3d" ? <Box size={13} /> : <Network size={13} />} NEURAL
              </button>
              <span className="console-tabs-spacer" />
              <span className="console-shortcut">CTRL + `</span>
            </div>
            <div className={`console-view ${rightTab === "chat" ? "" : "hidden"}`}>
              <ChatPanel
                command={command}
                opencode={opencode}
                settings={settings}
                voice={voice}
                onToggleVoice={voice.toggle}
              />
            </div>
            <div className={`console-view ${rightTab === "hermes" ? "" : "hidden"}`}>
              <HermesPanel
                active={rightTab === "hermes"}
                settings={settings}
                onOpenSettings={() => {
                  setSettingsSection("hermes");
                  setSettingsOpen(true);
                }}
              />
            </div>
            <div className={`console-view ${rightTab === "telegram" ? "" : "hidden"}`}>
              <TelegramPanel
                active={rightTab === "telegram"}
                onOpenSettings={() => {
                  setSettingsSection("telegram");
                  setSettingsOpen(true);
                }}
              />
            </div>
            <div className={`console-view ${rightTab === "terminal" ? "" : "hidden"}`}>
              <TerminalPanel
                settings={settings}
                command={command}
                active={rightTab === "terminal"}
                onAction={handleTerminalAction}
                onFocus={() => setFocusPanel("terminal")}
              />
            </div>
            <div className={`console-view ${rightTab === "projects" ? "" : "hidden"}`}>
              <ProjectsPanel
                active={rightTab === "projects"}
                settings={settings}
                onOpenTerminal={openProjectTerminal}
                onPatchSettings={updateSettings}
                onToast={showToast}
              />
            </div>
            <div className={`console-view ${rightTab === "neural" ? "" : "hidden"}`}>
              <NeuralPanel
                active={rightTab === "neural"}
                settings={settings}
                opencode={opencode}
                gmail={gmail}
                onOpenMemorySession={openNeuralMemorySession}
                onFocusNode={focusNeuralNode}
              />
            </div>
            <div className={`console-view ${rightTab === "workflow" ? "" : "hidden"}`}>
              <WorkflowPanel active={rightTab === "workflow"} />
            </div>
            <div className={`console-view ${rightTab === "cron" ? "" : "hidden"}`}>
              <CronPanel active={rightTab === "cron"} />
            </div>
            <div className={`console-view ${rightTab === "queue" ? "" : "hidden"}`}>
              <QueuePanel active={rightTab === "queue"} />
            </div>
          </div>
        </div>
      </main>

      <div
        className="panel-resizer panel-resizer-y"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize gesture panel"
        aria-valuemin={LAYOUT_LIMITS.gestureHeight.min}
        aria-valuemax={LAYOUT_LIMITS.gestureHeight.max}
        aria-valuenow={layout.gestureHeight}
        tabIndex={0}
        title="Drag to resize · double-click to reset"
        onPointerDown={(event) => beginLayoutResize("y", event)}
        onPointerMove={moveLayoutResize}
        onPointerUp={finishLayoutResize}
        onPointerCancel={finishLayoutResize}
        onKeyDown={(event) => handleLayoutKeyDown("y", event)}
        onDoubleClick={() => saveLayout({ ...savedLayout, gestureHeight: LAYOUT_LIMITS.gestureHeight.default })}
      >
        <span className="panel-resizer-grip" />
      </div>

      <div className={`gesture-dock ${focusPanel === "gesture" ? "panel-focused" : ""}`}>
        <GesturePanel
          videoRef={cameraVideoRef}
          onAction={handleGestureAction}
          airControl={airControl}
          setAirControl={setAirControl}
          onCameraStatus={setCameraStatus}
          settings={settings}
          face={face}
          showToast={showToast}
          onPatch={updateSettings}
        />
      </div>

      {general.showStatusBar !== false && (
        <footer className="status-bar">
          <span className={`status-left ${thermalLevel || ""}`}>
            <StatusIcon size={12} /> {statusLabel}
          </span>
          <span className="status-metrics">
            <span><Cpu size={11} /> CPU {cpuTemp != null ? `${cpuTemp}${tempSymbol(unit)}` : "--"}</span>
            <span><Gauge size={11} /> GPU {gpuTemp != null ? `${gpuTemp}${tempSymbol(unit)}` : "--"}</span>
            <span><HardDrive size={11} /> RAM {ramUsed}/{ramTotal} GB</span>
          </span>
          {!isRemote && displays.length > 0 && (
            <span className="status-display" title="Move GOLIATH to another connected display">
              <Monitor size={11} />
              <select
                aria-label="Display target"
                className="footer-display-select"
                value={selectedDisplayId}
                onChange={(event) => handleDisplayChange(event.target.value)}
              >
                <option value="primary">Primary display</option>
                {displays.map((display) => (
                  <option key={display.id} value={display.id}>
                    {display.label} · {display.detail}
                  </option>
                ))}
              </select>
            </span>
          )}
          <span className="status-right">
            <Radio size={11} /> {isRemote ? "REMOTE LINK" : "LOCAL LINK"} · <Activity size={11} /> {opencode?.status || "offline"}
          </span>
        </footer>
      )}

      {toast && <div className={`toast ${toast.severity || "info"}`}>{toast.message}</div>}

      {settingsOpen && settings && (
        <SettingsModal
          settings={settings}
          onPatch={updateSettings}
          onReset={resetAllSettings}
          onClose={() => setSettingsOpen(false)}
          face={face}
          faces={faces}
          cameraActive={cameraStatus === "active"}
          onCapture={onFaceCaptured}
          onRemoveFace={removeFaceProfile}
          onRenameFace={renameFaceProfile}
          onTestGesture={handleGestureAction}
          voice={voice}
          authUser={authUser}
          displays={displays}
          onChangeDisplay={handleDisplayChange}
          initialSection={settingsSection}
        />
      )}

      {booting && (
        <div className="boot-overlay">
          <div className="boot-mark">
            <div className="boot-ring" />
            <span>GOLIATH</span>
          </div>
          <div className="boot-line" />
          <div className="boot-text">INITIALIZING COMMAND DECK</div>
        </div>
      )}
    </div>
  );
}
