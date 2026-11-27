import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Cloud,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Square,
} from "lucide-react";
import {
  cloudflareConfig,
  cloudflareConfigure,
  cloudflareRestart,
  cloudflareSetSecret,
  cloudflareStart,
  cloudflareStatus,
  cloudflareStop,
  isRemote,
  openExternal,
  subscribe,
} from "../api.js";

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

function GroupTitle({ icon: Icon, children, hint }) {
  return (
    <div className="settings-group-title">
      {Icon && <Icon size={14} />}
      <span>{children}</span>
      {hint && <small>{hint}</small>}
    </div>
  );
}

const MODES = [
  { value: "quick", label: "QUICK" },
  { value: "token", label: "TOKEN" },
  { value: "credentials", label: "FILE" },
];

export function CloudflareSettings() {
  const [status, setStatus] = useState(null);
  const [config, setConfig] = useState({
    mode: "quick",
    hostname: "",
    targetHost: "127.0.0.1",
    targetPort: 8080,
    autoStart: false,
    hasToken: false,
    hasCredentials: false,
  });
  const [binary, setBinary] = useState(null);
  const [token, setToken] = useState("");
  const [credentials, setCredentials] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [statusResult, configResult] = await Promise.all([
        cloudflareStatus().catch(() => null),
        isRemote ? Promise.resolve(null) : cloudflareConfig().catch(() => null),
      ]);
      if (statusResult) setStatus(statusResult);
      if (configResult?.ok) {
        setConfig(configResult.config || config);
        setBinary(configResult.binary || null);
      } else if (statusResult?.binary) {
        setBinary(statusResult.binary);
      }
    } catch (failure) {
      setError(failure.message || "Could not load tunnel status");
    }
  }, []);

  useEffect(() => {
    refresh();
    return subscribe("cloudflare:status", (next) => {
      if (next) setStatus(next);
    });
  }, [refresh]);

  const run = async (action, message) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      if (result && result.ok === false) throw new Error(result.error || "Operation failed");
      if (message) setNotice(message);
      await refresh();
      return true;
    } catch (failure) {
      setError(failure.message || "Operation failed");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const update = (patch, message) => run(() => cloudflareConfigure(patch), message);

  const saveToken = async () => {
    if (await run(() => cloudflareSetSecret({ kind: "token", value: token }), "Tunnel token saved")) {
      setToken("");
    }
  };

  const saveCredentials = async () => {
    if (await run(() => cloudflareSetSecret({ kind: "credentials", value: credentials }), "Credentials saved")) {
      setCredentials("");
    }
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Copied to clipboard");
    } catch {
      setError("Clipboard unavailable — select the address manually");
    }
  };

  const publicUrl = status?.publicUrl || (status?.hostname ? `https://${status.hostname}` : null);
  const mode = config.mode || "quick";

  return (
    <div className="settings-group">
      <GroupTitle icon={Cloud} hint="cloudflared · outbound access">Cloudflare Tunnel</GroupTitle>

      <div className="remote-status-card">
        <div className="remote-status-row">
          <span className={`pulse-dot ${status?.running ? "good" : "bad"}`} />
          <strong>{status?.running ? "TUNNEL ONLINE" : "TUNNEL OFFLINE"}</strong>
          <button
            type="button"
            data-air-target
            title="Refresh status"
            onClick={refresh}
            disabled={busy}
          >
            <RefreshCw size={13} className={busy ? "spin" : ""} />
          </button>
        </div>
        <div className="remote-status-detail">
          <div>
            <span>PUBLIC</span>
            {publicUrl ? (
              <>
                <button type="button" onClick={() => copy(publicUrl)}>{publicUrl}</button>
                <button type="button" title="Open public URL" onClick={() => openExternal(publicUrl)}>
                  <ExternalLink size={12} />
                </button>
              </>
            ) : (
              "not connected"
            )}
          </div>
          <div><span>MODE</span> {status?.mode || mode}</div>
          <div><span>TARGET</span> {status?.target || `http://${config.targetHost}:${config.targetPort}`}</div>
          <div><span>BINARY</span> {binary?.version || (binary?.available ? "available" : "not found")}</div>
          {status?.startedAt && <div><span>SINCE</span> {new Date(status.startedAt).toLocaleString()}</div>}
          {status?.lastError && <div className="cf-error"><span>ERROR</span> {status.lastError}</div>}
        </div>
        <div className="remote-status-actions">
          {status?.running ? (
            <button
              type="button"
              data-air-target
              className="remote-action"
              disabled={busy || isRemote}
              onClick={() => run(() => cloudflareStop(), "Tunnel stopped")}
            >
              <Square size={13} /> STOP
            </button>
          ) : (
            <button
              type="button"
              data-air-target
              className="remote-action"
              disabled={busy || isRemote}
              onClick={() => run(() => cloudflareStart(), "Tunnel started")}
            >
              <Cloud size={13} /> START
            </button>
          )}
          <button
            type="button"
            data-air-target
            className="remote-action"
            disabled={busy || isRemote || !status?.running}
            onClick={() => run(() => cloudflareRestart(), "Tunnel restarted")}
          >
            <RefreshCw size={13} /> RESTART
          </button>
          {publicUrl && (
            <button
              type="button"
              data-air-target
              className="remote-action"
              onClick={() => openExternal(publicUrl)}
            >
              <ExternalLink size={13} /> OPEN
            </button>
          )}
        </div>
        {busy && <div className="cf-busy"><Loader2 size={13} className="spin" /> Working…</div>}
        {error && <div className="cf-error">{error}</div>}
        {notice && <div className="cf-notice">{notice}</div>}
      </div>

      <div className="settings-note">
        <AlertTriangle size={14} />
        <span>
          A tunnel makes this dashboard reachable from the public internet. Protect it with Cloudflare Access
          (email OTP or another identity rule) and a strong remote password. Shell access is exposed through the
          terminal. Quick tunnels use a temporary <code>trycloudflare.com</code> address that changes on every start.
        </span>
      </div>

      {isRemote && (
        <div className="settings-note">
          <KeyRound size={14} />
          <span>Tunnel controls and secrets are desktop-only. Remote clients see status only.</span>
        </div>
      )}

      <Row label="Tunnel mode" hint="Quick needs no account; token and file use a named tunnel">
        <div className="settings-segmented" role="group" aria-label="Tunnel mode">
          {MODES.map((option) => (
            <button
              key={option.value}
              type="button"
              data-air-target
              disabled={isRemote}
              className={mode === option.value ? "selected" : ""}
              onClick={() => update({ mode: option.value }, `${option.label} mode selected`)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </Row>

      {mode !== "quick" && (
        <Row label="Public hostname" hint="The DNS name routed to this tunnel, for example goliath.example.com">
          <input
            className="settings-text"
            type="text"
            aria-label="Public hostname"
            placeholder="goliath.example.com"
            disabled={isRemote}
            defaultValue={config.hostname || ""}
            onBlur={(event) =>
              update({ hostname: event.target.value.trim() }, "Hostname saved")
            }
          />
        </Row>
      )}

      <Row
        label="Target port"
        hint="Local GOLIATH HTTP listener port (quick mode); default 8080"
      >
        <input
          className="settings-text settings-port"
          type="number"
          min="1"
          max="65535"
          aria-label="Target port"
          disabled={isRemote}
          value={config.targetPort}
          onChange={(event) =>
            setConfig((current) => ({ ...current, targetPort: Number(event.target.value) || 8080 }))
          }
          onBlur={(event) =>
            update({ targetPort: Number(event.target.value) || 8080 }, "Target port saved")
          }
        />
      </Row>

      <Row label="Auto-start" hint="Start the tunnel automatically when GOLIATH launches">
        <Toggle
          label="Auto-start tunnel"
          disabled={isRemote}
          checked={Boolean(config.autoStart)}
          onChange={(value) => update({ autoStart: value }, "Auto-start updated")}
        />
      </Row>

      {mode === "token" && (
        <>
          <GroupTitle icon={KeyRound} hint="Paste the tunnel token from Cloudflare">Tunnel token</GroupTitle>
          <div className="cf-secret-note">
            {config.hasToken ? "A token is stored on this device. Leaving the field blank keeps it." : "No token stored yet."}
          </div>
          <textarea
            className="cf-textarea"
            aria-label="Tunnel token"
            placeholder="Paste tunnel token"
            disabled={isRemote}
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <div className="remote-status-actions">
            <button
              type="button"
              data-air-target
              className="remote-action"
              disabled={isRemote || busy || !token.trim()}
              onClick={saveToken}
            >
              <KeyRound size={13} /> SAVE TOKEN
            </button>
            <button
              type="button"
              data-air-target
              className="remote-action"
              disabled={isRemote || busy || !config.hasToken}
              onClick={() => run(() => cloudflareSetSecret({ kind: "token", value: "" }), "Token removed")}
            >
              CLEAR
            </button>
          </div>
        </>
      )}

      {mode === "credentials" && (
        <>
          <GroupTitle icon={KeyRound} hint="Tunnel credentials JSON from cloudflared">Credentials file</GroupTitle>
          <div className="cf-secret-note">
            {config.hasCredentials
              ? "Credentials are stored on this device. Leaving the field blank keeps them."
              : "No credentials stored yet."}
          </div>
          <textarea
            className="cf-textarea"
            aria-label="Tunnel credentials JSON"
            placeholder='{"AccountTag":"...","TunnelSecret":"...","TunnelID":"..."}'
            disabled={isRemote}
            value={credentials}
            onChange={(event) => setCredentials(event.target.value)}
          />
          <div className="remote-status-actions">
            <button
              type="button"
              data-air-target
              className="remote-action"
              disabled={isRemote || busy || !credentials.trim()}
              onClick={saveCredentials}
            >
              <KeyRound size={13} /> SAVE CREDENTIALS
            </button>
            <button
              type="button"
              data-air-target
              className="remote-action"
              disabled={isRemote || busy || !config.hasCredentials}
              onClick={() =>
                run(() => cloudflareSetSecret({ kind: "credentials", value: "" }), "Credentials removed")
              }
            >
              CLEAR
            </button>
          </div>
        </>
      )}

      <div className="settings-note">
        <ExternalLink size={14} />
        <span>
          Enable <strong>Settings → Remote → HTTP access</strong> before starting a quick tunnel. Cloudflare connects
          to <code>127.0.0.1:8080</code> by default; point <strong>Target port</strong> at a different HTTP listener if you
          changed it. Named tunnels use the ingress configuration from your Cloudflare dashboard or credentials file.
        </span>
      </div>
    </div>
  );
}
