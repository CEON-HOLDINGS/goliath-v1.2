import React, { useEffect, useState } from "react";
import { Info, Mic, MicOff, Play, Square, Volume2 } from "lucide-react";
import { VOICE_LANGUAGES, normalizeTtsSettings, normalizeVoiceSettings } from "../settings.js";
import {
  TTS_EVENTS,
  TTS_PROVIDERS,
  TTS_PUTER_ENGINES,
  cancelSpeech,
  listBrowserVoices,
  onBrowserVoicesChanged,
  speak,
  ttsSupported,
} from "../voice/speak.js";

function Row({ label, hint, children, stacked }) {
  return (
    <div className={`settings-row ${stacked ? "stacked" : ""}`}>
      <div className="settings-row-copy">
        <div className="settings-row-label">{label}</div>
        {hint && <div className="settings-row-hint">{hint}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      data-air-target
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={disabled}
      className={`settings-toggle ${checked ? "on" : ""} ${disabled ? "disabled" : ""}`}
      onClick={() => !disabled && onChange(!checked)}
    >
      <span className="toggle-track"><span className="toggle-thumb" /></span>
      <span className="toggle-text">{checked ? "ON" : "OFF"}</span>
    </button>
  );
}

function Range({ value, min, max, step, onChange, format, label, disabled = false }) {
  const percent = ((value - min) / (max - min)) * 100;
  return (
    <div className={`settings-range ${disabled ? "disabled" : ""}`}>
      <input
        data-air-target
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ "--range-fill": `${percent}%` }}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="range-value">{format ? format(value) : value}</span>
    </div>
  );
}

