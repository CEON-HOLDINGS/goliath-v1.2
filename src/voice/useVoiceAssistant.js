import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeVoiceSettings } from "../settings.js";

const ERROR_MESSAGES = {
  "not-allowed": "Microphone permission denied. Allow microphone access for GOLIATH.",
  "service-not-allowed": "The browser blocked its speech service.",
  "audio-capture": "No microphone is available or it is already in use.",
  network: "Speech service network error. Check the internet connection.",
  "bad-grammar": "The speech recognizer rejected the current grammar.",
  "language-not-supported": "This language is not supported by the speech service.",
};

const FATAL_ERRORS = new Set(["not-allowed", "service-not-allowed"]);
const IGNORED_ERRORS = new Set(["no-speech", "aborted", "no-match"]);
const MAX_RESTART_ATTEMPTS = 6;
const RESTART_BASE_MS = 500;
const RESTART_MAX_MS = 8000;
const START_WATCHDOG_MS = 10000;

function recognitionConstructor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function clamp(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function cleanToken(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const previous = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) previous[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    const current = new Array(b.length + 1);
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    for (let j = 0; j <= b.length; j += 1) previous[j] = current[j];
  }
  return previous[b.length];
}

function similarity(a, b) {
  const longest = Math.max(a.length, b.length);
  if (!longest) return 1;
  return 1 - editDistance(a, b) / longest;
}

/** Locate an exact or sensitivity-adjusted wake-word span inside recognized text. */
export function findWakeSpan(text, wakeWord, sensitivity = 0.75) {
  const source = String(text || "");
  const rawTokens = source.match(/\S+/g) || [];
  const tokens = [];
  let cursor = 0;
  for (const raw of rawTokens) {
    const start = source.indexOf(raw, cursor);
    const end = start + raw.length;
    cursor = end;
    const word = cleanToken(raw);
    if (word) tokens.push({ word, start, end });
  }

  const wakeTokens = String(wakeWord || "")
    .toLowerCase()
    .split(/\s+/)
    .map(cleanToken)
    .filter(Boolean);
  if (!wakeTokens.length || tokens.length < wakeTokens.length) return null;

  const threshold = 0.55 + clamp(sensitivity, 0.75, 0, 1) * 0.35;
  for (let index = 0; index <= tokens.length - wakeTokens.length; index += 1) {
    let score = 0;
    for (let offset = 0; offset < wakeTokens.length; offset += 1) {
      score += similarity(tokens[index + offset].word, wakeTokens[offset]);
    }
    score /= wakeTokens.length;
    if (score >= threshold) {
      return {
        start: tokens[index].start,
        end: tokens[index + wakeTokens.length - 1].end,
        score,
      };
    }
  }
  return null;
}

function playWakeChime() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = playWakeChime.context || new AudioContextClass();
    playWakeChime.context = context;
    if (context.state === "suspended") context.resume().catch(() => {});
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(720, now);
    oscillator.frequency.exponentialRampToValueAtTime(1180, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.075, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.22);
  } catch {
    /* audio feedback is best-effort */
  }
}

/**
 * Always-on wake-word listener built on the Chromium Web Speech API.
 * Wake-word matching is local; the browser speech service handles dictation.
 *
 * Lifecycle notes:
 * - SpeechRecognition owns its own microphone stream. A separate getUserMedia
 *   stream is intentionally NOT held open: on some systems it blocks the
 *   recognizer's capture and leaves a stuck recording indicator.
 * - Transient errors (network, audio-capture) and unexpected stops retry with
 *   bounded exponential backoff using a fresh recognizer each time.
 * - A generation counter invalidates callbacks from stale recognizers so a
 *   late error or restart can never resurrect a listener that was stopped.
 */
