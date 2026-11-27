import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Copy,
  Download,
  Globe2,
  KeyRound,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import {
  isRemote,
  openExternal,
  remoteAddUser,
  remoteCertUrl,
  remoteInfo,
  remoteLogout,
  remoteRegenerateCert,
  remoteRemoveUser,
  remoteUserPassword,
  remoteUserRole,
  remoteUsers,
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

function Range({ value, min, max, step, onChange, format, label, disabled }) {
  const percent = ((value - min) / (max - min)) * 100;
  return (
    <div className="settings-range">
      <input
        data-air-target
        type="range"
        aria-label={label}
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--range-fill": `${percent}%` }}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="range-value">{format ? format(value) : value}</span>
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

const ROLE_LABELS = {
  user: "user",
  full: "full access",
  admin: "admin",
};

function roleLabel(role) {
  return ROLE_LABELS[role] || role || "user";
}

export function RemoteSettings({ settings, onPatch, authUser }) {
  const [info, setInfo] = useState(null);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [newUser, setNewUser] = useState({ username: "", password: "", role: "user" });
  const [resetFor, setResetFor] = useState(null);
  const [resetPassword, setResetPassword] = useState("");

  const canManageUsers = !isRemote || ["admin", "full"].includes(authUser?.role);

  const refresh = useCallback(async () => {
    try {
      const [infoResult, usersResult] = await Promise.all([
        remoteInfo().catch(() => null),
        canManageUsers ? remoteUsers().catch(() => null) : Promise.resolve(null),
      ]);
      if (infoResult) setInfo(infoResult.info || infoResult);
      if (usersResult?.users) setUsers(usersResult.users);
    } catch (failure) {
      setError(failure.message || "Could not load remote status");
    }
  }, [canManageUsers]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const update = (key, value) => onPatch({ remote: { [key]: value } });

  const run = async (action, message) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (message) setNotice(message);
      await refresh();
    } catch (failure) {
      setError(failure.message || "Operation failed");
    } finally {
      setBusy(false);
    }
  };

  const handleAddUser = (event) => {
    event.preventDefault();
    run(async () => {
      const result = await remoteAddUser(newUser);
      if (!result?.ok) throw new Error(result?.error || "Could not add user");
      setNewUser({ username: "", password: "", role: "user" });
    }, "User added — they must change their password on first login");
  };

  const handleResetPassword = (event) => {
    event.preventDefault();
    run(async () => {
      const result = await remoteUserPassword({ id: resetFor.id, password: resetPassword });
      if (!result?.ok) throw new Error(result?.error || "Could not update password");
      setResetFor(null);
      setResetPassword("");
    }, "Password reset — the user must change it at next login");
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Copied to clipboard");
    } catch {
      setError("Clipboard unavailable — select the address manually");
    }
  };

  return (
    <div className="settings-group">
      <GroupTitle icon={Globe2} hint="HTTPS · HTTP · token sessions">Remote console</GroupTitle>

      <div className="remote-status-card">
        <div className="remote-status-row">
          <span className={`pulse-dot ${info?.running ? "good" : "bad"}`} />
          <strong>{info?.running ? "SERVER ONLINE" : "SERVER OFFLINE"}</strong>
          <button type="button" data-air-target title="Refresh status" onClick={refresh} disabled={busy}>
            <RefreshCw size={13} className={busy ? "spin" : ""} />
          </button>
        </div>
        <div className="remote-status-detail">
          <div><span>HTTPS</span> {info?.https?.running ? info.https.url : "OFFLINE"}</div>
          {(info?.https?.lanUrls || []).length > 0 && (
            <div className="remote-lan-list">
              {info.https.lanUrls.map((url) => (
                <div key={url}>
                  <span>LAN</span>
                  <button type="button" onClick={() => openExternal(url)}>{url}</button>
                  <button type="button" title="Copy address" onClick={() => copy(url)}><Copy size={12} /></button>
                </div>
              ))}
            </div>
          )}
          <div><span>HTTP</span> {info?.http?.running ? info.http.url : "OFFLINE"}</div>
          {(info?.http?.lanUrls || []).length > 0 && (
            <div className="remote-lan-list">
              {info.http.lanUrls.map((url) => (
                <div key={url}>
                  <span>LAN</span>
                  <button type="button" onClick={() => openExternal(url)}>{url}</button>
                  <button type="button" title="Copy address" onClick={() => copy(url)}><Copy size={12} /></button>
                </div>
              ))}
            </div>
          )}
          <div><span>CLIENTS</span> {info?.clients ?? "--"} connected · {info?.sessions ?? "--"} sessions</div>
          <div className="remote-fingerprint"><span>TLS FP</span> {info?.fingerprint || "--"}</div>
        </div>
        <div className="remote-status-actions">
          {isRemote ? (
            <a className="remote-action" href={remoteCertUrl()} download="goliath-remote.crt">
              <Download size={13} /> INSTALL CERTIFICATE
            </a>
          ) : (
            <span className="remote-cert-path" title={info?.certPath}>{info?.certPath || "certificate in user data"}</span>
          )}
          {canManageUsers && (
            <button
              type="button"
              className="remote-action"
              disabled={busy}
              onClick={() => run(() => remoteRegenerateCert(), "TLS certificate regenerated")}
            >
              <RefreshCw size={13} /> NEW CERTIFICATE
            </button>
          )}
        </div>
        <div className="remote-tls-note">
          <AlertTriangle size={13} /> Self-signed certificate: install it on each remote device or accept the browser
          warning once. Sign in with <strong>admin / password</strong> on first access. HTTP mode needs no certificate
          but sends traffic unencrypted.
        </div>
      </div>

      <Row label="Remote access" hint="Serve the HTTPS console on the local network">
        <Toggle
          label="Remote access"
          disabled={isRemote}
          checked={settings.remote.enabled}
          onChange={(v) => update("enabled", v)}
        />
      </Row>
      <Row label="HTTP access" hint="Serve a plain HTTP listener alongside HTTPS">
        <Toggle
          label="HTTP access"
          disabled={isRemote}
          checked={settings.remote.httpEnabled}
          onChange={(v) => update("httpEnabled", v)}
        />
      </Row>
      <Row label="Listen address" hint="All interfaces allows LAN access; loopback only allows this machine">
        <div className="settings-segmented" role="group" aria-label="Listen address">
          {[
            { value: "0.0.0.0", label: "LAN" },
            { value: "127.0.0.1", label: "LOCAL" },
          ].map((option) => (
            <button
              key={option.value}
              type="button"
              data-air-target
              disabled={isRemote}
              className={settings.remote.host === option.value ? "selected" : ""}
              onClick={() => update("host", option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </Row>
      <Row label="HTTPS port" hint="Requires a restart of the listener; 1 – 65535">
        <input
          className="settings-text settings-port"
          type="number"
          min="1"
          max="65535"
          aria-label="HTTPS port"
          disabled={isRemote}
          value={settings.remote.port}
          onChange={(event) => update("port", Number(event.target.value) || 8443)}
        />
      </Row>
      <Row label="HTTP port" hint="Separate port for the unencrypted listener; 1 – 65535">
        <input
          className="settings-text settings-port"
          type="number"
          min="1"
          max="65535"
          aria-label="HTTP port"
          disabled={isRemote}
          value={settings.remote.httpPort}
          onChange={(event) => update("httpPort", Number(event.target.value) || 8080)}
        />
      </Row>
      <div className="settings-note">
        <AlertTriangle size={14} />
        <span>
          HTTP sends logins, chat, and terminal traffic without encryption. Use it only on a trusted network; the
          HTTPS listener is recommended. The HTTP and HTTPS ports must be different.
        </span>
      </div>
      <Row label="Session lifetime" hint="Inactive sign-ins expire after this duration">
        <Range
          label="Session lifetime"
          min={1}
          max={72}
          step={1}
          value={settings.remote.sessionHours}
          disabled={isRemote}
          format={(v) => `${v} h`}
          onChange={(v) => update("sessionHours", v)}
        />
      </Row>
      <Row label="First-login password reset" hint="New accounts and password resets must be changed by the user">
        <Toggle
          label="First-login password reset"
          disabled={isRemote}
          checked={settings.remote.enforcePasswordChange}
          onChange={(v) => update("enforcePasswordChange", v)}
        />
      </Row>

      {canManageUsers && (
        <>
          <GroupTitle icon={Users} hint="Accounts with dashboard access">User management</GroupTitle>
          {users.length === 0 && <div className="remote-empty">No accounts loaded</div>}
          <div className="remote-user-list">
            {users.map((account) => (
              <div className="remote-user" key={account.id}>
                <span className="remote-user-icon"><ShieldCheck size={14} /></span>
                <div className="remote-user-copy">
                  <strong>{account.username}</strong>
                  <small>
                    {roleLabel(account.role)} {account.mustChangePassword ? "· password change pending" : ""}
                    {account.lastLogin ? ` · last login ${new Date(account.lastLogin).toLocaleString()}` : ""}
                  </small>
                </div>
                <select
                  data-air-target
                  aria-label={`Role for ${account.username}`}
                  title="Access level"
                  value={account.role}
                  disabled={busy}
                  onChange={(event) => run(
                    () => remoteUserRole({ id: account.id, role: event.target.value }),
                    "Role updated"
                  )}
                >
                  <option value="user">user</option>
                  <option value="full">full access</option>
                  <option value="admin">admin</option>
                </select>
                <button
                  type="button"
                  data-air-target
                  title="Reset password"
                  disabled={busy}
                  onClick={() => { setResetFor(account); setResetPassword(""); }}
                >
                  <RefreshCw size={13} />
                </button>
                <button
                  type="button"
                  data-air-target
                  title="Delete user"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Delete user "${account.username}"?`)) {
                      run(() => remoteRemoveUser(account.id), "User deleted");
                    }
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>

          <form className="remote-add-user" onSubmit={handleAddUser}>
            <input
              aria-label="New username"
              placeholder="new username"
              value={newUser.username}
              onChange={(event) => setNewUser((prev) => ({ ...prev, username: event.target.value }))}
            />
            <input
              aria-label="New password"
              type="password"
              placeholder="temporary password"
              value={newUser.password}
              onChange={(event) => setNewUser((prev) => ({ ...prev, password: event.target.value }))}
            />
            <select
              aria-label="New user role"
              value={newUser.role}
              onChange={(event) => setNewUser((prev) => ({ ...prev, role: event.target.value }))}
            >
              <option value="user">user</option>
              <option value="full">full access</option>
              <option value="admin">admin</option>
            </select>
            <button type="submit" data-air-target disabled={busy}><UserPlus size={14} /> ADD</button>
          </form>
          <div className="settings-note">
            <Plus size={14} />
            <span>Temporary passwords must be at least 8 characters. New users are forced to choose their own password at first login.</span>
          </div>

          {resetFor && (
            <form className="remote-reset-form" onSubmit={handleResetPassword}>
              <div className="eyebrow">RESET PASSWORD · {resetFor.username}</div>
              <input
                autoFocus
                aria-label="New temporary password"
                type="password"
                placeholder="new temporary password"
                value={resetPassword}
                onChange={(event) => setResetPassword(event.target.value)}
              />
              <button type="submit" disabled={busy}><KeyRound size={13} /> SET</button>
              <button type="button" onClick={() => setResetFor(null)}>CANCEL</button>
            </form>
          )}
        </>
      )}

      {error && <div className="auth-error"><AlertTriangle size={13} /> {error}</div>}
      {notice && <div className="remote-notice"><ShieldCheck size={13} /> {notice}</div>}

      {isRemote && (
        <button type="button" className="remote-logout" onClick={() => remoteLogout().then(() => window.location.reload())}>
          <LogOut size={14} /> SIGN OUT
        </button>
      )}
      {busy && <div className="remote-busy"><Loader2 size={13} className="spin" /> WORKING…</div>}
    </div>
  );
}
