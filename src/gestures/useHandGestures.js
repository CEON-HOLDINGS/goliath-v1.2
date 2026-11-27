import { useCallback, useEffect, useRef, useState } from "react";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function cameraConstraints(deviceId) {
  const base = { width: { ideal: 640 }, height: { ideal: 480 } };
  if (deviceId) return { ...base, deviceId: { exact: deviceId } };
  return { ...base, facingMode: "user" };
}

function classify(landmarks, sensitivity) {
  const wrist = landmarks[0];
  const thumbOut = distance(landmarks[4], wrist) > distance(landmarks[2], wrist) * 1.22;
  const extended = [
    distance(landmarks[8], wrist) > distance(landmarks[6], wrist) * 1.12,
    distance(landmarks[12], wrist) > distance(landmarks[10], wrist) * 1.12,
    distance(landmarks[16], wrist) > distance(landmarks[14], wrist) * 1.12,
    distance(landmarks[20], wrist) > distance(landmarks[18], wrist) * 1.12,
  ];
  const pinchDistance = distance(landmarks[4], landmarks[8]);
  const pinchThreshold = 0.055 * sensitivity;

  if (pinchDistance < pinchThreshold) {
    return {
      name: "pinch",
      confidence: Math.max(0, 1 - pinchDistance / pinchThreshold),
      pinch: true,
      landmarks,
    };
  }

  const count = extended.filter(Boolean).length;
  let name = "unknown";
  if (!thumbOut && count === 0) name = "fist";
  else if (!thumbOut && extended[0] && !extended[1] && !extended[2] && !extended[3]) name = "point";
  else if (!thumbOut && extended[0] && extended[1] && !extended[2] && !extended[3]) name = "peace";
  else if (thumbOut && !extended[0] && !extended[1] && !extended[2] && !extended[3]) name = "thumbs-up";
  else if (thumbOut && count === 4) name = "open-palm";

  return { name, confidence: Math.min(1, count / 4 || 0.45), pinch: false, landmarks };
}

