import { useCallback, useEffect, useRef, useState } from "react";
import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { addFace } from "../api.js";
import { averageSignatures, compareSignatures, computeSignature } from "./signature.js";

const IDLE = { status: "idle", identity: null, score: 0, faceCount: 0, error: null };

export function useFaceRecognition({ videoRef, active, enabled, threshold, faces }) {
  const [state, setState] = useState(IDLE);
  const landmarkerRef = useRef(null);
  const rafRef = useRef(null);
  const lastVideoTimeRef = useRef(-1);
  const captureRef = useRef(null);
  const facesRef = useRef(faces || []);
  const thresholdRef = useRef(threshold);
  facesRef.current = faces || [];
  thresholdRef.current = threshold;

  useEffect(() => {
    if (!active || !enabled) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      landmarkerRef.current = null;
      lastVideoTimeRef.current = -1;
      if (captureRef.current) {
        clearTimeout(captureRef.current.timer);
        captureRef.current.reject(new Error("Face recognition stopped during capture"));
        captureRef.current = null;
      }
      setState(IDLE);
      return undefined;
    }

    let alive = true;
    (async () => {
      setState({ ...IDLE, status: "loading" });
      try {
        const base = import.meta.env.BASE_URL || "./";
        const vision = await FilesetResolver.forVisionTasks(`${base}wasm`);
        const modelAssetPath = `${base}models/face_landmarker.task`;
        const options = (delegate) => ({
          baseOptions: { modelAssetPath, delegate },
          runningMode: "VIDEO",
          numFaces: 1,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        let landmarker;
        try {
          landmarker = await FaceLandmarker.createFromOptions(vision, options("GPU"));
        } catch {
          landmarker = await FaceLandmarker.createFromOptions(vision, options("CPU"));
        }
        if (!alive) return;
        landmarkerRef.current = landmarker;
        setState({ ...IDLE, status: "active" });

        const loop = () => {
          const detector = landmarkerRef.current;
          const video = videoRef.current;
          if (!detector || !video) return;

          if (video.readyState >= 2 && video.currentTime !== lastVideoTimeRef.current) {
            lastVideoTimeRef.current = video.currentTime;
            let result = null;
            try {
              result = detector.detectForVideo(video, performance.now());
            } catch {
              /* skip malformed frame */
            }
            const faceCount = result?.faceLandmarks?.length || 0;
            const signature = result?.faceLandmarks?.[0] ? computeSignature(result.faceLandmarks[0]) : null;
            const capture = captureRef.current;

            if (capture) {
              if (signature) capture.samples.push(signature);
              if (capture.samples.length >= capture.needed) {
                captureRef.current = null;
                clearTimeout(capture.timer);
                const averaged = averageSignatures(capture.samples);
                addFace({ name: capture.name, signature: averaged })
                  .then((response) => (response?.ok === false ? capture.reject(new Error(response.error)) : capture.resolve(response)))
                  .catch((error) => capture.reject(error));
              }
              setState((prev) =>
                prev.status === "active" && prev.faceCount === faceCount && prev.identity === null
                  ? prev
                  : { ...prev, status: "active", faceCount, identity: null, score: 0, error: null }
              );
            } else if (signature && facesRef.current.length) {
              let best = null;
              for (const profile of facesRef.current) {
                const score = compareSignatures(signature, profile.signature);
                if (!best || score > best.score) best = { name: profile.name, score };
              }
              const recognized = best && best.score >= thresholdRef.current;
              const identity = recognized ? best.name : null;
              const score = Math.round((best?.score || 0) * 100) / 100;
              setState((prev) =>
                prev.status === "active" && prev.identity === identity && prev.score === score && prev.faceCount === faceCount
                  ? prev
                  : { ...prev, status: "active", faceCount, identity, score, error: null }
              );
            } else {
              setState((prev) =>
                prev.status === "active" && prev.faceCount === faceCount && prev.identity === null
                  ? prev
                  : { ...prev, status: "active", faceCount, identity: null, score: 0, error: null }
              );
            }
          }
          rafRef.current = requestAnimationFrame(loop);
        };
        rafRef.current = requestAnimationFrame(loop);
      } catch (error) {
        if (!alive) return;
        setState({ ...IDLE, status: "error", error: error.message });
      }
    })();

    return () => {
      alive = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      landmarkerRef.current = null;
      lastVideoTimeRef.current = -1;
    };
  }, [active, enabled, videoRef]);

  const capture = useCallback((name) => {
    if (!landmarkerRef.current) return Promise.reject(new Error("Camera and face recognition must be active"));
    if (captureRef.current) return Promise.reject(new Error("A capture is already in progress"));
    return new Promise((resolve, reject) => {
      const entry = { name, samples: [], needed: 6, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        if (captureRef.current === entry) {
          captureRef.current = null;
          reject(new Error("No face detected — look at the camera and try again"));
        }
      }, 6000);
      captureRef.current = entry;
    });
  }, []);

  return { state, capture };
}