function GroupTitle({ icon: Icon, children, hint }) {
  return (
    <div className="settings-group-title">
      {Icon && <Icon size={14} />}
      <span>{children}</span>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function voiceLabel(voice, config) {
  if (voice?.status === "unsupported") return "UNSUPPORTED";
  if (voice?.status === "error") return "ERROR";
  if (!config.enabled) return "DISABLED";
  if (voice?.status === "reconnecting") return `RECONNECTING${voice.attempt ? ` · ${voice.attempt}` : ""}`;
  if (voice?.status === "requesting") return "REQUESTING MIC";
  if (voice?.phase === "wake") return "WAKE WORD HEARD";
  if (voice?.phase === "capturing") return "CAPTURING COMMAND";
  if (voice?.status === "listening") return `LISTENING FOR “${config.wakeWord.toUpperCase()}”`;
  return "STANDBY";
}

export function VoiceSettings({ settings, onPatch, voice, isRemote }) {
  const config = normalizeVoiceSettings(settings?.voice);
  const tts = normalizeTtsSettings(settings?.tts);
  const update = (key, value) => onPatch?.({ voice: { [key]: value } });
  const updateTts = (key, value) => onPatch?.({ tts: { [key]: value } });
  const updateTtsEvent = (key, value) => onPatch?.({ tts: { events: { [key]: value } } });
  const updatePuter = (key, value) => onPatch?.({ tts: { puter: { [key]: value } } });
  const updateEndpoint = (key, value) => onPatch?.({ tts: { endpoint: { [key]: value } } });
  const listening = Boolean(config.enabled && !isRemote && voice?.status === "listening");
  const label = voiceLabel(voice, config);
  const canToggle = !isRemote && config.enabled && voice?.supported !== false;

  const [browserVoices, setBrowserVoices] = useState(() => listBrowserVoices());
  useEffect(() => {
    setBrowserVoices(listBrowserVoices());
    return onBrowserVoicesChanged(() => setBrowserVoices(listBrowserVoices()));
  }, []);

  return (
    <div className="settings-group voice-settings">
      <GroupTitle icon={Mic} hint="Explicit opt-in · desktop only">Wake word listener</GroupTitle>
      <Row label="Always listening" hint="Keep the microphone active while the dashboard is open">
        <Toggle
          label="Enable always listening"
          disabled={isRemote}
          checked={config.enabled}
          onChange={(value) => update("enabled", value)}
        />
      </Row>
      <Row label="Wake word" hint="Say this first, then a command · multi-word phrases work" stacked>
        <input
          className="settings-text"
          aria-label="Wake word"
          disabled={isRemote}
          placeholder="goliath"
          value={config.wakeWord}
          onChange={(event) => update("wakeWord", event.target.value)}
        />
      </Row>
      <Row label="Speech language" hint="Used by the browser dictation service" stacked>
        <select
          className="settings-text"
          aria-label="Speech language"
          disabled={isRemote}
          value={config.language}
          onChange={(event) => update("language", event.target.value)}
        >
          {VOICE_LANGUAGES.map((language) => (
            <option key={language.id} value={language.id}>{language.label}</option>
          ))}
        </select>
      </Row>
      <Row label="Wake sensitivity" hint="Higher values accept closer phonetic matches; lower values are stricter">
        <Range
          label="Wake sensitivity"
          min={0}
          max={1}
          step={0.05}
          value={config.sensitivity}
          disabled={isRemote}
          format={(value) => `${Math.round(value * 100)}%`}
          onChange={(value) => update("sensitivity", value)}
        />
      </Row>
      <Row label="Wake confirmation sound" hint="Play a short local chime when the wake word is detected">
        <Toggle
          label="Wake sound"
          disabled={isRemote}
          checked={config.wakeSound}
          onChange={(value) => update("wakeSound", value)}
        />
      </Row>
      <Row label="Require wake word" hint="Off treats every recognized phrase as a command — use with care">
        <Toggle
          label="Require wake word"
          disabled={isRemote}
          checked={config.requireWakeForCommands}
          onChange={(value) => update("requireWakeForCommands", value)}
        />
      </Row>
      <Row label="Auto-send transcript" hint="Off places recognized text in the console draft instead of sending it">
        <Toggle
          label="Auto-send transcript"
          disabled={isRemote}
          checked={config.autoSend}
          onChange={(value) => update("autoSend", value)}
        />
      </Row>
      <Row label="Silence timeout" hint="Finish a command after this much quiet">
        <Range
          label="Silence timeout"
          min={300}
          max={5000}
          step={100}
          value={config.vadSilenceMs}
          disabled={isRemote}
          format={(value) => `${value} ms`}
          onChange={(value) => update("vadSilenceMs", value)}
        />
      </Row>
      <Row label="Maximum command length" hint="Stop capturing after this duration">
        <Range
          label="Maximum command length"
          min={2}
          max={60}
          step={1}
          value={config.maxCommandSeconds}
          disabled={isRemote}
          format={(value) => `${value}s`}
          onChange={(value) => update("maxCommandSeconds", value)}
        />
      </Row>
      <Row label="Header indicator" hint="Always show a visible VOICE chip while the listener is active">
        <Toggle
          label="Header voice indicator"
          disabled={isRemote}
          checked={config.showHeaderStatus}
          onChange={(value) => update("showHeaderStatus", value)}
        />
      </Row>

      <div className="voice-control-row">
        <button
          type="button"
          data-air-target
          className={`gmail-action ${listening ? "danger" : "primary"}`}
          disabled={!canToggle}
          onClick={() => voice?.toggle?.()}
        >
          {listening ? <Square size={13} /> : <Play size={13} />}
          {listening ? "Stop listening" : "Start listening"}
        </button>
        <span className={`voice-state ${listening ? "good" : ""} ${voice?.status === "error" ? "error" : ""}`}>
          {listening ? <Volume2 size={12} /> : <MicOff size={12} />}
          {label}
        </span>
      </div>

      {voice?.error && <div className="provider-status error">{voice.error}</div>}
      {voice?.transcript && (
        <div className="voice-transcript">
          <span>HEARD</span> “{voice.transcript}”
        </div>
      )}
      {voice?.lastCommand && (
        <div className="voice-last-command">
          <span>LAST COMMAND</span> {voice.lastCommand}
        </div>
      )}

      <div className="settings-note">
        <Info size={14} />
        <span>
          Wake-word matching and the command parser run locally in the renderer, but dictation uses the
          browser's Web Speech API. Audio processed by that service may leave this machine while the
          listener is active. Voice is <strong>desktop-only</strong>: remote browsers cannot start it or
          change these settings. The header chip is always visible while listening so the microphone state
          is never ambiguous. Say <code>{config.wakeWord}</code> followed by a phrase such as{' '}
          <code>open chat</code>, <code>next panel</code>, or <code>send status report</code>.
        </span>
      </div>

      <GroupTitle icon={Volume2} hint="Free · no API key required">Text to speech</GroupTitle>
      <Row label="Speech output" hint="Read dashboard events aloud with the selected provider">
        <Toggle
          label="Enable text to speech"
          checked={tts.enabled}
          onChange={(value) => updateTts("enabled", value)}
        />
      </Row>
      <Row label="Provider" hint="Browser voices are local; Puter and custom endpoints send text off this machine" stacked>
        <select
          className="settings-text"
          aria-label="TTS provider"
          value={tts.provider}
          onChange={(event) => updateTts("provider", event.target.value)}
        >
          {TTS_PROVIDERS.map((provider) => (
            <option key={provider.id} value={provider.id}>{provider.label} — {provider.hint}</option>
          ))}
        </select>
      </Row>

      {tts.provider === "browser" && (
        <Row label="System voice" hint="Voices installed on this machine · local voices never send text online" stacked>
          <select
            className="settings-text"
            aria-label="System voice"
            value={tts.voiceURI}
            onChange={(event) => updateTts("voiceURI", event.target.value)}
          >
            <option value="">Auto — match speech language</option>
            {browserVoices.map((item) => (
              <option key={item.voiceURI || item.name} value={item.voiceURI}>
                {item.name} · {item.lang}{item.localService ? " · local" : ""}
              </option>
            ))}
          </select>
        </Row>
      )}

      <Row label="Speech language" hint="Used when no specific voice is selected" stacked>
        <select
          className="settings-text"
          aria-label="Speech language"
          value={tts.language}
          onChange={(event) => updateTts("language", event.target.value)}
        >
          {VOICE_LANGUAGES.map((language) => (
            <option key={language.id} value={language.id}>{language.label}</option>
          ))}
        </select>
      </Row>
      <Row label="Speaking rate" hint="Slower or faster delivery where supported">
        <Range
          label="Speaking rate"
          min={0.5}
          max={2}
          step={0.05}
          value={tts.rate}
          format={(value) => `${value.toFixed(2)}×`}
          onChange={(value) => updateTts("rate", value)}
        />
      </Row>
      <Row label="Pitch" hint="Voice pitch where supported">
        <Range
          label="Speech pitch"
          min={0.5}
          max={2}
          step={0.05}
          value={tts.pitch}
          format={(value) => value.toFixed(2)}
          onChange={(value) => updateTts("pitch", value)}
        />
      </Row>
      <Row label="Volume" hint="Playback level for spoken output">
        <Range
          label="Speech volume"
          min={0}
          max={1}
          step={0.05}
          value={tts.volume}
          format={(value) => `${Math.round(value * 100)}%`}
          onChange={(value) => updateTts("volume", value)}
        />
      </Row>
      <Row label="Interrupt speech" hint="Cancel the current utterance when a new one starts">
        <Toggle
          label="Interrupt speech"
          checked={tts.interrupt}
          onChange={(value) => updateTts("interrupt", value)}
        />
      </Row>

      {tts.provider !== "browser" && (
        <Row label="Fallback to browser voices" hint="If the chosen provider fails, speak with an installed local voice">
          <Toggle
            label="Fallback to browser voices"
            checked={tts.fallback}
            onChange={(value) => updateTts("fallback", value)}
          />
        </Row>
      )}

      {tts.provider === "puter" && (
        <>
          <Row label="Puter engine" hint="Neural and generative sound more natural; standard is fastest" stacked>
            <select
              className="settings-text"
              aria-label="Puter engine"
              value={tts.puter.engine}
              onChange={(event) => updatePuter("engine", event.target.value)}
            >
              {TTS_PUTER_ENGINES.map((engine) => (
                <option key={engine.id} value={engine.id}>{engine.label}</option>
              ))}
            </select>
          </Row>
          <Row label="Puter voice" hint="Optional named voice, e.g. Joanna. Leave blank for the default" stacked>
            <input
              className="settings-text"
              aria-label="Puter voice"
              placeholder="Default voice"
              value={tts.puter.voice}
              onChange={(event) => updatePuter("voice", event.target.value)}
            />
          </Row>
          <Row label="Puter provider" hint="Optional override, e.g. polly, openai, elevenlabs, gemini, xai, speechify" stacked>
            <input
              className="settings-text"
              aria-label="Puter provider"
              placeholder="Default provider"
              value={tts.puter.provider}
              onChange={(event) => updatePuter("provider", event.target.value)}
            />
          </Row>
        </>
      )}

      {tts.provider === "endpoint" && (
        <>
          <Row label="Endpoint URL" hint="POST receives JSON { text, voice, language, rate, pitch, volume } and returns audio" stacked>
            <input
              className="settings-text"
              aria-label="TTS endpoint URL"
              placeholder="http://127.0.0.1:5000/tts"
              value={tts.endpoint.url}
              onChange={(event) => updateEndpoint("url", event.target.value)}
            />
          </Row>
          <Row label="Endpoint voice" hint="Optional voice name passed to your server" stacked>
            <input
              className="settings-text"
              aria-label="TTS endpoint voice"
              placeholder="Default voice"
              value={tts.endpoint.voice}
              onChange={(event) => updateEndpoint("voice", event.target.value)}
            />
          </Row>
        </>
      )}

      <div className="settings-group-title"><span>Spoken events</span></div>
      {TTS_EVENTS.map((event) => (
        <Row key={event.id} label={event.label} hint="Speak this event when it occurs">
          <Toggle
            label={`Speak ${event.label}`}
            checked={tts.events[event.id] !== false}
            onChange={(value) => updateTtsEvent(event.id, value)}
          />
        </Row>
      ))}

      <div className="voice-control-row">
        <button
          type="button"
          data-air-target
          className="gmail-action primary"
          disabled={!tts.enabled || (tts.provider === "browser" && !ttsSupported())}
          onClick={() => speak("Goliath voice link nominal.", settings, { force: true })}
        >
          <Volume2 size={13} /> Test voice
        </button>
        <button type="button" data-air-target className="gmail-action" onClick={() => cancelSpeech()}>
          <Square size={13} /> Stop speech
        </button>
      </div>

      <div className="settings-note">
        <Info size={14} />
        <span>
          Browser voices use the Web Speech API and cost nothing — local voices stay on this machine.
          Puter.js provides neural voices with no API key, but it needs internet and uses Puter's user-pays
          model. A custom endpoint lets you reuse a local edge-tts, Kokoro, or Piper server. No API keys are
          stored by GOLIATH, and these settings are safe to change from a remote session.
        </span>
      </div>
    </div>
  );
}
