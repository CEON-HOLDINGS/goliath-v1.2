import { normalizeTtsSettings } from "../settings.js";

const PUTER_SCRIPT_ID = "goliath-puter-js";
const PUTER_SCRIPT_SRC = "https://js.puter.com/v2/";
let puterLoadPromise = null;
let activeAudio = null;

export const TTS_PROVIDERS = [
  {
    id: "browser",
    label: "Browser voices",
    hint: "Web Speech API · free, no key, works offline with installed voices",
  },
  {
    id: "puter",
    label: "Puter.js neural voices",
    hint: "Free, no API key · needs internet · user-pays model on Puter",
  },
  {
    id: "endpoint",
    label: "Custom HTTP endpoint",
    hint: "Point at your own local edge-tts / Kokoro / Piper server",
  },
];

export const TTS_PUTER_ENGINES = [
  { id: "standard", label: "Standard" },
  { id: "neural", label: "Neural" },
  { id: "generative", label: "Generative" },
];

export const TTS_EVENTS = [
  { id: "chatReplies", label: "AI console replies" },
  { id: "actionConfirmations", label: "Dashboard action confirmations" },
  { id: "voiceAcknowledgements", label: "Voice command acknowledgements" },
  { id: "thermalAlerts", label: "Thermal alerts" },
];

export function ttsSupported() {
  return typeof window !== "undefined"
    && "speechSynthesis" in window
    && "SpeechSynthesisUtterance" in window;
}

/** Installed system voices exposed by the browser speech engine. */
export function listBrowserVoices() {
  if (!ttsSupported()) return [];
  try {
    return window.speechSynthesis.getVoices().slice();
  } catch {
    return [];
  }
}

/** Subscribe to the browser's asynchronous voice list; returns an unsubscribe fn. */
export function onBrowserVoicesChanged(callback) {
  if (!ttsSupported() || typeof callback !== "function") return () => {};
  const handler = () => callback(listBrowserVoices());
  try {
    window.speechSynthesis.addEventListener("voiceschanged", handler);
  } catch {
    return () => {};
  }
  return () => {
    try { window.speechSynthesis.removeEventListener("voiceschanged", handler); } catch { /* best effort */ }
  };
}

/** Strip markdown/URLs so providers read prose instead of syntax. */
export function speechText(text, maxChars = 900) {
  const value = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/^[ \t]*[#>*+\-]+[ \t]+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars).trimEnd()}…`;
}

function stopActiveAudio() {
  if (!activeAudio) return;
  try { activeAudio.pause(); } catch { /* already stopped */ }
  try { activeAudio.currentTime = 0; } catch { /* not seekable */ }
  activeAudio = null;
}

function playAudioElement(audio, config) {
  return new Promise((resolve, reject) => {
    if (!audio || typeof audio.play !== "function") {
      reject(new Error("Speech provider returned no playable audio."));
      return;
    }
    stopActiveAudio();
    activeAudio = audio;
    try { audio.volume = config.volume; } catch { /* not supported */ }
    const finish = (ok) => {
      if (activeAudio === audio) activeAudio = null;
      if (ok) resolve(true);
      else reject(new Error("Speech audio could not be played."));
    };
    audio.onended = () => finish(true);
    audio.onerror = () => finish(false);
    try {
      const playback = audio.play();
      if (playback && typeof playback.catch === "function") playback.catch(() => finish(false));
    } catch {
      finish(false);
    }
  });
}

function speakBrowser(text, config) {
  if (!ttsSupported()) throw new Error("Browser speech synthesis is unavailable.");
  if (config.interrupt) {
    try { window.speechSynthesis.cancel(); } catch { /* best effort */ }
  }
  const utterance = new window.SpeechSynthesisUtterance(text);
  const voices = listBrowserVoices();
  const voice = (config.voiceURI && voices.find((item) => item.voiceURI === config.voiceURI))
    || voices.find((item) => String(item.lang).toLowerCase() === String(config.language).toLowerCase())
    || null;
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang || config.language;
  utterance.rate = config.rate;
  utterance.pitch = config.pitch;
  utterance.volume = config.volume;
  window.speechSynthesis.speak(utterance);
  return true;
}

function loadPuter() {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("Puter.js needs a browser environment."));
  }
  if (window.puter?.ai?.txt2speech) return Promise.resolve(window.puter);
  if (puterLoadPromise) return puterLoadPromise;

  puterLoadPromise = new Promise((resolve, reject) => {
    let script = document.getElementById(PUTER_SCRIPT_ID);
    const created = !script;
    if (!script) {
      script = document.createElement("script");
      script.id = PUTER_SCRIPT_ID;
      script.src = PUTER_SCRIPT_SRC;
      script.async = true;
    }
    const fail = (message) => {
      puterLoadPromise = null;
      reject(new Error(message));
    };
    script.addEventListener("load", () => {
      if (window.puter?.ai?.txt2speech) resolve(window.puter);
      else fail("Puter.js loaded but its speech API is unavailable.");
    }, { once: true });
    script.addEventListener("error", () => fail("Could not load Puter.js. Check the internet connection."), { once: true });
    if (created) document.head.appendChild(script);
  });
  return puterLoadPromise;
}

async function speakPuter(text, config) {
  const puter = await loadPuter();
  const options = { language: config.language };
  if (config.puter.engine) options.engine = config.puter.engine;
  if (config.puter.provider) options.provider = config.puter.provider;
  if (config.puter.voice) options.voice = config.puter.voice;
  const audio = await puter.ai.txt2speech(text, options);
  return playAudioElement(audio, config);
}

async function speakEndpoint(text, config) {
  const url = String(config.endpoint.url || "").trim();
  if (!url) throw new Error("Set a TTS endpoint URL in Voice settings.");
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      voice: config.endpoint.voice || undefined,
      language: config.language,
      rate: config.rate,
      pitch: config.pitch,
      volume: config.volume,
    }),
  });
  if (!response.ok) throw new Error(`TTS endpoint returned ${response.status}.`);
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const audio = new Audio(objectUrl);
  audio.addEventListener("ended", () => URL.revokeObjectURL(objectUrl), { once: true });
  audio.addEventListener("error", () => URL.revokeObjectURL(objectUrl), { once: true });
  return playAudioElement(audio, config);
}

/**
 * Speak text through the configured provider, with an optional fallback to
 * local browser voices. Returns true when a provider accepted the request.
 *
 * options.event restricts playback to a configured spoken-event toggle.
 * options.force ignores enabled/event gating (used by the settings preview).
 */
export async function speak(text, settings, options = {}) {
  const config = normalizeTtsSettings(settings?.tts);
  if (!config.enabled && !options.force) return false;
  if (options.event && config.events[options.event] === false && !options.force) return false;

  const spoken = speechText(text, config.maxChars);
  if (!spoken) return false;

  const providers = [config.provider];
  if (config.fallback && config.provider !== "browser" && ttsSupported()) providers.push("browser");

  let lastError = null;
  for (const provider of providers) {
    try {
      if (provider === "puter") await speakPuter(spoken, config);
      else if (provider === "endpoint") await speakEndpoint(spoken, config);
      else speakBrowser(spoken, config);
      return true;
    } catch (error) {
      lastError = error;
    }
  }
  console.warn("[tts] speech failed:", lastError?.message || lastError);
  return false;
}

/** Stop anything currently being spoken, across all providers. */
export function cancelSpeech() {
  if (ttsSupported()) {
    try { window.speechSynthesis.cancel(); } catch { /* best effort */ }
  }
  stopActiveAudio();
}

export default speak;