function drawHand(canvas, landmarks, color) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!landmarks) return;

  ctx.lineWidth = 2;
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  for (const [start, end] of HAND_CONNECTIONS) {
    const a = landmarks[start];
    const b = landmarks[end];
    ctx.beginPath();
    ctx.moveTo(a.x * canvas.width, a.y * canvas.height);
    ctx.lineTo(b.x * canvas.width, b.y * canvas.height);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  for (const point of landmarks) {
    ctx.beginPath();
    ctx.arc(point.x * canvas.width, point.y * canvas.height, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = "#e6fbff";
    ctx.fill();
  }
}

export function useHandGestures({
  videoRef,
  canvasRef,
  onGesture,
  onFrame,
  airControl,
  sensitivity,
  cooldown = 1100,
  stabilityFrames = 5,
  deviceId = "",
}) {
  const [state, setState] = useState({
    status: "idle",
    error: null,
    warning: null,
    gesture: "none",
    confidence: 0,
    fps: 0,
  });

  const selectedDeviceIdRef = useRef(deviceId || null);
  const streamRef = useRef(null);
  const landmarkerRef = useRef(null);
  const rafRef = useRef(null);
  const lastVideoTimeRef = useRef(-1);
  const candidateRef = useRef({ name: null, count: 0, lastAt: 0 });
  const onGestureRef = useRef(onGesture);
  const onFrameRef = useRef(onFrame);
  const airControlRef = useRef(airControl);
  const sensitivityRef = useRef(sensitivity);
  const cooldownRef = useRef(cooldown);
  const stabilityRef = useRef(stabilityFrames);

  onGestureRef.current = onGesture;
  onFrameRef.current = onFrame;
  airControlRef.current = airControl;
  sensitivityRef.current = sensitivity;
  cooldownRef.current = cooldown;
  stabilityRef.current = stabilityFrames;

  useEffect(() => {
    selectedDeviceIdRef.current = deviceId || null;
  }, [deviceId]);

  const stop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext("2d");
      ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
    landmarkerRef.current = null;
    lastVideoTimeRef.current = -1;
    candidateRef.current = { name: null, count: 0, lastAt: 0 };
    setState((prev) => ({ ...prev, status: "idle", gesture: "none", fps: 0, warning: null }));
  }, [videoRef, canvasRef]);

  const start = useCallback(async (requestedDeviceId) => {
    if (streamRef.current) return;
    const targetId =
      requestedDeviceId === undefined ? selectedDeviceIdRef.current : requestedDeviceId || null;
    selectedDeviceIdRef.current = targetId;
    setState({
      status: "loading",
      error: null,
      warning: null,
      gesture: "none",
      confidence: 0,
      fps: 0,
    });
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Webcam API unavailable in this context");
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: cameraConstraints(targetId),
          audio: false,
        });
      } catch (failure) {
        const unavailable = ["OverconstrainedError", "NotFoundError", "DevicesNotFoundError"].includes(
          failure?.name
        );
        if (!targetId || !unavailable) throw failure;
        stream = await navigator.mediaDevices.getUserMedia({
          video: cameraConstraints(null),
          audio: false,
        });
        selectedDeviceIdRef.current = null;
        setState((prev) => ({ ...prev, warning: "Selected camera unavailable — using default" }));
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error("Video element not ready");
      video.srcObject = stream;
      await video.play();

      const base = import.meta.env.BASE_URL || "./";
      const vision = await FilesetResolver.forVisionTasks(`${base}wasm`);
      const modelAssetPath = `${base}models/hand_landmarker.task`;

      let landmarker;
      try {
        landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath, delegate: "GPU" },
          runningMode: "VIDEO",
          numHands: 1,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      } catch {
        landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath, delegate: "CPU" },
          runningMode: "VIDEO",
          numHands: 1,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      }
      landmarkerRef.current = landmarker;
      setState((prev) => ({ ...prev, status: "active" }));

      let frameCount = 0;
      let lastFpsAt = performance.now();

      const loop = () => {
        const currentVideo = videoRef.current;
        const canvas = canvasRef.current;
        const detector = landmarkerRef.current;
        if (!currentVideo || !canvas || !detector) return;

        if (currentVideo.readyState >= 2 && currentVideo.currentTime !== lastVideoTimeRef.current) {
          lastVideoTimeRef.current = currentVideo.currentTime;
          let landmarks = null;
          try {
            const result = detector.detectForVideo(currentVideo, performance.now());
            landmarks = result.landmarks?.[0] || null;
          } catch {
            /* skip malformed frame */
          }

          const accent = airControlRef.current ? "#f0abfc" : "#38e8ff";
          drawHand(canvas, landmarks, accent);

          const gesture = landmarks ? classify(landmarks, sensitivityRef.current) : null;
          onFrameRef.current?.({ landmarks, pinch: Boolean(gesture?.pinch) });

          const name = gesture?.name || "none";
          const candidate = candidateRef.current;
          if (name !== candidate.name) {
            candidate.name = name;
            candidate.count = 0;
          } else {
            candidate.count += 1;
          }
          if (
            gesture &&
            gesture.name !== "unknown" &&
            candidate.count >= stabilityRef.current &&
            Date.now() - candidate.lastAt > cooldownRef.current
          ) {
            candidate.lastAt = Date.now();
            setState((prev) => ({ ...prev, gesture: gesture.name, confidence: gesture.confidence }));
            onGestureRef.current?.(gesture);
          } else if (!gesture && candidate.count >= stabilityRef.current) {
            setState((prev) => ({ ...prev, gesture: "none", confidence: 0 }));
          }

          frameCount += 1;
          const now = performance.now();
          if (now - lastFpsAt >= 1000) {
            const fps = Math.round((frameCount * 1000) / (now - lastFpsAt));
            setState((prev) => ({ ...prev, fps }));
            frameCount = 0;
            lastFpsAt = now;
          }
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (error) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      const message = error?.name === "NotAllowedError" ? "Camera permission denied" : error?.message || String(error);
      setState({ status: "error", error: message, warning: null, gesture: "none", confidence: 0, fps: 0 });
    }
  }, [videoRef, canvasRef]);

  const switchCamera = useCallback(
    async (nextDeviceId) => {
      const targetId = nextDeviceId || null;
      selectedDeviceIdRef.current = targetId;
      if (!streamRef.current) return;
      stop();
      // Give the previous device time to release before requesting the next one.
      await new Promise((resolve) => setTimeout(resolve, 80));
      await start(targetId);
    },
    [start, stop]
  );

  useEffect(() => stop, [stop]);

  return { state, start, stop, switchCamera };
}
