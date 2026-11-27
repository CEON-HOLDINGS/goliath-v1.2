import React, { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Eraser, RotateCcw, Square, TerminalSquare } from "lucide-react";
import {
  getTerminalSessionId,
  subscribe,
  termAbort,
  termCreate,
  termInput,
  termResize,
  termDestroy,
} from "../api.js";
import { ACCENTS, TEXT_SIZE_PRESETS } from "../settings.js";
import "@xterm/xterm/css/xterm.css";

function themeFor(accentKey) {
  const accent = ACCENTS[accentKey] || ACCENTS.cyan;
  return {
    background: "#060d18",
    foreground: "#cbe4f7",
    cursor: accent.color,
    cursorAccent: "#060d18",
    selectionBackground: `rgba(${accent.rgb}, 0.3)`,
    black: "#0a1422",
    red: "#fb7185",
    green: "#34d399",
    yellow: "#fbbf24",
    blue: "#4d8dff",
    magenta: "#c084fc",
    cyan: accent.color,
    white: "#dbeafe",
    brightBlack: "#46617b",
    brightRed: "#fda4af",
    brightGreen: "#6ee7b7",
    brightYellow: "#fcd34d",
    brightBlue: "#93c5fd",
    brightMagenta: "#d8b4fe",
    brightCyan: "#a5f3fc",
    brightWhite: "#f1f5f9",
  };
}

export function TerminalPanel({ settings, command, active, onAction, onFocus }) {
  const hostRef = useRef(null);
  const terminalRef = useRef(null);
  const fitRef = useRef(null);
  const dataSubRef = useRef(null);
  const [meta, setMeta] = useState({ cwd: "--", shell: "--", running: false });
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const fit = useCallback(() => {
    const term = terminalRef.current;
    const fitter = fitRef.current;
    if (!term || !fitter || !active) return;
    try {
      fitter.fit();
      termResize(term.cols, term.rows);
    } catch { /* container not measurable yet */ }
  }, [active]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const termSettings = settingsRef.current?.terminal || {};
    const initialTextScale = TEXT_SIZE_PRESETS[settingsRef.current?.appearance?.textSize]?.scale || 1;
    const term = new Terminal({
      fontFamily: '"Share Tech Mono", Consolas, monospace',
      fontSize: Number(((termSettings.fontSize || 13) * initialTextScale).toFixed(1)),
      lineHeight: 1.25,
      letterSpacing: 0.4,
      cursorBlink: true,
      cursorStyle: "bar",
      cursorWidth: 2,
      scrollback: termSettings.scrollback || 2000,
      convertEol: false,
      allowTransparency: false,
      theme: themeFor(settingsRef.current?.appearance?.accent),
    });
    terminalRef.current = term;
    const fitAddon = new FitAddon();
    fitRef.current = fitAddon;
    term.loadAddon(fitAddon);
    term.open(host);
    try {
      term.loadAddon(new WebglAddon());
    } catch { /* WebGL unavailable; default renderer still works */ }
    term.onData((data) => termInput(data));

    const terminalId = getTerminalSessionId();
    const own = (handler) => (payload) => {
      if (payload?.id && terminalId && payload.id !== terminalId) return;
      handler(payload);
    };
    dataSubRef.current = [
      subscribe("term:data", own(({ data }) => term.write(data))),
      subscribe("term:ready", own((payload) => setMeta((prev) => ({ ...prev, cwd: payload.cwd, shell: payload.shell })))),
      subscribe("term:exit", own(() => setMeta((prev) => ({ ...prev, running: false })))),
      subscribe("term:action", own((payload) => onAction?.(payload))),
    ];

    termCreate({ cwd: termSettings.startDirectory || undefined }).then(() => {
      requestAnimationFrame(fit);
    });

    const observer = new ResizeObserver(() => fit());
    observer.observe(host);

    return () => {
      observer.disconnect();
      dataSubRef.current?.forEach((unsubscribe) => unsubscribe?.());
      termDestroy();
      term.dispose();
      terminalRef.current = null;
      fitRef.current = null;
    };
    // Recreation only when the component truly mounts; live option changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const term = terminalRef.current;
    if (!term) return;
    const termSettings = settings?.terminal || {};
    const textScale = TEXT_SIZE_PRESETS[settings?.appearance?.textSize]?.scale || 1;
    if (termSettings.fontSize) {
      term.options.fontSize = Number((termSettings.fontSize * textScale).toFixed(1));
    }
    if (termSettings.scrollback) term.options.scrollback = termSettings.scrollback;
    term.options.theme = themeFor(settings?.appearance?.accent);
    requestAnimationFrame(fit);
  }, [
    settings?.terminal?.fontSize,
    settings?.terminal?.scrollback,
    settings?.appearance?.accent,
    settings?.appearance?.textSize,
    fit,
  ]);

  useEffect(() => {
    if (active) requestAnimationFrame(fit);
  }, [active, fit]);

  useEffect(() => {
    const term = terminalRef.current;
    if (!command || !term) return;
    switch (command.type) {
      case "terminal-focus":
        term.focus();
        requestAnimationFrame(fit);
        break;
      case "terminal-input":
        if (command.data) termInput(command.data);
        term.focus();
        requestAnimationFrame(fit);
        break;
      case "terminal-cwd":
        termDestroy();
        term.clear();
        termCreate({ cwd: command.cwd || undefined }).then(() => {
          term.focus();
          requestAnimationFrame(fit);
        });
        break;
      default:
        break;
    }
  }, [command, fit]);

  const clear = () => terminalRef.current?.write("\x1b[2J\x1b[H");
  const abort = () => termAbort();
  const restart = () => {
    termDestroy();
    terminalRef.current?.clear();
    termCreate({ cwd: settings?.terminal?.startDirectory || undefined }).then(() => requestAnimationFrame(fit));
  };

  return (
    <section className="terminal-panel panel" data-air-target>
      <div className="panel-header terminal-header">
        <div>
          <div className="eyebrow">SHELL / LOCAL</div>
          <h2><TerminalSquare size={17} /> Terminal</h2>
        </div>
        <div className="terminal-toolbar">
          <span className="terminal-meta" title={meta.cwd}>
            <span className="pulse-dot good" /> {meta.shell} <span className="meta-sep">·</span> {meta.cwd}
          </span>
          <button data-air-target title="Clear screen" onClick={clear}><Eraser size={13} /></button>
          <button data-air-target title="Cancel command (Ctrl+C)" onClick={abort}><Square size={12} /></button>
          <button data-air-target title="Restart shell" onClick={restart}><RotateCcw size={13} /></button>
        </div>
      </div>
      <div className="terminal-body" onClick={() => { terminalRef.current?.focus(); onFocus?.(); }}>
        <div ref={hostRef} className="terminal-host" />
      </div>
      <div className="terminal-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> history</span>
        <span><kbd>Ctrl</kbd>+<kbd>C</kbd> cancel</span>
        <span><kbd>Ctrl</kbd>+<kbd>L</kbd> clear</span>
        <span className="terminal-foot-hint">type <strong>help</strong> for commands</span>
      </div>
    </section>
  );
}
