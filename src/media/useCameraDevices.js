import { useCallback, useEffect, useState } from "react";

/**
 * Lists available video input devices for the current browser origin.
 * Labels are hidden by most browsers until camera permission has been granted;
 * `refresh({ requestAccess: true })` requests a short probe stream so the
 * friendly names can be shown.
 */
export function useCameraDevices() {
  const [devices, setDevices] = useState([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async ({ requestAccess = false } = {}) => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      setError("Camera enumeration is unavailable in this context");
      setLoaded(true);
      return [];
    }

    setRefreshing(true);
    let permissionError = "";
    let probe = null;

    try {
      if (requestAccess && navigator.mediaDevices.getUserMedia) {
        const current = await navigator.mediaDevices.enumerateDevices();
        const hasLabel = current.some((device) => device.kind === "videoinput" && device.label);
        if (!hasLabel) {
          try {
            probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          } catch (failure) {
            permissionError =
              failure?.name === "NotAllowedError"
                ? "Camera permission denied — showing generic names"
                : failure?.message || "Could not query camera permission";
          }
        }
      }

      const listed = await navigator.mediaDevices.enumerateDevices();
      const cameras = listed
        .filter((device) => device.kind === "videoinput")
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || (device.deviceId === "default" ? "Default camera" : `Camera ${index + 1}`),
          groupId: device.groupId || "",
          labeled: Boolean(device.label),
        }));

      const seen = new Set();
      const unique = cameras.filter((device) => {
        if (seen.has(device.deviceId)) return false;
        seen.add(device.deviceId);
        return true;
      });

      setDevices(unique);
      setLoaded(true);
      setError(permissionError);
      return unique;
    } catch (failure) {
      setError(failure?.message || "Could not list cameras");
      setLoaded(true);
      return [];
    } finally {
      probe?.getTracks().forEach((track) => track.stop());
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return undefined;
    media.addEventListener("devicechange", refresh);
    return () => media.removeEventListener("devicechange", refresh);
  }, [refresh]);

  return { devices, error, loaded, refreshing, refresh };
}