export function useVoiceAssistant({ settings, isRemote = false, onCommand }) {
  const config = normalizeVoiceSettings(settings?.voice);
  const configRef = useRef(config);
  const onCommandRef = useRef(onCommand);
  configRef.current = config;
  onCommandRef.current = onCommand;

  const supported = Boolean(recognitionConstructor());
  const [voice, setVoice] = useState({
    status: supported ? "disabled" : "unsupported",
    phase: "idle",
    transcript: "",
    error: supported ? null : "Speech recognition is not available in this browser.",
    lastCommand: null,
    wakeWord: config.wakeWord,
    supported,
    attempt: 0,
  });

  const recognitionRef = useRef(null);
  const shouldRunRef = useRef(false);
  const generationRef = useRef(0);
  const restartTimerRef = useRef(null);
  const startWatchdogRef = useRef(null);
  const restartScheduledRef = useRef(false);
  const startAttemptRef = useRef(0);
  const silenceTimerRef = useRef(null);
  const maxTimerRef = useRef(null);
  const awakeRef = useRef(false);
  const commandRef = useRef("");
  const cooldownRef = useRef(0);
  const finalizeRef = useRef(null);
  const armSilenceRef = useRef(null);
  const handleResultRef = useRef(null);
  const scheduleRestartRef = useRef(null);
  const spawnRecognitionRef = useRef(null);
  const handleRecognitionErrorRef = useRef(null);

  const finalize = useCallback(() => {
    clearTimeout(silenceTimerRef.current);
    clearTimeout(maxTimerRef.current);
    const text = commandRef.current.trim();
    awakeRef.current = false;
    commandRef.current = "";
    cooldownRef.current = Date.now() + 1200;
    setVoice((previous) => ({
      ...previous,
      phase: "listening",
      transcript: "",
      lastCommand: text || previous.lastCommand,
    }));
    if (text) onCommandRef.current?.(text, "voice");
  }, []);
  finalizeRef.current = finalize;

  const armSilence = useCallback(() => {
    clearTimeout(silenceTimerRef.current);
    if (!commandRef.current.trim()) return;
    silenceTimerRef.current = setTimeout(() => finalizeRef.current?.(), configRef.current.vadSilenceMs);
  }, []);
  armSilenceRef.current = armSilence;

  const handleResult = useCallback((event) => {
    const current = configRef.current;
    const finalTexts = [];
    const interimTexts = [];

    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const text = String(result?.[0]?.transcript || result?.transcript || "").trim();
      if (!text) continue;
      if (result.isFinal) finalTexts.push(text);
      else interimTexts.push(text);
    }
    if (!finalTexts.length && !interimTexts.length) return;

    const heard = [...finalTexts, ...interimTexts].join(" ");
    setVoice((previous) => ({ ...previous, transcript: heard.slice(-240) }));

    if (!awakeRef.current && Date.now() < cooldownRef.current) return;

    for (const finalText of finalTexts) {
      if (!awakeRef.current) {
        let afterWake = "";
        if (current.requireWakeForCommands === false) {
          afterWake = finalText;
          if (current.wakeSound) playWakeChime();
          setVoice((previous) => ({ ...previous, phase: "wake" }));
        } else {
          const span = findWakeSpan(finalText, current.wakeWord, current.sensitivity);
          if (!span) continue;
          afterWake = finalText.slice(span.end).trim();
          if (current.wakeSound) playWakeChime();
          setVoice((previous) => ({ ...previous, phase: "wake" }));
        }
        awakeRef.current = true;
        commandRef.current = afterWake;
        maxTimerRef.current = setTimeout(() => finalizeRef.current?.(), current.maxCommandSeconds * 1000);
      } else {
        commandRef.current = [commandRef.current, finalText].filter(Boolean).join(" ");
      }
    }

    if (awakeRef.current) {
      const preview = [commandRef.current, ...interimTexts].filter(Boolean).join(" ");
      setVoice((previous) => ({
        ...previous,
        phase: "capturing",
        transcript: preview.slice(-240),
      }));
      armSilenceRef.current?.();
    }
  }, []);
  handleResultRef.current = handleResult;

  function clearRestartTimers() {
    clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    clearTimeout(startWatchdogRef.current);
    startWatchdogRef.current = null;
  }

  function detachRecognition(recognition) {
    if (!recognition) return;
    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    try { recognition.abort(); } catch { /* already stopped */ }
    try { recognition.stop(); } catch { /* already stopped */ }
  }

  function stopWithError(message, generation) {
    if (generationRef.current !== generation) return;
    generationRef.current += 1;
    shouldRunRef.current = false;
    clearRestartTimers();
    restartScheduledRef.current = false;
    startAttemptRef.current = 0;
    detachRecognition(recognitionRef.current);
    recognitionRef.current = null;
    setVoice((previous) => ({
      ...previous,
      status: "error",
      phase: "idle",
      transcript: "",
      attempt: 0,
      error: message,
    }));
  }

  function scheduleRestart(generation, reason = "") {
    if (!shouldRunRef.current || generationRef.current !== generation || restartScheduledRef.current) return;
    if (startAttemptRef.current >= MAX_RESTART_ATTEMPTS) {
      stopWithError(
        `${reason || "Voice recognition failed"} · stopped after ${MAX_RESTART_ATTEMPTS} retries`,
        generation
      );
      return;
    }
    restartScheduledRef.current = true;
    const attempt = Math.min(startAttemptRef.current + 1, MAX_RESTART_ATTEMPTS);
    startAttemptRef.current = attempt;
    const delay = Math.min(RESTART_BASE_MS * 2 ** (attempt - 1), RESTART_MAX_MS);
    setVoice((previous) => ({
      ...previous,
      status: "reconnecting",
      attempt,
      error: reason ? `${reason} · retry ${attempt}/${MAX_RESTART_ATTEMPTS}` : null,
    }));
    clearTimeout(restartTimerRef.current);
    restartTimerRef.current = setTimeout(() => {
      restartScheduledRef.current = false;
      if (!shouldRunRef.current || generationRef.current !== generation) return;
      detachRecognition(recognitionRef.current);
      recognitionRef.current = null;
      try {
        spawnRecognitionRef.current?.(generation);
      } catch (error) {
        scheduleRestartRef.current?.(generation, error?.message || "Restart failed");
      }
    }, delay);
  }
  scheduleRestartRef.current = scheduleRestart;

  function handleRecognitionError(event, recognition, generation) {
    if (generationRef.current !== generation || recognitionRef.current !== recognition) return;
    const code = String(event?.error || "error");
    if (IGNORED_ERRORS.has(code)) return;
    const message = ERROR_MESSAGES[code] || code || "Voice recognition error";
    if (FATAL_ERRORS.has(code) || startAttemptRef.current >= MAX_RESTART_ATTEMPTS) {
      stopWithError(message, generation);
      return;
    }
    setVoice((previous) => ({ ...previous, status: "reconnecting", error: message, phase: "idle" }));
    scheduleRestartRef.current?.(generation, message);
  }
  handleRecognitionErrorRef.current = handleRecognitionError;

  function spawnRecognition(generation) {
    const Recognition = recognitionConstructor();
    if (!Recognition) throw new Error("Speech recognition is not available in this browser.");
    const recognition = new Recognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = configRef.current.language || "en-US";
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      if (generationRef.current !== generation || recognitionRef.current !== recognition) return;
      clearTimeout(startWatchdogRef.current);
      restartScheduledRef.current = false;
      startAttemptRef.current = 0;
      setVoice((previous) => ({
        ...previous,
        status: "listening",
        phase: "listening",
        error: null,
        attempt: 0,
      }));
    };
    recognition.onresult = (event) => {
      if (generationRef.current !== generation || recognitionRef.current !== recognition) return;
      handleResultRef.current?.(event);
    };
    recognition.onerror = (event) => handleRecognitionErrorRef.current?.(event, recognition, generation);
    recognition.onend = () => {
      if (generationRef.current !== generation || recognitionRef.current !== recognition) return;
      clearTimeout(startWatchdogRef.current);
      if (!shouldRunRef.current) {
        setVoice((previous) => ({
          ...previous,
          status: "disabled",
          phase: "idle",
          transcript: "",
        }));
        return;
      }
      scheduleRestartRef.current?.(generation, "Speech session ended");
    };

    recognitionRef.current = recognition;
    clearTimeout(startWatchdogRef.current);
    startWatchdogRef.current = setTimeout(() => {
      if (generationRef.current !== generation) return;
      setVoice((previous) => (
        previous.status === "requesting"
          ? { ...previous, status: "reconnecting", error: "Speech service did not start in time. Retrying…" }
          : previous
      ));
      scheduleRestartRef.current?.(generation, "Start timed out");
    }, START_WATCHDOG_MS);

    try {
      recognition.start();
    } catch (error) {
      if (!/already started/i.test(String(error?.message || error))) throw error;
    }
  }
  spawnRecognitionRef.current = spawnRecognition;

  const stop = useCallback(() => {
    generationRef.current += 1;
    shouldRunRef.current = false;
    clearRestartTimers();
    restartScheduledRef.current = false;
    startAttemptRef.current = 0;
    detachRecognition(recognitionRef.current);
    recognitionRef.current = null;
    clearTimeout(silenceTimerRef.current);
    clearTimeout(maxTimerRef.current);
    awakeRef.current = false;
    commandRef.current = "";
    setVoice((previous) => ({
      ...previous,
      status: previous.supported ? "disabled" : "unsupported",
      phase: "idle",
      transcript: "",
      attempt: 0,
      error: previous.supported ? null : previous.error,
    }));
  }, []);

  const start = useCallback(async () => {
    const current = configRef.current;
    if (!current.enabled || isRemote) {
      setVoice((previous) => ({
        ...previous,
        status: "disabled",
        attempt: 0,
        error: isRemote ? "Voice control is desktop-only." : null,
      }));
      return false;
    }
    if (!recognitionConstructor()) {
      setVoice((previous) => ({
        ...previous,
        status: "unsupported",
        supported: false,
        error: "Speech recognition is not available in this browser.",
      }));
      return false;
    }
    if (recognitionRef.current && shouldRunRef.current) {
      setVoice((previous) => ({ ...previous, status: "listening", error: null }));
      return true;
    }

    const generation = ++generationRef.current;
    shouldRunRef.current = true;
    clearRestartTimers();
    restartScheduledRef.current = false;
    startAttemptRef.current = 0;
    setVoice((previous) => ({ ...previous, status: "requesting", error: null, attempt: 0 }));

    try {
      spawnRecognitionRef.current?.(generation);
      return true;
    } catch (error) {
      if (generationRef.current === generation) {
        shouldRunRef.current = false;
        clearRestartTimers();
        detachRecognition(recognitionRef.current);
        recognitionRef.current = null;
        setVoice((previous) => ({
          ...previous,
          status: "error",
          attempt: 0,
          error: error?.message || "Could not start voice recognition",
        }));
      }
      return false;
    }
  }, [isRemote]);

  const toggle = useCallback(() => {
    if (shouldRunRef.current) {
      stop();
      return Promise.resolve(false);
    }
    return start();
  }, [start, stop]);

  useEffect(() => {
    setVoice((previous) => ({ ...previous, wakeWord: config.wakeWord }));
  }, [config.wakeWord]);

  useEffect(() => {
    if (!config.enabled || isRemote) {
      stop();
      return;
    }
    stop();
    start();
  }, [config.enabled, config.language, isRemote, start, stop]);

  useEffect(() => () => stop(), [stop]);

  return {
    ...voice,
    start,
    stop,
    toggle,
    wakeWord: config.wakeWord,
    language: config.language,
    sensitivity: config.sensitivity,
  };
}

export default useVoiceAssistant;
