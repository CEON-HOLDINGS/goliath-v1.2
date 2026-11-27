import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CircleDot,
  Hand,
  MousePointer2,
  ScanFace,
  ScanLine,
  Sparkles,
  Zap,
} from "lucide-react";
import { useHandGestures } from "../gestures/useHandGestures.js";
import { GESTURES, actionDefinition, resolveBinding } from "../gestures/gestureConfig.js";
import { CameraSourceSelect } from "./CameraSourceSelect.jsx";

function timeLabel() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function GesturePanel({
  videoRef,
  onAction,
  airControl,
  setAirControl,
  onCameraStatus,
  settings,
  face,
  onPatch,
  showToast,
}) {
  const canvasRef = useRef(null);
  const cursorRef = useRef(null);
  const hoverRef = useRef(null);
  const pinchLatchRef = useRef(false);
  const [log, setLog] = useState([]);
  const gestureSettings = settings?.gestures || {};
  const sensitivity = gestureSettings.sensitivity ?? 1;
  const cameraDeviceId = gestureSettings.cameraDeviceId || "";

  const handleGesture = useCallback(
    (gesture) => {
      const meta = GESTURES[gesture.name];
      if (!meta) return;
      if (gestureSettings.enabled === false) return;
      if (gestureSettings[meta.setting] === false) return;
      if (gesture.name === "pinch" && airControl) return;
      const binding = resolveBinding(gestureSettings, gesture.name);
      const entry = {
        ...binding,
        icon: meta.icon,
        name: gesture.name,
        time: timeLabel(),
        id: Date.now(),
      };
      setLog((prev) => [entry, ...prev].slice(0, 4));
      onAction({
        action: binding.action,
        value: binding.value,
        gesture: gesture.name,
        label: binding.label,
        icon: meta.icon,
      });
    },
    [airControl, onAction, gestureSettings]
  );

  const handleFrame = useCallback(
    ({ landmarks, pinch }) => {
      const cursor = cursorRef.current;
      if (!cursor) return;
      if (!airControl || !landmarks) {
        cursor.style.opacity = "0";
        if (hoverRef.current) {
          hoverRef.current.classList.remove("air-hover");
          hoverRef.current = null;
        }
        pinchLatchRef.current = false;
        return;
      }

      const tip = landmarks[8];
      const x = (1 - tip.x) * window.innerWidth;
      const y = tip.y * window.innerHeight;
      cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      cursor.style.opacity = "1";
      cursor.classList.toggle("pinching", Boolean(pinch));

      const element = document.elementFromPoint(x, y);
      const target = element?.closest?.("[data-air-target]") || null;
      if (hoverRef.current !== target) {
        hoverRef.current?.classList.remove("air-hover");
        hoverRef.current = target;
        target?.classList.add("air-hover");
      }
      if (pinch && !pinchLatchRef.current && target) {
        target.click();
        pinchLatchRef.current = true;
      }
      if (!pinch) pinchLatchRef.current = false;
    },
    [airControl]
  );

  const { state, start, stop, switchCamera } = useHandGestures({
    videoRef,
    canvasRef,
    onGesture: handleGesture,
    onFrame: handleFrame,
    airControl,
    sensitivity,
    cooldown: gestureSettings.cooldown ?? 1100,
    stabilityFrames: gestureSettings.stabilityFrames ?? 5,
    deviceId: cameraDeviceId,
  });

  const handleCameraSource = useCallback(
    (deviceId) => {
      onPatch?.({ gestures: { cameraDeviceId: deviceId } });
      if (state.status !== "active") return;
      switchCamera(deviceId).catch((failure) => {
        showToast?.(failure?.message ? `CAMERA SWITCH FAILED · ${failure.message}` : "CAMERA SWITCH FAILED");
      });
    },
    [onPatch, showToast, state.status, switchCamera]
  );

  useEffect(() => {
    onCameraStatus?.(state.status);
  }, [state.status, onCameraStatus]);

  const active = state.status === "active";
  const currentMeta = GESTURES[state.gesture];
  const currentBinding = currentMeta ? resolveBinding(gestureSettings, state.gesture) : null;

  return (
    <section className="gesture-panel panel" data-air-target>
      <div className="panel-header gesture-header">
        <div>
          <div className="eyebrow">VISION SUBSYSTEM / MEDIAPIPE</div>
          <h2>
            <Hand size={17} /> Gesture Interface
          </h2>
        </div>
        <div className="gesture-header-right">
          <div className={`vision-status ${state.status}`}>
            <span className={`pulse-dot ${active ? "good" : state.status === "error" ? "bad" : "warn"}`} />
            {state.status === "active" ? `${state.fps} FPS` : state.status.toUpperCase()}
          </div>
          <button
            data-air-target
            className={`camera-button ${active ? "stop" : ""}`}
            onClick={active ? stop : start}
            disabled={state.status === "loading"}
          >
            {active ? <CameraOff size={14} /> : <Camera size={14} />}
            {state.status === "loading" ? "INITIALIZING" : active ? "STOP CAMERA" : "ENABLE CAMERA"}
          </button>
        </div>
      </div>

      <div className="gesture-body">
        <div className={`camera-stage ${active ? "live" : ""}`}>
          <video ref={videoRef} className="camera-video" playsInline muted />
          <canvas ref={canvasRef} className="camera-canvas" width="640" height="480" />
          <div className="camera-source-overlay">
            <CameraSourceSelect
              compact
              value={cameraDeviceId}
              onChange={handleCameraSource}
              disabled={state.status === "loading"}
            />
          </div>
          <div className="camera-grid" />
          {state.status === "active" && <div className="scan-sweep" />}
          <div className="corner tl" />
          <div className="corner tr" />
          <div className="corner bl" />
          <div className="corner br" />
          {!active && (
            <div className="camera-placeholder">
              {state.status === "error" ? <CameraOff size={26} /> : <ScanLine size={26} />}
              <div className="placeholder-title">
                {state.status === "error" ? "CAMERA OFFLINE" : state.status === "loading" ? "CALIBRATING VISION" : "VISION STANDBY"}
              </div>
              <div className="placeholder-sub">
                {state.error || state.warning || "Enable the webcam to control the deck with hand gestures"}
              </div>
            </div>
          )}
          {state.warning && active && (
            <div className="camera-warning">
              <AlertTriangle size={11} /> {state.warning}
            </div>
          )}
          <div className="camera-label">{active ? "LIVE · MIRRORED" : "NO SIGNAL"}</div>
        </div>

        <div className="gesture-readout">
          <div className="readout-top">
            <div>
              <div className="eyebrow">DETECTED GESTURE</div>
              <div className="gesture-name">
                <span className="gesture-icon">{currentMeta?.icon || "—"}</span>
                {currentBinding?.label || "NO HAND DETECTED"}
              </div>
            </div>
            <div className="confidence">
              <CircleDot size={12} /> {Math.round((state.confidence || 0) * 100)}%
            </div>
          </div>
          <div className="confidence-track">
            <div style={{ width: `${Math.round((state.confidence || 0) * 100)}%` }} />
          </div>

          {settings?.faceId?.enabled && settings?.faceId?.showIdentity !== false && (
            <div className="face-readout">
              <ScanFace size={13} />
              <span className="face-readout-label">FACE ID</span>
              <span className={`face-readout-value ${face?.state?.identity ? "known" : ""}`}>
                {face?.state?.status === "loading"
                  ? "CALIBRATING"
                  : face?.state?.status === "error"
                    ? "UNAVAILABLE"
                    : face?.state?.identity
                      ? face.state.identity.toUpperCase()
                      : face?.state?.faceCount
                        ? "UNKNOWN"
                        : "NO FACE"}
              </span>
              {face?.state?.identity && (
                <span className="face-score">{Math.round((face.state.score || 0) * 100)}%</span>
              )}
            </div>
          )}

          <div className="gesture-controls">
            <button
              data-air-target
              className={`air-toggle ${airControl ? "on" : ""}`}
              onClick={() => setAirControl(!airControl)}
            >
              <MousePointer2 size={14} />
              AIR CONTROL {airControl ? "ON" : "OFF"}
            </button>
            <label className="sensitivity">
              <Sparkles size={12} /> SENSITIVITY
              <input
                data-air-target
                type="range"
                min="0.6"
                max="1.6"
                step="0.05"
                value={sensitivity}
                onChange={(event) => onPatch?.({ gestures: { sensitivity: Number(event.target.value) } })}
              />
              <span>{sensitivity.toFixed(2)}</span>
            </label>
          </div>

          <div className="gesture-map">
            {Object.entries(GESTURES).map(([key, meta]) => {
              const binding = resolveBinding(gestureSettings, key);
              const disabled = gestureSettings.enabled === false || gestureSettings[meta.setting] === false;
              return (
                <div
                  key={key}
                  className={`gesture-chip ${state.gesture === key ? "active" : ""} ${disabled ? "disabled" : ""}`}
                  title={`${meta.defaultLabel} · ${actionDefinition(binding.action)?.label || binding.action}`}
                >
                  <span>{meta.icon}</span>
                  {binding.label}
                </div>
              );
            })}
          </div>
        </div>

        <div className="gesture-log">
          <div className="eyebrow">ACTION LOG</div>
          {log.length === 0 ? (
            <div className="log-empty">
              <Zap size={13} /> Awaiting gesture input
            </div>
          ) : (
            log.map((entry) => (
              <div key={entry.id} className="log-entry">
                <span className="log-time">{entry.time}</span>
                <span className="log-icon">{entry.icon}</span>
                <span className="log-label">{entry.label}</span>
              </div>
            ))
          )}
        </div>
      </div>

      {airControl && (
        <div className="air-cursor" ref={cursorRef} aria-hidden="true">
          <span className="air-ring" />
          <span className="air-dot" />
        </div>
      )}
    </section>
  );
}
