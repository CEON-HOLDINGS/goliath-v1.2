import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Check,
  History,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Settings2,
  Square,
  Trash2,
  User,
  X,
} from "lucide-react";
import {
  hermesAbort,
  hermesConfigure,
  hermesList,
  hermesModels,
  hermesSessionClear,
  hermesSessionGet,
  hermesSessionNew,
  hermesSessionRemove,
  hermesSessionSelect,
  hermesSend,
  hermesTest,
  isRemote,
  subscribe,
} from "../api.js";
import { MessageText } from "./ChatPanel.jsx";

function formatDate(value) {
  if (!value) return "--";
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function StatusChip({ snapshot }) {
  const disabled = snapshot?.enabled === false;
  const configured = Boolean(snapshot?.configured);
  const online = Boolean(snapshot?.connected);
  const label = disabled ? "DISABLED" : online ? "LINKED" : configured ? "READY" : "NOT CONFIGURED";
  const tone = disabled || !configured ? "off" : online ? "good" : "warn";
  return (
    <span className={`hermes-status ${tone}`} title={snapshot?.baseUrl || "No gateway URL configured"}>
      <span className="pulse-dot" /> {label}
    </span>
  );
}

export function HermesPanel({ active = false, settings, onOpenSettings }) {
  const [snapshot, setSnapshot] = useState({ sessions: [], enabled: true, configured: false });
  const [models, setModels] = useState([]);
  const [sessionID, setSessionID] = useState(null);
  const [messages, setMessages] = useState([]);
  const [stream, setStream] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [activity, setActivity] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyDetail, setBusyDetail] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState(null);
  const [testing, setTesting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(null);

  const sessionRef = useRef(null);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  sessionRef.current = sessionID;

  const refresh = useCallback(async () => {
    try {
      const [result, modelResult] = await Promise.all([hermesList(), hermesModels()]);
      if (result?.sessions) setSnapshot(result);
      if (result?.error) setError(result.error);
      if (modelResult?.ok && Array.isArray(modelResult.models)) setModels(modelResult.models);
    } catch (requestError) {
      setError(requestError.message || "Could not load Hermes connector");
    }
  }, []);

  const loadSession = useCallback(async (id) => {
    if (!id) {
      setMessages([]);
      return;
    }
    try {
      const result = await hermesSessionGet(id);
      if (result?.ok) setMessages(result.session?.messages || []);
    } catch {
      setMessages([]);
    }
  }, []);

  useEffect(() => {
    refresh();
    const unsubscribers = [
      subscribe("hermes:update", (value) => {
        if (value?.sessions) setSnapshot(value);
      }),
      subscribe("hermes:busy", (value) => {
        setBusy(Boolean(value?.busy));
        setBusyDetail(value?.detail || "");
      }),
      subscribe("hermes:delta", (value) => {
        if (!value || (value.sessionID && value.sessionID !== sessionRef.current)) return;
        if (value.kind === "reasoning" && value.text) setReasoning((current) => `${current}${value.text}`);
        else if (value.kind === "progress" && value.text) setActivity(value.text);
        else if (value.text) setStream((current) => `${current}${value.text}`);
      }),
      subscribe("hermes:done", async (value) => {
        setBusy(false);
        setBusyDetail("");
        setActivity("");
        setStream("");
        setReasoning("");
        if (value?.status === "failed") setError("Hermes gateway returned an error");
        await loadSession(value?.sessionID || sessionRef.current);
      }),
      subscribe("hermes:reset", (value) => {
        setSessionID(value?.sessionID || null);
        setMessages([]);
        setStream("");
        setReasoning("");
        setActivity("");
        setError(null);
      }),
      subscribe("hermes:session", (value) => {
        if (value?.sessionID) {
          setSessionID(value.sessionID);
          loadSession(value.sessionID);
        }
      }),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  }, [loadSession, refresh]);

  useEffect(() => {
    if (!active) return;
    refresh();
    if (snapshot.activeSessionID) loadSession(snapshot.activeSessionID);
  }, [active, refresh, loadSession, snapshot.activeSessionID]);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, stream, reasoning, activity]);

  const selectLocal = async (id) => {
    const result = await hermesSessionSelect(id);
    if (result && result.ok === false) setError(result.error || "Could not select session");
    else {
      setSessionID(id);
      loadSession(id);
      setError(null);
    }
  };

  const createSession = async () => {
    const result = await hermesSessionNew();
    if (result && result.ok === false) setError(result.error || "Could not create session");
    else {
      setSessionID(result?.sessionID || null);
      setMessages([]);
      setError(null);
      refresh();
    }
  };

  const removeSession = async (id) => {
    if (confirmRemove !== id) {
      setConfirmRemove(id);
      return;
    }
    setConfirmRemove(null);
    const result = await hermesSessionRemove(id);
    if (result && result.ok === false) setError(result.error || "Could not remove session");
    if (sessionID === id || !snapshot.sessions.some((item) => item.id !== id)) {
      setSessionID(null);
      setMessages([]);
    }
    refresh();
  };

  const clearSessions = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    await hermesSessionClear();
    setSessionID(null);
    setMessages([]);
    refresh();
  };

  const testConnection = async () => {
    if (isRemote) return;
    setTesting(true);
    setError(null);
    try {
      const result = await hermesTest({ model: settings?.hermes?.model || snapshot.model });
      if (result && result.ok === false) setError(result.error || "Hermes gateway unreachable");
      else if (result?.models) setModels(result.models);
    } catch (requestError) {
      setError(requestError.message || "Hermes gateway unreachable");
    } finally {
      setTesting(false);
    }
  };

  const changeModel = async (model) => {
    if (isRemote) return;
    const result = await hermesConfigure({ model });
    if (result && result.ok === false) setError(result.error || "Could not change model");
    else setSnapshot((current) => ({ ...current, model }));
  };

  const send = async () => {
    const value = draft.trim();
    if (!value || busy) return;
    if (!snapshot.enabled || !snapshot.configured) {
      setError("Enable and configure the Hermes gateway in Settings → Hermes Agent first");
      return;
    }
    setDraft("");
    setError(null);
    setStream("");
    setReasoning("");
    setActivity("");
    const id = sessionID || snapshot.activeSessionID;
    setMessages((current) => [
      ...current,
      { id: `local-${Date.now()}`, role: "user", text: value, timestamp: Date.now() },
    ]);
    const result = await hermesSend({ text: value, sessionID: id || undefined });
    if (result && result.ok === false) {
      setError(result.error || "Could not send message");
      return;
    }
    if (result?.sessionID && result.sessionID !== sessionRef.current) {
      setSessionID(result.sessionID);
      loadSession(result.sessionID);
    }
  };

  const currentModel = settings?.hermes?.model || snapshot.model || "hermes-agent";
  const modelOptions = models.includes(currentModel) ? models : [currentModel, ...models];
  const showReasoning = settings?.hermes?.showReasoning !== false;

  return (
    <section className="hermes-panel panel" data-air-target>
      <div className="panel-header hermes-header">
        <div>
          <div className="eyebrow">HERMES AGENT / GATEWAY</div>
          <h2><Radio size={17} /> Agent Connector</h2>
        </div>
        <div className="hermes-header-actions">
          <StatusChip snapshot={snapshot} />
          <button
            data-air-target
            className="icon-button"
            title="Test gateway"
            aria-label="Test Hermes gateway"
            disabled={testing || isRemote}
            onClick={testConnection}
          >
            {testing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
          </button>
          <button
            data-air-target
            className="icon-button"
            title="Hermes settings"
            aria-label="Open Hermes settings"
            onClick={() => onOpenSettings?.()}
          >
            <Settings2 size={15} />
          </button>
          <button
            data-air-target
            className="icon-button"
            title="New Hermes session"
            aria-label="New Hermes session"
            disabled={isRemote}
            onClick={createSession}
          >
            <Plus size={15} />
          </button>
          <button
            data-air-target
            className="icon-button"
            title="Stop response"
            aria-label="Stop Hermes response"
            disabled={!busy || isRemote}
            onClick={() => hermesAbort(sessionID)}
          >
            <Square size={13} />
          </button>
        </div>
      </div>

      {error && (
        <div className="hermes-error">
          <AlertTriangle size={12} /> <span>{error}</span>
          <button data-air-target onClick={() => setError(null)} aria-label="Dismiss error"><X size={11} /></button>
        </div>
      )}

      {(!snapshot.enabled || !snapshot.configured) && (
        <div className="hermes-setup">
          <div>
            <strong>{snapshot.enabled === false ? "HERMES CONNECTOR DISABLED" : "GATEWAY NOT CONFIGURED"}</strong>
            <span>
              Enable the connector and set the Hermes gateway URL/API key to stream agent responses into the dashboard.
            </span>
          </div>
          <button data-air-target disabled={isRemote} onClick={() => onOpenSettings?.()}>
            {isRemote ? "DESKTOP ONLY" : "OPEN SETTINGS"}
          </button>
        </div>
      )}

      <div className="hermes-bar">
        <label>
          <span>MODEL</span>
          <select
            data-air-target
            aria-label="Hermes model"
            value={currentModel}
            disabled={isRemote}
            onChange={(event) => changeModel(event.target.value)}
          >
            {modelOptions.map((model) => <option key={model} value={model}>{model}</option>)}
          </select>
        </label>
        <div className="hermes-endpoint" title={snapshot.baseUrl || ""}>
          <span className={`pulse-dot ${snapshot.connected ? "good" : "warn"}`} />
          {snapshot.baseUrl || "no gateway URL"}
        </div>
        <div className="hermes-sessions-count"><History size={11} /> {snapshot.sessions.length} SESSIONS</div>
      </div>

      <div className="hermes-workspace">
        <aside className="hermes-sessions">
          <div className="hermes-sessions-head">
            <span>SESSIONS</span>
            <div>
              <button data-air-target title="New session" disabled={isRemote} onClick={createSession}><Plus size={11} /></button>
              <button
                data-air-target
                title={confirmClear ? "Confirm clear all" : "Clear all sessions"}
                className={confirmClear ? "confirm" : ""}
                disabled={isRemote}
                onClick={clearSessions}
              >
                {confirmClear ? <Check size={11} /> : <Trash2 size={11} />}
              </button>
            </div>
          </div>
          <div className="hermes-session-list">
            {snapshot.sessions.map((session) => (
              <div
                key={session.id}
                className={`hermes-session-item ${session.id === sessionID ? "selected" : ""}`}
              >
                <button data-air-target onClick={() => selectLocal(session.id)}>
                  <strong>{session.title}</strong>
                  <span>{session.preview}</span>
                  <small>{formatDate(session.updatedAt)} · {session.messageCount} MSG</small>
                </button>
                <button
                  data-air-target
                  className={`hermes-session-remove ${confirmRemove === session.id ? "confirm" : ""}`}
                  title={confirmRemove === session.id ? "Confirm remove" : "Remove session"}
                  disabled={isRemote}
                  onClick={() => removeSession(session.id)}
                >
                  {confirmRemove === session.id ? <Check size={10} /> : <X size={10} />}
                </button>
              </div>
            ))}
            {!snapshot.sessions.length && (
              <div className="hermes-no-sessions">
                <Bot size={18} />
                <span>No sessions yet</span>
                <small>Send a directive to start one automatically.</small>
              </div>
            )}
          </div>
        </aside>

        <div className="hermes-chat">
          <div className="messages" ref={scrollRef} data-air-target>
            {!messages.length && !stream && !busy && (
              <div className="empty-chat">
                <div className="empty-orbit"><Radio size={26} /></div>
                <div className="empty-title">Hermes standing by</div>
                <div className="empty-sub">
                  Send a directive to the Hermes gateway. Tool activity and streamed reasoning appear here live.
                </div>
                <div className="empty-hints">
                  <span><ArrowUp size={11} /> Enter to send</span>
                  <span>Shift + Enter for newline</span>
                </div>
              </div>
            )}

            {messages.map((message, index) => (
              <div key={message.id || index} className={`message ${message.role}`}>
                <div className="message-avatar">
                  {message.role === "user" ? <User size={14} /> : <Bot size={14} />}
                </div>
                <div className="message-body">
                  <div className="message-meta">
                    {message.role === "user" ? "YOU" : "HERMES AGENT"}
                  </div>
                  {showReasoning && message.reasoning && (
                    <div className="reasoning-block"><span>REASONING</span>{message.reasoning}</div>
                  )}
                  <MessageText text={message.text} />
                  {message.stopped && <div className="hermes-stopped">STOPPED BY OPERATOR</div>}
                </div>
              </div>
            ))}

            {(stream || reasoning || activity || busy) && (
              <div className="message assistant streaming">
                <div className="message-avatar">
                  {busy ? <Loader2 size={14} className="spin" /> : <Bot size={14} />}
                </div>
                <div className="message-body">
                  <div className="message-meta">
                    HERMES AGENT {busyDetail ? <span className="busy-detail">/ {busyDetail}</span> : null}
                  </div>
                  {activity && <div className="hermes-activity"><Loader2 size={11} className="spin" /> {activity}</div>}
                  {showReasoning && reasoning && (
                    <div className="reasoning-block"><span>REASONING</span>{reasoning}</div>
                  )}
                  {stream ? <MessageText text={stream} /> : busy ? <div className="typing-dots"><i /><i /><i /></div> : null}
                  {stream && busy && <span className="stream-cursor" />}
                </div>
              </div>
            )}
          </div>

          <div className="composer">
            <div className="composer-box">
              <textarea
                ref={inputRef}
                data-air-target
                rows={1}
                value={draft}
                placeholder={isRemote ? "Remote view only" : snapshot.enabled && snapshot.configured ? "Issue a directive to Hermes Agent..." : "Configure the Hermes gateway first"}
                aria-label="Hermes directive"
                disabled={isRemote || !snapshot.enabled || !snapshot.configured}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    send();
                  }
                }}
              />
              <button
                data-air-target
                className="send-button"
                disabled={!draft.trim() || busy || isRemote || !snapshot.enabled || !snapshot.configured}
                onClick={send}
                title="Send to Hermes"
              >
                {busy ? <Loader2 size={17} className="spin" /> : <ArrowUp size={18} />}
              </button>
            </div>
            <div className="composer-foot">
              <span><Radio size={11} /> {currentModel}</span>
              <span><History size={11} /> {sessionID ? sessionID.slice(0, 12) : "new session"}</span>
              <span>{messages.length} messages</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
