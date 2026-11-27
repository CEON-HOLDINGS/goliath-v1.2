import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Box,
  Database,
  Network,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { memoryGet, memoryList, subscribe } from "../api.js";
import { ACCENTS } from "../settings.js";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function shortLabel(value, max = 20) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text || "UNTITLED";
}

function formatDate(value) {
  if (!value) return "unknown";
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function spherePositions(count, radius) {
  if (!count) return [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: count }, (_, index) => {
    const y = count === 1 ? 0 : 1 - (index / (count - 1)) * 2;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * index;
    return {
      x: Math.cos(theta) * ring * radius,
      y: y * radius,
      z: Math.sin(theta) * ring * radius,
    };
  });
}

function Scene3D({ nodes, edges, accent, flat, active, motion, selectedID, onSelect, emptyLabel }) {
  const canvasRef = useRef(null);
  const viewRef = useRef({
    rx: -0.2,
    ry: 0,
    zoom: 1,
    dragging: false,
    lastX: 0,
    lastY: 0,
    projected: [],
  });

  const palette = ACCENTS[accent] || ACCENTS.cyan;
  const rgb = palette.rgb;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    let frame = 0;
    let last = performance.now();
    let width = 1;
    let height = 1;
    let ratio = 1;
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    resize();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);

    const render = (now) => {
      const delta = Math.min(64, now - last);
      last = now;
      const view = viewRef.current;
      const animated = active && motion && !reduced && !flat;
      if (animated && !view.dragging) view.ry += delta * 0.00016;

      ctx.clearRect(0, 0, width, height);
      const centerX = width / 2;
      const centerY = height / 2;
      const ringRadius = Math.min(width, height) * 0.34 * view.zoom;

      ctx.save();
      ctx.strokeStyle = `rgba(${rgb}, 0.075)`;
      ctx.lineWidth = 1;
      for (let index = 1; index <= 3; index += 1) {
        ctx.beginPath();
        ctx.ellipse(
          centerX,
          centerY,
          ringRadius * index * 0.72,
          ringRadius * index * 0.28,
          flat ? 0 : view.ry * 0.22,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }
      ctx.restore();

      const project = (node) => {
        let { x, y, z } = node;
        if (!flat) {
          const cosY = Math.cos(view.ry);
          const sinY = Math.sin(view.ry);
          const rotatedX = x * cosY + z * sinY;
          const rotatedZ = -x * sinY + z * cosY;
          const cosX = Math.cos(view.rx);
          const sinX = Math.sin(view.rx);
          const originalY = y;
          x = rotatedX;
          y = originalY * cosX - rotatedZ * sinX;
          z = originalY * sinX + rotatedZ * cosX;
        }
        const depth = flat ? 0 : z;
        const perspective = flat ? 1 : clamp(320 / (320 + depth), 0.42, 1.85);
        const scale = (flat ? 0.62 : 1) * view.zoom * perspective;
        return {
          ...node,
          sx: centerX + x * scale,
          sy: centerY + y * scale,
          depth,
          scale,
          radius: Math.max(2.2, (node.size || 5) * scale),
        };
      };

      const projected = nodes.map(project);
      const byId = new Map(projected.map((node) => [node.id, node]));
      viewRef.current.projected = projected;

      edges.forEach((edge, index) => {
        const from = byId.get(edge.from);
        const to = byId.get(edge.to);
        if (!from || !to) return;
        const depth = (from.depth + to.depth) / 2;
        const alpha = flat ? 0.13 : clamp(0.055 + ((depth + 150) / 300) * 0.19, 0.04, 0.28);
        ctx.beginPath();
        ctx.moveTo(from.sx, from.sy);
        ctx.lineTo(to.sx, to.sy);
        ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
        ctx.lineWidth = flat ? 0.8 : 0.7 + from.scale * 0.12;
        ctx.stroke();

        if (animated) {
          const progress = ((now * 0.00024 + index * 0.137) % 1 + 1) % 1;
          const px = from.sx + (to.sx - from.sx) * progress;
          const py = from.sy + (to.sy - from.sy) * progress;
          ctx.fillStyle = `rgba(255, 255, 255, ${0.22 + alpha})`;
          ctx.beginPath();
          ctx.arc(px, py, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      [...projected]
        .sort((a, b) => a.depth - b.depth)
        .forEach((node) => {
          const selected = selectedID === node.id;
          const glowRadius = node.radius * 3.4;
          const glow = ctx.createRadialGradient(node.sx, node.sy, 0, node.sx, node.sy, glowRadius);
          glow.addColorStop(0, "rgba(255, 255, 255, 0.92)");
          glow.addColorStop(0.16, `rgba(${rgb}, 0.72)`);
          glow.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(node.sx, node.sy, glowRadius, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = node.kind === "core" ? "rgba(255,255,255,0.96)" : `rgba(${rgb}, 0.88)`;
          ctx.beginPath();
          ctx.arc(node.sx, node.sy, node.radius, 0, Math.PI * 2);
          ctx.fill();

          if (selected) {
            ctx.strokeStyle = "rgba(251, 191, 36, 0.9)";
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(node.sx, node.sy, node.radius + 5, 0, Math.PI * 2);
            ctx.stroke();
          }

          if (node.kind !== "message" || flat || node.radius > 4.5) {
            const labelAlpha = flat ? 0.82 : clamp(0.35 + ((node.depth + 150) / 300) * 0.6, 0.3, 0.95);
            ctx.font = `${node.kind === "core" ? 10 : 9}px "Share Tech Mono", Consolas, monospace`;
            ctx.fillStyle = `rgba(217, 236, 255, ${labelAlpha})`;
            ctx.fillText(
              shortLabel(node.label, node.kind === "core" ? 14 : 18),
              node.sx + node.radius + 5,
              node.sy + 3
            );
          }
        });

      frame = requestAnimationFrame(render);
    };

    frame = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [accent, active, edges, flat, motion, nodes, rgb, selectedID]);

  const handlePointerDown = (event) => {
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is optional; dragging still works without it.
    }
    const view = viewRef.current;
    view.dragging = true;
    view.lastX = event.clientX;
    view.lastY = event.clientY;
  };

  const handlePointerMove = (event) => {
    const view = viewRef.current;
    if (!view.dragging) return;
    view.ry += (event.clientX - view.lastX) * 0.006;
    view.rx = clamp(view.rx + (event.clientY - view.lastY) * 0.005, -0.9, 0.9);
    view.lastX = event.clientX;
    view.lastY = event.clientY;
  };

  const handlePointerUp = (event) => {
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore pointers that were never captured.
    }
    viewRef.current.dragging = false;
  };

  const handleClick = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    let nearest = null;
    let distance = Infinity;
    for (const node of viewRef.current.projected) {
      const candidate = Math.hypot(node.sx - x, node.sy - y);
      if (candidate < distance) {
        distance = candidate;
        nearest = node;
      }
    }
    if (nearest && distance <= Math.max(14, nearest.radius * 2.5)) onSelect?.(nearest);
  };

  return (
    <div className={`neural-canvas-wrap ${flat ? "flat" : "spatial"}`}>
      <canvas
        ref={canvasRef}
        className="neural-canvas"
        data-air-target
        aria-label={emptyLabel || "Neural network visualization"}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={handleClick}
        onWheel={(event) => {
          const view = viewRef.current;
          view.zoom = clamp(view.zoom + (event.deltaY > 0 ? -0.08 : 0.08), 0.65, 1.6);
        }}
      />
      {!nodes.length && <div className="neural-canvas-empty">{emptyLabel}</div>}
      <div className="neural-canvas-hint">{flat ? "2D MAP" : "DRAG TO ORBIT · SCROLL TO ZOOM"}</div>
    </div>
  );
}

export function NeuralPanel({ active = false, settings, opencode, gmail, onOpenMemorySession, onFocusNode }) {
  const [sessions, setSessions] = useState([]);
  const [details, setDetails] = useState([]);
  const [enabled, setEnabled] = useState(true);
  const [selected, setSelected] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const viewMode = settings?.appearance?.viewMode || "2d";
  const flat = viewMode !== "3d";
  const motion = settings?.appearance?.neuralMotion !== false;
  const accent = settings?.appearance?.accent || "cyan";

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await memoryList().catch(() => null);
      const list = Array.isArray(response?.sessions) ? response.sessions : [];
      setSessions(list.slice(0, 14));
      setEnabled(response?.enabled !== false);
      const loaded = await Promise.all(
        list
          .slice(0, 10)
          .map((session) => memoryGet(session.id).catch(() => null))
      );
      setDetails(loaded.map((result) => result?.session).filter(Boolean));
      setError(null);
    } catch (requestError) {
      setError(requestError.message || "Could not read memory nodes");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const unsubscribe = subscribe("memory:updated", refresh);
    return () => unsubscribe?.();
  }, [refresh]);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  const memoryNodes = useMemo(() => {
    const nodes = [
      {
        id: "memory-core",
        kind: "core",
        label: "MEMORY CORE",
        size: 15,
        x: 0,
        y: 0,
        z: 0,
        meta: `${sessions.length} remembered sessions · ${enabled ? "recall active" : "recall disabled"}`,
      },
    ];
    const positions = spherePositions(sessions.length, 112);
    sessions.forEach((session, index) => {
      const position = positions[index] || { x: 0, y: 0, z: 0 };
      const count = Array.isArray(session.messages) ? session.messages.length : 0;
      nodes.push({
        id: `session:${session.id}`,
        kind: "session",
        sessionID: session.id,
        label: session.title || "Untitled session",
        size: clamp(6 + count / 4, 6, 12),
        x: position.x,
        y: position.y,
        z: position.z,
        meta: `${count} messages · updated ${formatDate(session.updatedAt)}`,
      });
    });
    details.slice(0, 10).forEach((session, sessionIndex) => {
      const base = positions[sessionIndex] || { x: 0, y: 0, z: 0 };
      const recent = Array.isArray(session.messages) ? session.messages.slice(-2) : [];
      recent.forEach((message, messageIndex) => {
        const angle = sessionIndex * 1.73 + messageIndex * 2.4;
        nodes.push({
          id: `message:${session.id}:${messageIndex}`,
          kind: "message",
          sessionID: session.id,
          label: message.text || message.role || "message",
          size: 3.6,
          x: base.x * 0.72 + Math.cos(angle) * 28,
          y: base.y * 0.72 + Math.sin(angle) * 28,
          z: base.z * 0.72 + Math.cos(angle * 0.7) * 28,
          meta: `${message.role || "message"} · ${formatDate(message.timestamp)}`,
        });
      });
    });
    return nodes;
  }, [details, enabled, sessions]);

  const memoryEdges = useMemo(() => {
    const edges = [];
    for (const node of memoryNodes) {
      if (node.kind === "session") edges.push({ from: "memory-core", to: node.id });
      if (node.kind === "message") edges.push({ from: `session:${node.sessionID}`, to: node.id });
    }
    return edges;
  }, [memoryNodes]);

  const modules = useMemo(() => {
    const list = [
      { id: "opencode", label: "OPENCODE", status: opencode?.status || "unknown" },
    ];
    if (settings?.hermes?.enabled) list.push({ id: "hermes", label: "HERMES", status: "agent gateway" });
    if (settings?.telegram?.enabled) list.push({ id: "telegram", label: "TELEGRAM", status: "bot bridge" });
    if (settings?.terminal?.enabled !== false) list.push({ id: "terminal", label: "TERMINAL", status: "armed" });
    list.push(
      { id: "workflow", label: "WORKFLOWS", status: "automation" },
      { id: "cron", label: "CRON", status: "scheduled" },
      { id: "queue", label: "QUEUE", status: "dispatch" }
    );
    if (settings?.gestures?.enabled !== false) list.push({ id: "gestures", label: "GESTURES", status: "tracking" });
    if (settings?.faceId?.enabled) list.push({ id: "face", label: "FACE ID", status: "guarded" });
    if (gmail?.connected) list.push({ id: "gmail", label: "GMAIL", status: "linked" });
    if (settings?.remote?.enabled) list.push({ id: "remote", label: "REMOTE", status: "listener" });
    return list.slice(0, 12);
  }, [gmail?.connected, opencode?.status, settings]);

  const neuralNodes = useMemo(() => {
    const nodes = [
      {
        id: "cortex",
        kind: "core",
        label: "GOLIATH CORTEX",
        size: 16,
        x: 0,
        y: 0,
        z: 0,
        meta: `${modules.length} active subsystems`,
      },
    ];
    const positions = spherePositions(modules.length, 118);
    modules.forEach((module, index) => {
      const position = positions[index] || { x: 0, y: 0, z: 0 };
      nodes.push({
        ...module,
        kind: "module",
        label: module.label,
        size: 8,
        x: position.x,
        y: position.y,
        z: position.z,
        meta: module.status,
      });
    });
    return nodes;
  }, [modules]);

  const neuralEdges = useMemo(() => {
    const edges = [];
    modules.forEach((module, index) => {
      edges.push({ from: "cortex", to: module.id });
      edges.push({ from: module.id, to: modules[(index + 1) % modules.length].id });
      if (modules.length > 4) edges.push({ from: module.id, to: modules[(index + 3) % modules.length].id });
    });
    return edges;
  }, [modules]);

  const messageCount = details.reduce(
    (total, session) => total + (Array.isArray(session.messages) ? session.messages.length : 0),
    0
  );

  return (
    <section className={`neural-panel panel ${flat ? "flat" : "spatial"}`} data-air-target>
      <div className="panel-header neural-header">
        <div>
          <div className="eyebrow">NEURAL SYSTEM / {flat ? "2D MAP" : "3D LAYER"}</div>
          <h2><Network size={17} /> Neural Core</h2>
        </div>
        <div className="neural-header-actions">
          <span className={`neural-mode-chip ${flat ? "" : "active"}`}>
            {flat ? <Box size={12} /> : <Sparkles size={12} />}
            {flat ? "FLAT" : "SPATIAL"}
          </span>
          <button
            data-air-target
            className="icon-button"
            title="Refresh memory graph"
            aria-label="Refresh memory graph"
            disabled={refreshing}
            onClick={refresh}
          >
            <RefreshCw size={14} className={refreshing ? "spin" : ""} />
          </button>
        </div>
      </div>

      {error && <div className="neural-error">{error}</div>}

      <div className="neural-toolbar">
        <div className="neural-stat"><Database size={12} /> <strong>{sessions.length}</strong> MEMORY NODES</div>
        <div className="neural-stat"><Sparkles size={12} /> <strong>{messageCount}</strong> MESSAGES</div>
        <div className="neural-stat"><Network size={12} /> <strong>{modules.length}</strong> SYSTEM LINKS</div>
        <div className="neural-toolbar-spacer" />
        {flat && (
          <button
            data-air-target
            className="neural-inline-action"
            onClick={() => onFocusNode?.({ id: "settings", label: "Settings" })}
          >
            ENABLE 3D
          </button>
        )}
      </div>

      <div className="neural-workspace">
        <div className="neural-scene-card">
          <div className="neural-scene-head">
            <span><Database size={11} /> MEMORY CONSTELLATION</span>
            <small>{enabled ? "RECALL ONLINE" : "RECALL OFF"}</small>
          </div>
          <Scene3D
            nodes={memoryNodes}
            edges={memoryEdges}
            accent={accent}
            flat={flat}
            active={active}
            motion={motion}
            selectedID={selected?.id}
            onSelect={setSelected}
            emptyLabel="NO MEMORY NODES YET"
          />
          <div className="neural-node-strip">
            {sessions.slice(0, 8).map((session) => (
              <button
                key={session.id}
                data-air-target
                className={selected?.sessionID === session.id ? "active" : ""}
                title={`${session.title} · ${formatDate(session.updatedAt)}`}
                onClick={() =>
                  setSelected({
                    id: `session:${session.id}`,
                    sessionID: session.id,
                    kind: "session",
                    label: session.title,
                    meta: `${Array.isArray(session.messages) ? session.messages.length : 0} messages · ${formatDate(session.updatedAt)}`,
                  })
                }
              >
                {shortLabel(session.title, 16)}
              </button>
            ))}
            {!sessions.length && <span>Remembered sessions appear here.</span>}
          </div>
        </div>

        <div className="neural-scene-card">
          <div className="neural-scene-head">
            <span><Network size={11} /> NEURAL SYSTEM</span>
            <small>LIVE SUBSYSTEMS</small>
          </div>
          <Scene3D
            nodes={neuralNodes}
            edges={neuralEdges}
            accent={accent}
            flat={flat}
            active={active}
            motion={motion}
            selectedID={selected?.id}
            onSelect={setSelected}
            emptyLabel="NO SYSTEM LINKS"
          />
          <div className="neural-node-strip">
            {modules.map((module) => (
              <button
                key={module.id}
                data-air-target
                className={selected?.id === module.id ? "active" : ""}
                title={module.status}
                onClick={() =>
                  setSelected({
                    id: module.id,
                    kind: "module",
                    label: module.label,
                    meta: module.status,
                  })
                }
              >
                {module.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="neural-detail">
        {selected ? (
          <>
            <div className="neural-detail-copy">
              <span className="neural-detail-kind">{selected.kind || "NODE"}</span>
              <strong>{selected.label}</strong>
              <small>{selected.meta || "No additional telemetry"}</small>
            </div>
            <div className="neural-detail-actions">
              {selected.kind === "session" && (
                <button
                  data-air-target
                  className="neural-action primary"
                  onClick={() => onOpenMemorySession?.(selected.sessionID)}
                >
                  Open in console <ArrowUpRight size={12} />
                </button>
              )}
              {selected.kind === "module" && selected.id !== "cortex" && (
                <button
                  data-air-target
                  className="neural-action primary"
                  onClick={() => onFocusNode?.(selected)}
                >
                  Focus subsystem <ArrowUpRight size={12} />
                </button>
              )}
              <button data-air-target className="neural-action" onClick={() => setSelected(null)}>
                Clear
              </button>
            </div>
          </>
        ) : (
          <div className="neural-detail-idle">
            <Sparkles size={13} /> Select a node to inspect a memory session or subsystem.
          </div>
        )}
      </div>
    </section>
  );
}
