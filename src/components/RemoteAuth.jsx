import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import { remoteChangePassword, remoteLogin, remoteSession } from "../api.js";

export function RemoteAuth({ onAuthenticated }) {
  const [stage, setStage] = useState("checking");
  const [user, setUser] = useState(null);
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    remoteSession()
      .then((result) => {
        if (!alive) return;
        if (result?.authenticated && result.user) {
          if (result.user.mustChangePassword) {
            setUser(result.user);
            setStage("change");
          } else {
            onAuthenticated(result.user);
          }
        } else {
          setStage("login");
        }
      })
      .catch((failure) => {
        if (!alive) return;
        setError(failure.message || "Unable to contact the GOLIATH host");
        setStage("login");
      });
    return () => {
      alive = false;
    };
  }, [onAuthenticated]);

  const handleLogin = async (event) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await remoteLogin(username.trim(), password);
      if (result?.mustChangePassword || result?.user?.mustChangePassword) {
        setUser(result.user);
        setCurrentPassword(password);
        setPassword("");
        setStage("change");
      } else {
        onAuthenticated(result.user);
      }
    } catch (failure) {
      setError(failure.message || "Login failed");
    } finally {
      setBusy(false);
    }
  };

  const handleChange = async (event) => {
    event.preventDefault();
    setError("");
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match");
      return;
    }
    setBusy(true);
    try {
      const result = await remoteChangePassword(currentPassword, newPassword);
      onAuthenticated(result.user || user);
    } catch (failure) {
      setError(failure.message || "Could not change the password");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <div className="grid-overlay" />
      <div className="scanlines" />

      <div className="auth-card">
        <div className="auth-mark">
          <div className="auth-mark-ring" />
          <ShieldCheck size={30} />
        </div>
        <div className="eyebrow">SECURE REMOTE LINK</div>
        <h1>GOLIATH</h1>
        <p className="auth-subtitle">
          {stage === "change" ? "PASSWORD UPDATE REQUIRED" : "IDENTIFICATION REQUIRED"}
        </p>

        {stage === "checking" && (
          <div className="auth-checking">
            <Loader2 size={18} className="spin" /> VERIFYING SESSION…
          </div>
        )}

        {stage === "login" && (
          <form className="auth-form" onSubmit={handleLogin}>
            <label className="auth-field">
              <span>USERNAME</span>
              <div className="auth-input-wrap">
                <input
                  autoFocus
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="admin"
                  spellCheck="false"
                />
              </div>
            </label>
            <label className="auth-field">
              <span>PASSWORD</span>
              <div className="auth-input-wrap">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  className="auth-reveal"
                  title={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((value) => !value)}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>

            {error && <div className="auth-error"><AlertTriangle size={13} /> {error}</div>}

            <button className="auth-submit" type="submit" disabled={busy}>
              {busy ? <Loader2 size={15} className="spin" /> : <LockKeyhole size={15} />}
              AUTHENTICATE <ArrowRight size={14} />
            </button>

            <div className="auth-note">
              Initial access: <strong>admin</strong> / <strong>password</strong>. You will be asked to set a new
              password on first login.
            </div>
          </form>
        )}

        {stage === "change" && (
          <form className="auth-form" onSubmit={handleChange}>
            <div className="auth-warning">
              <KeyRound size={15} />
              <span>
                {user?.mustChangePassword
                  ? "For security, you must create a new password before entering the command deck."
                  : "Update your account password."}
              </span>
            </div>
            <label className="auth-field">
              <span>CURRENT PASSWORD</span>
              <div className="auth-input-wrap">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  placeholder="current password"
                />
              </div>
            </label>
            <label className="auth-field">
              <span>NEW PASSWORD</span>
              <div className="auth-input-wrap">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder="at least 8 characters"
                />
                <button
                  type="button"
                  className="auth-reveal"
                  title={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((value) => !value)}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>
            <label className="auth-field">
              <span>CONFIRM NEW PASSWORD</span>
              <div className="auth-input-wrap">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="repeat new password"
                />
              </div>
            </label>

            {error && <div className="auth-error"><AlertTriangle size={13} /> {error}</div>}

            <button className="auth-submit" type="submit" disabled={busy}>
              {busy ? <Loader2 size={15} className="spin" /> : <KeyRound size={15} />}
              SET PASSWORD <ArrowRight size={14} />
            </button>
            {!user?.mustChangePassword && (
              <button type="button" className="auth-secondary" onClick={() => onAuthenticated(user)}>
                Cancel
              </button>
            )}
          </form>
        )}

        <div className="auth-footer">
          <span className={`pulse-dot ${window.location.protocol === "http:" ? "warn" : "good"}`} />
          {window.location.protocol === "http:" ? "HTTP · UNENCRYPTED" : "TLS ENCRYPTED"} · {window.location.host}
        </div>
      </div>
    </div>
  );
}
