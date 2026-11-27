import React, { useEffect, useState } from "react";
import { Mail, Maximize2, Mic, MicOff, Minus, ScanEye, Settings2, TerminalSquare, X } from "lucide-react";
import { windowAction } from "../api.js";

function statusTone(status) {
  if (status === "online" || status === "ready" || status === "active") return "good";
  if (status === "error" || status === "offline") return "bad";
  if (status === "starting" || status === "reconnecting" || status === "loading") return "warn";
  return "idle";
}

export function Header({
  opencode,
  camera,
  airControl,
  voice,
  info,
  gmail,
  showGmail = true,
  onOpenSettings,
  onOpenGmail,
  onOpenTerminal,
  terminalEnabled,
  terminalActive,
}) {
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const time = clock.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const date = clock.toLocaleDateString([], { weekday: "short", month: "short", day: "2-digit" });
  const gmailConnected = Boolean(gmail?.connected);
  const gmailUnread = gmail?.stats?.unread;
  const gmailValue = gmailConnected
    ? gmailUnread != null
      ? `${gmailUnread} NEW`
      : "LINKED"
    : "CONNECT";
  const voiceActive = Boolean(voice?.visible && ["listening", "requesting", "reconnecting"].includes(voice?.status));
  const voiceLabel = voice?.status === "error"
    ? "ERROR"
    : voice?.status === "reconnecting"
      ? `RETRY ${voice?.attempt || ""}`.trim()
      : voice?.status === "requesting"
        ? "STARTING"
        : voice?.phase === "wake"
          ? "WAKE"
          : voice?.phase === "capturing"
            ? "COMMAND"
            : voice?.status === "listening"
              ? "LISTENING"
              : "OFF";
  const voiceTitle = voice?.error
    || (voice?.status === "listening"
      ? `Listening for “${voice?.wakeWord || "goliath"}”`
      : "Voice control is off");

  return (
    <header className="app-header" data-air-target>
      <div className="brand">
        <div className="brand-core" aria-hidden="true">
          <svg viewBox="0 0 48 48">
            <polygon points="24,3 42,13 42,35 24,45 6,35 6,13" className="brand-hex" />
            <circle cx="24" cy="24" r="10" className="brand-ring" />
            <circle cx="24" cy="24" r="4" className="brand-dot" />
          </svg>
        </div>
        <div className="brand-text">
          <div className="brand-name">GOLIATH</div>
          <div className="brand-sub">COMMAND DECK <span>//</span> v{info?.displayVersion || "1.2"}</div>
        </div>
      </div>

      <div className="header-status">
        <div className="status-chip">
          <span className="pulse-dot good" />
          <span className="status-label">CORE</span>
          <span className="status-value">ONLINE</span>
        </div>
        <div className="status-chip" title={opencode?.detail || "AI provider link"}>
          <span className={`pulse-dot ${statusTone(opencode?.status)}`} />
          <span className="status-label">{(opencode?.providerName || "OpenCode").toUpperCase().slice(0, 14)}</span>
          <span className="status-value">{(opencode?.status || "offline").toUpperCase()}</span>
        </div>
        {voice?.visible && (
          <div
            className={`status-chip voice-chip ${voiceActive ? "active" : ""} ${voice?.status === "error" ? "error" : ""}`}
            title={voiceTitle}
          >
            {voiceActive
              ? <Mic size={12} className="chip-icon active" />
              : <MicOff size={12} className="chip-icon" />}
            <span className="status-label">VOICE</span>
            <span className="status-value">{voiceLabel}</span>
          </div>
        )}
        <div className="status-chip" title="Webcam gesture subsystem">
          <ScanEye size={12} className={camera ? "chip-icon active" : "chip-icon"} />
          <span className="status-label">GESTURE</span>
          <span className="status-value">{camera ? (airControl ? "AIR CONTROL" : "TRACKING") : "STANDBY"}</span>
        </div>
        {showGmail && (
          <button
            data-air-target
            type="button"
            className={`status-chip status-chip-button ${gmailConnected ? "connected" : ""}`}
            title={gmailConnected ? `Gmail · ${gmail.email || "connected"}` : "Connect Gmail"}
            onClick={onOpenGmail}
          >
            <Mail size={12} className={gmailConnected ? "chip-icon active" : "chip-icon"} />
            <span className="status-label">GMAIL</span>
            <span className="status-value">{gmailValue}</span>
          </button>
        )}
      </div>

      <div className="header-right">
        <div className="clock">
          <div className="clock-time">{time}</div>
          <div className="clock-date">{date}</div>
        </div>
        {terminalEnabled && (
          <button
            data-air-target
            title="Terminal (Ctrl + `)"
            aria-label="Open terminal"
            className={`header-tool-button ${terminalActive ? "active" : ""}`}
            onClick={onOpenTerminal}
          >
            <TerminalSquare size={15} />
          </button>
        )}
        <button
          data-air-target
          title="Settings"
          aria-label="Settings"
          className="header-tool-button"
          onClick={onOpenSettings}
        >
          <Settings2 size={15} />
        </button>
        <div className="window-controls">
          <button data-air-target title="Minimize" onClick={() => windowAction("minimize")}>
            <Minus size={14} />
          </button>
          <button data-air-target title="Maximize" onClick={() => windowAction("maximize")}>
            <Maximize2 size={13} />
          </button>
          <button data-air-target title="Close" className="close" onClick={() => windowAction("close")}>
            <X size={15} />
          </button>
        </div>
      </div>
    </header>
  );
}
