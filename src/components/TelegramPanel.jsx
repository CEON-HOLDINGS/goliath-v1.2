import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Bot,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  Settings2,
  Trash2,
  User,
} from "lucide-react";
import {
  isRemote,
  subscribe,
  telegramClear,
  telegramList,
  telegramSend,
} from "../api.js";
import { MessageText } from "./ChatPanel.jsx";

function formatTime(value) {
  if (!value) return "--";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function StatusChip({ snapshot }) {
  const disabled = snapshot?.enabled === false;
  const connected = Boolean(snapshot?.connected);
  const configured = Boolean(snapshot?.configured);
  const polling = Boolean(snapshot?.polling);
  const label = disabled ? "DISABLED" : polling ? "LISTENING" : connected ? "LINKED" : configured ? "READY" : "NOT CONFIGURED";
  const tone = disabled || !configured ? "off" : polling || connected ? "good" : "warn";
  return (
    <span className={`telegram-status ${tone}`} title={snapshot?.lastError || "Telegram Bot API"}>
      <span className="pulse-dot" /> {label}
    </span>
  );
}

export function TelegramPanel({ active = false, onOpenSettings }) {
  const [snapshot, setSnapshot] = useState({ messages: [], enabled: true, configured: false });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyDetail, setBusyDetail] = useState("");
  const [error, setError] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  const refresh = useCallback(async () => {
    try {
      const result = await telegramList();
      if (result) setSnapshot(result);
      if (result?.error) setError(result.error);
    } catch (requestError) {
      setError(requestError.message || "Could not load Telegram bridge");
    }
  }, []);

  useEffect(() => {
    refresh();
    const unsubscribers = [
      subscribe("telegram:update", (value) => {
        if (value) setSnapshot(value);
      }),
      subscribe("telegram:message", (message) => {
        if (!message?.id) return;
        setSnapshot((prev) => {
          const messages = prev?.messages || [];
          if (messages.some((item) => item.id === message.id)) return prev;
          return { ...prev, messages: [...messages, message].slice(-300) };
        });
      }),
      subscribe("telegram:busy", (value) => {
        setBusy(Boolean(value?.busy));
        setBusyDetail(value?.detail || "");
      }),
      subscribe("telegram:reset", () => {
        setSnapshot((prev) => ({ ...prev, messages: [] }));
        setConfirmClear(false);
      }),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  }, [refresh]);

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [snapshot?.messages?.length, busy]);

  const send = useCallback(async (overrideText) => {
    const value = String(overrideText ?? draft).trim();
    if (!value || busy || isRemote) return;
    setDraft("");
    setError(null);
    try {
      const result = await telegramSend(value);
      if (result?.ok === false) setError(result.error || "Telegram delivery failed");
    } catch (requestError) {
      setError(requestError.message || "Telegram delivery failed");
    }
  }, [busy, draft]);

  const clearHistory = useCallback(async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    await telegramClear();
    setConfirmClear(false);
  }, [confirmClear]);

  const messages = snapshot?.messages || [];

  return (
    <section className="telegram-panel panel" data-air-target>
      <div className="panel-header">
        <div>
          <div className="eyebrow">COMMS / TELEGRAM</div>
          <h2>Telegram Bridge</h2>
        </div>
        <div className="telegram-header-actions">
          <StatusChip snapshot={snapshot} />
          <button type="button" data-air-target className="icon-button" title="Refresh Telegram" onClick={refresh}>
            <RefreshCw size={13} />
          </button>
          <button
            type="button"
            data-air-target
            className="icon-button"
            title="Telegram settings"
            onClick={onOpenSettings}
          >
            <Settings2 size={13} />
          </button>
        </div>
      </div>

      <div className="telegram-status-strip">
        <span><Bot size={11} /> {snapshot?.connected ? "bot linked" : "bot not tested"}</span>
        <span><MessageCircle size={11} /> {snapshot?.chatId || "any authorized chat"}</span>
        <span><Send size={11} /> {snapshot?.autoReply ? "auto-reply on" : "auto-reply off"}</span>
        <span><RefreshCw size={11} /> {(snapshot?.pollInterval || 3000) / 1000}s poll</span>
      </div>

      {error && <div className="telegram-error">{error}</div>}

      <div className="telegram-messages" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="telegram-empty">
            <MessageCircle size={26} />
            <div>No Telegram messages yet.</div>
            <small>Send a message from the dashboard, or message your bot from Telegram.</small>
          </div>
        )}
        {messages.map((message) => (
          <article key={message.id} className={`telegram-message ${message.direction} ${message.error ? "error" : ""}`}>
            <div className="telegram-message-meta">
              <span className="telegram-message-author">
                {message.direction === "outgoing" ? <Send size={10} /> : <User size={10} />}
                {message.direction === "outgoing" ? "GOLIATH" : message.username || "telegram"}
              </span>
              <time>{formatTime(message.timestamp)}</time>
            </div>
            <div className="telegram-message-body">
              <MessageText text={message.text} />
            </div>
          </article>
        ))}
        {busy && (
          <div className="telegram-thinking">
            <Loader2 size={12} className="spin" /> {busyDetail || "Agent is thinking"}
          </div>
        )}
      </div>

      <div className="telegram-quick-commands">
        {["/ping", "/status", "/panel telegram"].map((command) => (
          <button
            key={command}
            type="button"
            data-air-target
            disabled={isRemote}
            onClick={() => send(command)}
          >
            {command}
          </button>
        ))}
      </div>

      <div className="telegram-composer">
        <textarea
          data-air-target
          ref={inputRef}
          aria-label="Telegram message"
          placeholder={isRemote ? "Telegram sending is desktop-only" : "Send a message through Telegram…"}
          value={draft}
          disabled={isRemote}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
        />
        <button
          type="button"
          data-air-target
          className="telegram-send"
          aria-label="Send Telegram message"
          title="Send Telegram message"
          disabled={isRemote || busy || !draft.trim()}
          onClick={() => send()}
        >
          {busy ? <Loader2 size={15} className="spin" /> : <ArrowUp size={15} />}
        </button>
      </div>

      <div className="telegram-footer">
        <span>{messages.length} messages</span>
        <button
          type="button"
          data-air-target
          className={confirmClear ? "danger" : ""}
          disabled={isRemote}
          onClick={clearHistory}
        >
          <Trash2 size={11} /> {confirmClear ? "CONFIRM CLEAR" : "CLEAR HISTORY"}
        </button>
      </div>
    </section>
  );
}
