import React from "react";
import {
  Camera,
  Check,
  FolderOpen,
  Globe2,
  Mic,
  PlugZap,
  ShieldCheck,
  TerminalSquare,
  Zap,
} from "lucide-react";
import {
  isFullAccess,
  normalizePermissionSettings,
  normalizeToolPermissionMode,
  PERMISSION_KEYS,
} from "../settings.js";

function Row({ label, hint, icon: Icon, children }) {
  return (
    <div className="settings-row">
      <div className="settings-row-copy">
        <div className="settings-row-label">
          {Icon && <Icon size={13} />} {label}
        </div>
        {hint && <div className="settings-row-hint">{hint}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      data-air-target
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={disabled}
      className={`settings-toggle ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-track"><span className="toggle-thumb" /></span>
      <span className="toggle-text">{checked ? "ON" : "OFF"}</span>
    </button>
  );
}

export function PermissionsSettings({ settings, onPatch, isRemote = false }) {
  const permissions = normalizePermissionSettings(settings?.permissions);
  const full = isFullAccess(settings);
  const toolMode = normalizeToolPermissionMode(settings?.opencode?.toolPermissionMode);
  const granted = PERMISSION_KEYS.filter((key) => permissions[key]).length;

  const patchPermission = (key, value) => {
    const next = { ...permissions, [key]: value };
    const patch = { permissions: next };
    if (key === "camera") {
      patch.gestures = { enabled: value };
      patch.faceId = { enabled: value };
    }
    if (key === "microphone") patch.voice = { enabled: value };
    if (key === "terminal") patch.terminal = { enabled: value };
    if (key === "agentTools") {
      patch.agentTools = { goliathMcp: { enabled: value, autoRegister: value } };
    }
    if (key === "remoteControl") patch.remote = { enabled: value };
    onPatch(patch);
  };

  const applyFullAccess = () => {
    const next = PERMISSION_KEYS.reduce((result, key) => {
      result[key] = true;
      return result;
    }, {});
    onPatch({
      permissions: next,
      gestures: { enabled: true },
      faceId: { enabled: true },
      voice: { enabled: true },
      terminal: { enabled: true },
      agentTools: { goliathMcp: { enabled: true, autoRegister: true } },
      remote: { enabled: true },
      opencode: { toolPermissionMode: "full" },
    });
  };

  return (
    <div className="settings-group permissions-settings">
      <div className="settings-group-title">
        <ShieldCheck size={14} />
        <span>Permissions</span>
        <small>Desktop only</small>
      </div>

      <div className={`permissions-mode ${full ? "full" : "custom"}`}>
        <span className="pulse-dot good" />
        <div>
          <strong>{full ? "FULL ACCESS" : "CUSTOM ACCESS"}</strong>
          <small>
            {granted} of {PERMISSION_KEYS.length} capabilities granted · tool approvals {toolMode === "full" ? "automatic" : "prompted"}
          </small>
        </div>
        <button type="button" data-air-target disabled={isRemote || full} onClick={applyFullAccess}>
          {full ? <Check size={13} /> : <Zap size={13} />}
          {full ? "ACTIVE" : "ENABLE FULL ACCESS"}
        </button>
      </div>

      <Row label="Camera" hint="Allow gesture control and Face ID enrollment" icon={Camera}>
        <Toggle
          label="Camera access"
          disabled={isRemote}
          checked={permissions.camera}
          onChange={(value) => patchPermission("camera", value)}
        />
      </Row>
      <Row label="Microphone" hint="Allow always-listening voice commands" icon={Mic}>
        <Toggle
          label="Microphone access"
          disabled={isRemote}
          checked={permissions.microphone}
          onChange={(value) => patchPermission("microphone", value)}
        />
      </Row>
      <Row label="Terminal" hint="Allow shell commands from the dashboard" icon={TerminalSquare}>
        <Toggle
          label="Terminal access"
          disabled={isRemote}
          checked={permissions.terminal}
          onChange={(value) => patchPermission("terminal", value)}
        />
      </Row>
      <Row label="Local folders" hint="Allow PROJECTS shortcuts to open and select folders" icon={FolderOpen}>
        <Toggle
          label="Local folder access"
          disabled={isRemote}
          checked={permissions.localFiles}
          onChange={(value) => patchPermission("localFiles", value)}
        />
      </Row>
      <Row label="Agent tools" hint="Allow OpenCode skills and the GOLIATH MCP tool server" icon={PlugZap}>
        <Toggle
          label="Agent tool access"
          disabled={isRemote}
          checked={permissions.agentTools}
          onChange={(value) => patchPermission("agentTools", value)}
        />
      </Row>
      <Row label="Remote console" hint="Serve the HTTPS dashboard on the local network" icon={Globe2}>
        <Toggle
          label="Remote console access"
          disabled={isRemote}
          checked={permissions.remoteControl}
          onChange={(value) => patchPermission("remoteControl", value)}
        />
      </Row>

      <div className="settings-group-title">
        <Zap size={14} />
        <span>OpenCode tool approvals</span>
      </div>
      <Row
        label="Permission mode"
        hint="Full access auto-approves every OpenCode tool request for the desktop session"
      >
        <div className="settings-segmented" role="group" aria-label="Tool approval mode">
          {[
            { value: "prompt", label: "PROMPT" },
            { value: "full", label: "FULL ACCESS" },
          ].map((option) => (
            <button
              key={option.value}
              type="button"
              data-air-target
              disabled={isRemote}
              className={toolMode === option.value ? "selected" : ""}
              onClick={() => onPatch({ opencode: { toolPermissionMode: option.value } })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </Row>

      <div className="settings-note">
        <ShieldCheck size={14} />
        <span>
          Full access enables every local capability and automatically approves OpenCode tool requests. Remote
          sessions still cannot change these permissions, expose credentials, or start voice recognition. Remote
          account levels are managed under Settings → Remote.
        </span>
      </div>
    </div>
  );
}
