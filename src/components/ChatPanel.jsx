import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Bot,
  Check,
  Command,
  History,
  Loader2,
  Mic,
  Plus,
  Search,
  ShieldAlert,
  Square,
  Zap,
  Terminal,
  Trash2,
  User,
  X,
} from "lucide-react";
import {
  importChatHistory,
  interrupt,
  isRemote,
  memoryClear,
  memoryGet,
  memoryList,
  memoryRemove,
  memorySearch,
  newSession,
  providersList,
  providersSelect,
  replyPermission,
  selectChatSession,
  sendMessage,
  setSettings,
  subscribe,
} from "../api.js";
import { speak } from "../voice/speak.js";

function inlineFormat(text) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={index} className="inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={index}>{part}</React.Fragment>;
  });
}

export function MessageText({ text }) {
  const blocks = String(text).split("```");
  return (
    <div className="message-text">
      {blocks.map((block, index) => {
        if (index % 2 === 1) {
          const [lang, ...code] = block.split("\n");
          return (
            <pre key={index} className="code-block">
              <div className="code-lang">{lang.trim() || "code"}</div>
              <code>{code.join("\n").trim()}</code>
            </pre>
          );
        }
        return (
          <div key={index} className="text-block">
            {block.split("\n").map((line, lineIndex) => (
              <div key={lineIndex} className={line.trim() ? "text-line" : "text-gap"}>
                {inlineFormat(line)}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function formatMemoryDate(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function MemoryBrowser({ open, onClose, sessions, activeSessionID, enabled, onOpen, onRemove, onClear }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setConfirmClear(false);
    }
  }, [open]);

  useEffect(() => {
    let alive = true;
    const needle = query.trim();
    if (!open || !needle) {
      setResults([]);
      return () => {
        alive = false;
      };
    }
    memorySearch(needle, 50)
      .then((response) => alive && setResults(response?.results || []))
      .catch(() => alive && setResults([]));
    return () => {
      alive = false;
    };
  }, [query, open]);

  if (!open) return null;

  return (
    <div className="memory-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="memory-panel panel" role="dialog" aria-modal="true" aria-label="Chat memory" data-air-target>
        <div className="memory-panel-head">
          <div>
            <div className="eyebrow">PERSISTENT CONTEXT</div>
            <h3><History size={16} /> Chat memory</h3>
          </div>
          <button data-air-target className="icon-button" onClick={onClose} aria-label="Close chat memory">
            <X size={15} />
          </button>
        </div>

        <div className="memory-search">
          <Search size={14} />
          <input
            data-air-target
            value={query}
            placeholder="Search remembered conversations..."
            aria-label="Search chat memory"
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button data-air-target onClick={() => setQuery("")} aria-label="Clear search">
              <X size={13} />
            </button>
          )}
        </div>

        {!enabled && (
          <div className="memory-note">Chat memory is disabled in Settings → Chat Memory. Nothing new will be saved.</div>
        )}

        <div className="memory-list">
          {query.trim() ? (
            results.length ? (
              results.map((result, index) => (
                <button
                  key={`${result.sessionID}-${result.message?.id || index}`}
                  data-air-target
                  className="memory-result"
                  onClick={() => onOpen(result.sessionID)}
                >
                  <div className="memory-result-head">
                    <strong>{result.sessionTitle}</strong>
                    <span>{result.message?.role || "message"}</span>
                  </div>
                  <p>{result.message?.text}</p>
                </button>
              ))
            ) : (
              <div className="memory-empty">No remembered messages match “{query.trim()}”.</div>
            )
          ) : sessions.length ? (
            sessions.map((session) => (
              <div
                key={session.id}
                className={`memory-item ${session.id === activeSessionID ? "active" : ""}`}
              >
                <button data-air-target className="memory-open" onClick={() => onOpen(session.id)}>
                  <div className="memory-item-head">
                    <strong>{session.title}</strong>
                    <span>{formatMemoryDate(session.updatedAt)}</span>
                  </div>
                  <p>{session.preview || "No preview available"}</p>
                  <div className="memory-item-meta">
                    {session.messageCount} MESSAGES · {session.id.slice(0, 12)}
                  </div>
                </button>
                <button
                  data-air-target
                  className="memory-remove"
                  title="Forget this conversation"
                  aria-label={`Forget ${session.title}`}
                  onClick={() => onRemove(session.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          ) : (
            <div className="memory-empty">
              No remembered conversations yet. Send a message and it will be saved here automatically.
            </div>
          )}
        </div>

        <div className="memory-panel-foot">
          <span>{sessions.length} remembered session{sessions.length === 1 ? "" : "s"} · stored locally on the host</span>
          {confirmClear ? (
            <div className="memory-confirm">
              <button data-air-target onClick={() => setConfirmClear(false)}>Cancel</button>
              <button data-air-target className="danger" onClick={() => { onClear(); setConfirmClear(false); }}>
                Confirm clear
              </button>
            </div>
          ) : (
            <button data-air-target className="memory-clear" disabled={!sessions.length} onClick={() => setConfirmClear(true)}>
              Clear all
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ChatPanel({ command, opencode, settings, voice, onToggleVoice }) {
  const activeProviderId = opencode?.providerId || settings?.providers?.activeId || "opencode";
  const activeProviderName = opencode?.providerName || (activeProviderId === "opencode" ? "OpenCode" : activeProviderId);
  const activeIsCustom = activeProviderId !== "opencode";
  const showReasoning = activeIsCustom
    ? settings?.providers?.showReasoning !== false
    : settings?.opencode?.showReasoning !== false;
  const showReasoningRef = useRef(showReasoning);
  showReasoningRef.current = showReasoning;
  const memorySettingsRef = useRef(settings?.chatMemory);
  memorySettingsRef.current = settings?.chatMemory;
  const ttsSettingsRef = useRef(settings);
  ttsSettingsRef.current = settings;

  const [messages, setMessages] = useState([]);
  const [stream, setStream] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyDetail, setBusyDetail] = useState("");
  const [activity, setActivity] = useState(null);
  const [permission, setPermission] = useState(null);
  const [draft, setDraft] = useState("");
  const [sessionID, setSessionID] = useState(null);
  const [memorySessions, setMemorySessions] = useState([]);
  const [memoryActiveID, setMemoryActiveID] = useState(null);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [providerOptions, setProviderOptions] = useState([]);

  const streamRef = useRef("");
  const reasoningRef = useRef("");
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const submitRef = useRef(null);
  const busyRef = useRef(false);
  const sessionRef = useRef(null);

  const refreshMemory = useCallback(async () => {
    const response = await memoryList().catch(() => null);
    if (!response?.ok) return;
    setMemorySessions(response.sessions || []);
    setMemoryActiveID(response.activeSessionID || null);
    setMemoryEnabled(response.enabled !== false);
  }, []);

  const refreshProviders = useCallback(async () => {
    const response = await providersList().catch(() => null);
    if (response?.ok) setProviderOptions(response.providers || []);
  }, []);

  useEffect(() => {
    refreshProviders();
    const unsubscribe = subscribe("providers:update", refreshProviders);
    return () => unsubscribe?.();
  }, [refreshProviders]);

  const changeProvider = useCallback(async (id) => {
    if (!id || id === activeProviderId || busyRef.current || isRemote) return;
    await providersSelect(id).catch(() => null);
  }, [activeProviderId]);

  const loadMemorySession = useCallback(async (id) => {
    if (!id || busyRef.current) return;
    const response = await memoryGet(id).catch(() => null);
    if (!response?.ok || !response.session || busyRef.current) return;
    sessionRef.current = id;
    setSessionID(id);
    setMessages((response.session.messages || []).map((message) => ({ ...message })));
    streamRef.current = "";
    reasoningRef.current = "";
    setStream("");
    setReasoning("");
    setActivity(null);
    setPermission(null);
  }, []);

  useEffect(() => {
    const unsubscribers = [
      subscribe("chat:delta", (payload) => {
        if (payload.kind === "reasoning") {
          if (!showReasoningRef.current) return;
          setReasoning((prev) => {
            const next = prev + (payload.text || "");
            reasoningRef.current = next;
            return next;
          });
        } else {
          setStream((prev) => {
            const next = prev + (payload.text || "");
            streamRef.current = next;
            return next;
          });
        }
      }),
      subscribe("chat:busy", (payload) => {
        busyRef.current = Boolean(payload.busy);
        setBusy(Boolean(payload.busy));
        setBusyDetail(payload.detail || "");
        if (!payload.busy) setActivity(null);
      }),
      subscribe("chat:done", () => {
        const text = streamRef.current;
        const thought = reasoningRef.current;
        if (text.trim() || thought.trim()) {
          setMessages((prev) => [
            ...prev,
            { role: "assistant", text: text.trim() || "(no text output)", reasoning: thought.trim() || null },
          ]);
        }
        if (text.trim()) speak(text, ttsSettingsRef.current, { event: "chatReplies" });
        streamRef.current = "";
        reasoningRef.current = "";
        setStream("");
        setReasoning("");
        busyRef.current = false;
        setBusy(false);
        setActivity(null);
      }),
      subscribe("chat:error", (payload) => {
        const message = payload?.message || "Unknown OpenCode error";
        if (streamRef.current.trim()) {
          setMessages((prev) => [...prev, { role: "assistant", text: streamRef.current }]);
        }
        streamRef.current = "";
        reasoningRef.current = "";
        setStream("");
        setReasoning("");
        setMessages((prev) => [...prev, { role: "error", text: message }]);
        busyRef.current = false;
        setBusy(false);
        setActivity(null);
      }),
      subscribe("chat:activity", (payload) => {
        if (!payload.tool && payload.status === "done") {
          setActivity(null);
        } else {
          setActivity({ tool: payload.tool, status: payload.status });
        }
      }),
      subscribe("chat:reset", () => {
        sessionRef.current = null;
        setMessages([]);
        setStream("");
        setReasoning("");
        streamRef.current = "";
        reasoningRef.current = "";
        setSessionID(null);
        busyRef.current = false;
        setBusy(false);
        setPermission(null);
      }),
      subscribe("chat:session", (payload) => {
        sessionRef.current = payload.sessionID || null;
        setSessionID(payload.sessionID || null);
        loadMemorySession(payload.sessionID);
      }),
      subscribe("permission:request", (payload) => setPermission(payload)),
      subscribe("opencode:status", (payload) => {
        if (payload.status !== "online") busyRef.current = false;
        if (payload.status !== "online") setBusy(false);
        if (payload.sessionID && payload.sessionID !== sessionRef.current) {
          sessionRef.current = payload.sessionID;
          setSessionID(payload.sessionID);
          if (memorySettingsRef.current?.restoreOnLaunch !== false) loadMemorySession(payload.sessionID);
        }
      }),
      subscribe("memory:updated", () => {
        refreshMemory();
      }),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  }, [loadMemorySession, refreshMemory]);

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, stream, reasoning, busy]);

  useEffect(() => {
    refreshMemory();
  }, [refreshMemory]);

  useEffect(() => {
    const id = opencode?.sessionID || memoryActiveID || null;
    if (!id || busyRef.current) return;
    sessionRef.current = id;
    setSessionID(id);
    if (memorySettingsRef.current?.restoreOnLaunch === false) return;
    loadMemorySession(id);
    if (memorySettingsRef.current?.importOpenCodeHistory !== false) {
      importChatHistory()
        .then((response) => {
          if (!response?.ok || !response.session || busyRef.current) return;
          setMessages((response.session.messages || []).map((message) => ({ ...message })));
          refreshMemory();
        })
        .catch(() => {});
    }
  }, [opencode?.sessionID, memoryActiveID, loadMemorySession, refreshMemory]);

  const send = useCallback(async (overrideText) => {
    const text = String(overrideText ?? draft).trim();
    if (!text || busy) return;
    setMessages((prev) => [...prev, { role: "user", text }]);
    setDraft("");
    busyRef.current = true;
    setBusy(true);
    setBusyDetail("Thinking");
    const result = await sendMessage(text);
    if (result && result.ok === false) {
      busyRef.current = false;
      setBusy(false);
    }
  }, [draft, busy]);

  submitRef.current = send;

  useEffect(() => {
    if (!command) return;
    switch (command.type) {
      case "focus":
        inputRef.current?.focus();
        break;
      case "scroll-down":
        if (scrollRef.current) scrollRef.current.scrollTop += 220;
        break;
      case "scroll-up":
        if (scrollRef.current) scrollRef.current.scrollTop -= 220;
        break;
      case "send":
        submitRef.current?.();
        break;
      case "send-text":
        submitRef.current?.(command.text);
        break;
      case "clear":
        setDraft("");
        break;
      case "set-draft":
        setDraft(String(command.text || ""));
        inputRef.current?.focus();
        break;
      case "open-session":
        if (!command.sessionID) break;
        setMemoryOpen(false);
        selectChatSession(command.sessionID).catch(() => null);
        loadMemorySession(command.sessionID);
        refreshMemory();
        break;
      default:
        break;
    }
  }, [command, loadMemorySession, refreshMemory]);

  const handlePermission = async (decision, enableFullAccess = false) => {
    if (!permission) return;
    if (enableFullAccess && !isRemote) {
      await setSettings({ opencode: { toolPermissionMode: "full" } }).catch(() => null);
    }
    await replyPermission({
      sessionID: permission.sessionID,
      requestID: permission.requestID,
      decision,
    });
    setPermission(null);
  };

  const openMemorySession = useCallback(
    async (id) => {
      setMemoryOpen(false);
      const response = await selectChatSession(id).catch(() => null);
      if (response?.ok) {
        sessionRef.current = id;
        setSessionID(id);
        if (response.session) setMessages((response.session.messages || []).map((message) => ({ ...message })));
      }
      refreshMemory();
    },
    [refreshMemory]
  );

  const removeMemorySession = useCallback(
    async (id) => {
      const response = await memoryRemove(id).catch(() => null);
      if (!response?.ok) return;
      if (sessionRef.current === id) {
        sessionRef.current = null;
        setSessionID(null);
        setMessages([]);
      }
      refreshMemory();
    },
    [refreshMemory]
  );

  const clearAllMemory = useCallback(async () => {
    await memoryClear().catch(() => null);
    sessionRef.current = null;
    setSessionID(null);
    setMessages([]);
    setMemoryOpen(false);
    refreshMemory();
  }, [refreshMemory]);

  const statusLabel = opencode?.status || "offline";
  const voiceAvailable = !isRemote && settings?.voice?.enabled === true && voice?.supported !== false;
  const voiceListening = voiceAvailable && voice?.status === "listening";

  return (
    <section className="chat-panel panel" data-air-target>
      <div className="panel-header chat-header">
        <div>
          <div className="eyebrow">AI CONSOLE / {activeProviderName.toUpperCase()}</div>
          <h2>
            <Terminal size={17} /> Command Console
          </h2>
        </div>
        <div className="chat-header-actions">
          <label className="provider-picker" title="Switch AI model provider">
            <span>MODEL</span>
            <select
              data-air-target
              aria-label="AI model provider"
              value={activeProviderId}
              disabled={isRemote || busy}
              onChange={(event) => changeProvider(event.target.value)}
            >
              <option value="opencode">OpenCode</option>
              {providerOptions.filter((provider) => provider.enabled !== false).map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.name}
                </option>
              ))}
            </select>
          </label>
          <div className="chat-model" title={opencode?.detail || "Active model"}>
            <span className={`pulse-dot ${statusLabel === "online" ? "good" : "warn"}`} />
            {opencode?.model || statusLabel}
          </div>
          <button
            data-air-target
            title="Chat memory"
            aria-label="Open chat memory"
            className={`icon-button memory-trigger ${memoryOpen ? "active" : ""}`}
            onClick={() => setMemoryOpen(true)}
          >
            <History size={15} />
            {memorySessions.length > 0 && <span className="memory-badge">{memorySessions.length}</span>}
          </button>
          <button data-air-target title="New session" className="icon-button" onClick={() => newSession()}>
            <Plus size={15} />
          </button>
          <button
            data-air-target
            title="Interrupt"
            className="icon-button"
            disabled={!busy}
            onClick={() => interrupt()}
          >
            <Square size={13} />
          </button>
        </div>
      </div>

      {permission && (
        <div className="permission-banner">
          <ShieldAlert size={16} />
          <div className="permission-copy">
            <strong>Permission requested</strong>
            <span>
              {permission.action} · {(permission.resources || []).slice(0, 2).join(", ") || "local resource"}
            </span>
          </div>
          <div className="permission-actions">
            <button data-air-target onClick={() => handlePermission("once")}>Allow once</button>
            <button data-air-target onClick={() => handlePermission("always")}>Always</button>
            {!isRemote && (
              <button data-air-target className="full" onClick={() => handlePermission("always", true)}>
                <Zap size={12} /> Full access
              </button>
            )}
            <button data-air-target className="reject" onClick={() => handlePermission("reject")}>
              <X size={12} /> Reject
            </button>
          </div>
        </div>
      )}

      <div className="messages" ref={scrollRef} data-air-target>
        {messages.length === 0 && !stream && !busy && (
          <div className="empty-chat">
            <div className="empty-orbit">
              <Bot size={26} />
            </div>
            <div className="empty-title">Awaiting directive</div>
            <div className="empty-sub">
              {activeIsCustom
                ? `${activeProviderName} is linked to this console. Ask for code, diagnostics, or system insight.`
                : "OpenCode is linked to this workspace. Ask for code, diagnostics, or system insight."}
            </div>
            <div className="empty-hints">
              <span><Command size={11} /> Enter to send</span>
              <span>Shift + Enter for newline</span>
            </div>
          </div>
        )}

        {messages.map((message, index) => (
          <div key={message.id || index} className={`message ${message.role}`}>
            <div className="message-avatar">
              {message.role === "user" ? <User size={14} /> : message.role === "error" ? <X size={14} /> : <Bot size={14} />}
            </div>
            <div className="message-body">
              <div className="message-meta">
                {message.role === "user" ? "YOU" : message.role === "error" ? "SYSTEM ERROR" : "GOLIATH"}
              </div>
              {message.role === "assistant" && showReasoning && message.reasoning && (
                <div className="reasoning-block">
                  <span>REASONING</span>
                  {message.reasoning}
                </div>
              )}
              <MessageText text={message.text} />
            </div>
          </div>
        ))}

        {(stream || reasoning || busy) && (
          <div className="message assistant streaming">
            <div className="message-avatar">
              {busy ? <Loader2 size={14} className="spin" /> : <Bot size={14} />}
            </div>
            <div className="message-body">
              <div className="message-meta">
                GOLIATH {busyDetail ? <span className="busy-detail">/ {busyDetail}</span> : null}
              </div>
              {showReasoning && reasoning && (
                <div className="reasoning-block">
                  <span>REASONING</span>
                  {reasoning}
                </div>
              )}
              {stream ? <MessageText text={stream} /> : busy ? <div className="typing-dots"><i /><i /><i /></div> : null}
              {stream && busy && <span className="stream-cursor" />}
            </div>
          </div>
        )}

        {activity?.tool && (
          <div className="tool-activity">
            <Loader2 size={12} className={activity.status === "error" ? "error-text spin" : "spin"} />
            tool: {activity.tool} <span>{activity.status}</span>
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
            placeholder={
              statusLabel === "online"
                ? `Issue a command to ${activeProviderName}...`
                : `${activeProviderName} is offline — check the link status`
            }
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
          />
          {voiceAvailable && (
            <button
              data-air-target
              type="button"
              className={`voice-mic-button ${voiceListening ? "active" : ""}`}
              onClick={() => onToggleVoice?.()}
              title={voiceListening ? "Stop always-listening voice control" : "Start always-listening voice control"}
              aria-label={voiceListening ? "Stop voice control" : "Start voice control"}
            >
              {voiceListening ? <Square size={14} /> : <Mic size={15} />}
            </button>
          )}
          <button
            data-air-target
            className="send-button"
            disabled={!draft.trim() || busy}
            onClick={send}
            title="Send message"
          >
            {busy ? <Loader2 size={17} className="spin" /> : <ArrowUp size={18} />}
          </button>
        </div>
        <div className="composer-foot">
          <span><Check size={11} /> context: {sessionID ? sessionID.slice(0, 12) : "new session"}</span>
          <span><History size={11} /> {memoryEnabled ? `${memorySessions.length} remembered` : "memory off"}</span>
          <span>{messages.length} messages</span>
        </div>
      </div>

      <MemoryBrowser
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        sessions={memorySessions}
        activeSessionID={memoryActiveID}
        enabled={memoryEnabled}
        onOpen={openMemorySession}
        onRemove={removeMemorySession}
        onClear={clearAllMemory}
      />
    </section>
  );
}
