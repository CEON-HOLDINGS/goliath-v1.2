import React, { useEffect, useRef } from "react";
import { AlertTriangle, Camera, RefreshCw } from "lucide-react";
import { useCameraDevices } from "../media/useCameraDevices.js";

export function CameraSourceSelect({ value = "", onChange, disabled = false, compact = false }) {
  const { devices, error, loaded, refreshing, refresh } = useCameraDevices();
  const onChangeRef = useRef(onChange);
  const clearedRef = useRef(false);
  onChangeRef.current = onChange;

  const hasLabels = devices.some((device) => device.labeled);
  const selectedExists = !value || devices.some((device) => device.deviceId === value);
  const displayValue = selectedExists ? value : "";

  // Device IDs are per-origin. If a saved ID belongs to another browser/origin,
  // fall back to the default once the real device list is known.
  useEffect(() => {
    if (clearedRef.current || !loaded || !hasLabels || !value || selectedExists) return;
    clearedRef.current = true;
    onChangeRef.current?.("");
  }, [loaded, hasLabels, value, selectedExists]);

  useEffect(() => {
    if (value) clearedRef.current = false;
  }, [value]);

  return (
    <div className={`camera-source ${compact ? "compact" : ""}`}>
      {!compact && <Camera size={13} />}
      <select
        data-air-target
        aria-label="Camera source"
        title={devices.find((device) => device.deviceId === value)?.label || "Default camera"}
        value={displayValue}
        disabled={disabled}
        onChange={(event) => onChange?.(event.target.value)}
      >
        <option value="">Default camera</option>
        {devices
          .filter((device) => device.deviceId !== "default")
          .map((device) => (
            <option key={device.deviceId} value={device.deviceId}>
              {device.label}
            </option>
          ))}
      </select>
      <button
        type="button"
        data-air-target
        className="camera-source-refresh"
        title={error || "Refresh camera list"}
        aria-label="Refresh camera list"
        disabled={refreshing}
        onClick={() => refresh({ requestAccess: true })}
      >
        {error ? <AlertTriangle size={12} /> : <RefreshCw size={12} className={refreshing ? "spin" : ""} />}
      </button>
    </div>
  );
}
