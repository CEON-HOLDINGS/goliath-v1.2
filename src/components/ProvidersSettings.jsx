import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Cpu,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Trash2,
} from "lucide-react";
import {
  providersList,
  providersModels,
  providersRemove,
  providersSave,
  providersSelect,
  providersTest,
  subscribe,
} from "../api.js";

const EMPTY_FORM = {
  id: null,
  name: "",
  protocol: "openai",
  location: "api",
  baseUrl: "",
  apiKey: "",
  model: "",
  enabled: true,
  stream: true,
  temperature: 0.7,
  maxTokens: 2048,
  timeout: 120000,
  systemPrompt: "",
};

function blankForm() {
  return { ...EMPTY_FORM };
}

function formFromProvider(provider) {
  if (!provider) return blankForm();
  return {
    id: provider.id,
    name: provider.name || "",
    protocol: provider.protocol || "openai",
    location: provider.location || "api",
    baseUrl: provider.baseUrl || "",
    apiKey: "",
    model: provider.model || "",
    enabled: provider.enabled !== false,
    stream: provider.stream !== false,
    temperature: Number(provider.temperature ?? 0.7),
    maxTokens: Number(provider.maxTokens ?? 2048),
    timeout: Number(provider.timeout ?? 120000),
    systemPrompt: provider.systemPrompt || "",
  };
}

function Field({ label, hint, children, stacked }) {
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

function GroupTitle({ icon: Icon, children, hint }) {
  return (
    <div className="settings-group-title">
      {Icon && <Icon size={14} />}
      <span>{children}</span>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function Switch({ checked, onChange, label, disabled }) {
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

export function ProvidersSettings({ isRemote, settings, onPatch }) {
  const [snapshot, setSnapshot] = useState({
    activeId: "opencode",
    providers: [],
    protocols: [],
    locations: [],
  });
  const [form, setForm] = useState(blankForm);
  const [models, setModels] = useState([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => {
    const result = await providersList().catch(() => null);
    if (result?.ok) {
      setSnapshot(result);
      setModels(result.activeProvider?.models || []);
    }
  }, []);

  useEffect(() => {
    refresh();
    const unsubscribe = subscribe("providers:update", refresh);
    return () => unsubscribe?.();
  }, [refresh]);

  const protocols = snapshot.protocols || [];
  const locations = snapshot.locations || [];
  const currentProtocol = protocols.find((item) => item.id === form.protocol);

  useEffect(() => {
    if (!currentProtocol) return;
    setForm((previous) => {
      const knownModel = protocols.some((item) => item.defaultModel === previous.model);
      const knownUrl = Object.values(currentProtocol.defaultUrls || {}).includes(previous.baseUrl);
      return {
        ...previous,
        baseUrl: !previous.baseUrl || knownUrl
          ? (currentProtocol.defaultUrls?.[previous.location] || previous.baseUrl)
          : previous.baseUrl,
        model: !previous.model || knownModel ? currentProtocol.defaultModel : previous.model,
      };
    });
  }, [form.protocol, form.location, currentProtocol, protocols]);

  const patchForm = (patch) => setForm((previous) => ({ ...previous, ...patch }));

  const startNew = () => {
    setForm(blankForm());
    setModels([]);
    setError(null);
    setStatus(null);
  };

  const startEdit = (provider) => {
    setForm(formFromProvider(provider));
    setModels(provider.models || []);
    setError(null);
    setStatus(null);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const result = await providersSave(form);
      if (!result?.ok) throw new Error(result?.error || "Could not save provider");
      setForm(formFromProvider({ ...result.provider, apiKey: form.apiKey }));
      setStatus(`${result.provider.name} saved`);
      await refresh();
    } catch (saveError) {
      setError(saveError.message || "Could not save provider");
    } finally {
      setBusy(false);
    }
  };

  const clearSavedKey = async () => {
    const saved = snapshot.providers.find((item) => item.id === form.id);
    if (!saved?.hasApiKey) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const result = await providersSave({ ...form, apiKey: "", clearApiKey: true });
      if (!result?.ok) throw new Error(result?.error || "Could not clear API key");
      setStatus("Saved API key cleared");
      await refresh();
    } catch (clearError) {
      setError(clearError.message || "Could not clear API key");
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const selector = { ...form, apiKey: form.apiKey };
      const result = await providersTest(selector);
      if (!result?.ok) throw new Error(result?.error || "Connection test failed");
      const discovered = result.models || [];
      setModels(discovered);
      if (!form.model && discovered.length) patchForm({ model: discovered[0] });
      setStatus(`${discovered.length} model${discovered.length === 1 ? "" : "s"} discovered via ${result.source || "test"}`);
      await refresh();
    } catch (testError) {
      setError(testError.message || "Connection test failed");
    } finally {
      setBusy(false);
    }
  };

  const discoverModels = async () => {
    setBusy(true);
    setError(null);
    try {
      const selector = { ...form, apiKey: form.apiKey };
      const result = await providersModels(selector);
      if (!result?.ok) throw new Error(result?.error || "Model discovery failed");
      setModels(result.models || []);
      setStatus("Model list refreshed");
    } catch (discoverError) {
      setError(discoverError.message || "Model discovery failed");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (provider) => {
    if (!window.confirm(`Remove ${provider.name}?`)) return;
    setBusy(true);
    const result = await providersRemove(provider.id).catch(() => null);
    if (result?.ok && form.id === provider.id) startNew();
    setBusy(false);
    await refresh();
  };

  const activate = async (provider) => {
    setBusy(true);
    const result = await providersSelect(provider.id).catch(() => null);
    if (result && result.ok === false) setError(result.error || "Could not switch provider");
    else setStatus(`${provider.name} is now driving the AI Console`);
    setBusy(false);
    await refresh();
  };

  const keysNeedSecret = form.protocol !== "ollama";
  const savedProvider = snapshot.providers.find((item) => item.id === form.id);

  return (
    <div className="settings-group provider-settings">
      <GroupTitle icon={Cpu} hint="OpenCode stays available as the default backend">AI Console routing</GroupTitle>
      <Field label="Active provider" hint="Switch which backend receives AI Console messages" stacked>
        <select
          className="settings-text"
          aria-label="Active model provider"
          disabled={isRemote || busy}
          value={snapshot.activeId || "opencode"}
          onChange={(event) => providersSelect(event.target.value).then(refresh).catch(() => null)}
        >
          <option value="opencode">OpenCode · native tools</option>
          {(snapshot.providers || []).filter((item) => item.enabled !== false).map((provider) => (
            <option key={provider.id} value={provider.id}>
              {provider.name} · {provider.model}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Show reasoning" hint="Display reasoning traces from custom providers when available">
        <Switch
          checked={settings?.providers?.showReasoning !== false}
          disabled={isRemote}
          label="Show provider reasoning"
          onChange={(value) => onPatch?.({ providers: { showReasoning: value } })}
        />
      </Field>

      <GroupTitle icon={Server} hint="API keys stay in the Electron main process">Configured providers</GroupTitle>
      <div className="provider-cards">
        {(snapshot.providers || []).length === 0 && (
          <div className="provider-empty">
            No custom providers yet. Add an API, local server, or remote server below.
          </div>
        )}
        {(snapshot.providers || []).map((provider) => {
          const active = snapshot.activeId === provider.id;
          return (
            <div key={provider.id} className={`provider-card ${active ? "active" : ""}`}>
              <div className="provider-card-head">
                <span className="provider-card-name">{provider.name}</span>
                <span className={`provider-card-state ${active ? "good" : ""}`}>
                  {active ? "ACTIVE" : provider.enabled ? "READY" : "DISABLED"}
                </span>
              </div>
              <div className="provider-card-meta">
                {provider.location} · {provider.protocol} · {provider.model}
              </div>
              <div className="provider-card-url" title={provider.baseUrl}>{provider.baseUrl || "No endpoint"}</div>
              <div className="provider-card-actions">
                <button type="button" data-air-target disabled={isRemote || busy || active} onClick={() => activate(provider)}>
                  <Check size={12} /> Use
                </button>
                <button
                  type="button"
                  data-air-target
                  disabled={isRemote || busy}
                  onClick={() => providersTest(provider.id).then(refresh).catch(() => null)}
                >
                  <Radio size={12} /> Test
                </button>
                <button type="button" data-air-target disabled={isRemote || busy} onClick={() => startEdit(provider)}>
                  Edit
                </button>
                <button type="button" data-air-target disabled={isRemote || busy} onClick={() => remove(provider)}>
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <GroupTitle icon={Plus} hint={form.id ? "Editing saved provider" : "Add a new connection"}>
        {form.id ? "Edit provider" : "New provider"}
      </GroupTitle>
      <div className="provider-form">
        <Field label="Display name" hint="Shown in the AI Console provider picker" stacked>
          <input
            className="settings-text"
            aria-label="Provider display name"
            disabled={isRemote || busy}
            placeholder="Local Llama 3"
            value={form.name}
            onChange={(event) => patchForm({ name: event.target.value })}
          />
        </Field>
        <Field label="Protocol" hint="Match the API style exposed by your provider" stacked>
          <select
            className="settings-text"
            aria-label="Provider protocol"
            disabled={isRemote || busy}
            value={form.protocol}
            onChange={(event) => patchForm({ protocol: event.target.value })}
          >
            {protocols.map((protocol) => (
              <option key={protocol.id} value={protocol.id}>{protocol.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Server type" hint="Used for presets and labels; local and remote both run from this desktop" stacked>
          <select
            className="settings-text"
            aria-label="Provider server type"
            disabled={isRemote || busy}
            value={form.location}
            onChange={(event) => patchForm({ location: event.target.value })}
          >
            {locations.map((location) => (
              <option key={location.id} value={location.id}>{location.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Base URL" hint="HTTP(S) endpoint · /v1 is added for OpenAI-compatible APIs when missing" stacked>
          <input
            className="settings-text"
            aria-label="Provider base URL"
            disabled={isRemote || busy}
            placeholder="http://127.0.0.1:11434/v1"
            value={form.baseUrl}
            onChange={(event) => patchForm({ baseUrl: event.target.value })}
          />
        </Field>
        {keysNeedSecret && (
          <Field label="API key" hint={savedProvider?.hasApiKey ? "A key is saved · leave blank to keep it" : "Bearer token / x-api-key / x-goog-api-key"} stacked>
            <input
              className="settings-text"
              type="password"
              autoComplete="off"
              aria-label="Provider API key"
              disabled={isRemote || busy}
              placeholder={savedProvider?.hasApiKey ? "Saved · leave blank to keep" : "Paste API key"}
              value={form.apiKey}
              onChange={(event) => patchForm({ apiKey: event.target.value })}
            />
          </Field>
        )}
        <Field label="Model" hint="Type a model ID or choose one from discovery" stacked>
          <input
            className="settings-text"
            list="provider-model-options"
            aria-label="Provider model"
            disabled={isRemote || busy}
            placeholder={currentProtocol?.defaultModel || "model-id"}
            value={form.model}
            onChange={(event) => patchForm({ model: event.target.value })}
          />
          <datalist id="provider-model-options">
            {models.map((model) => <option key={model} value={model} />)}
          </datalist>
        </Field>
        <Field label="System prompt" hint="Optional standing instructions for this provider" stacked>
          <textarea
            className="settings-text hermes-prompt"
            rows={3}
            aria-label="Provider system prompt"
            disabled={isRemote || busy}
            placeholder="You are GOLIATH.."
            value={form.systemPrompt}
            onChange={(event) => patchForm({ systemPrompt: event.target.value })}
          />
        </Field>
        <Field label="Streaming" hint="Render tokens as the provider emits them">
          <Switch checked={form.stream} disabled={isRemote || busy} label="Stream provider responses" onChange={(value) => patchForm({ stream: value })} />
        </Field>
        <Field label="Enabled" hint="Disabled providers stay saved but cannot be selected">
          <Switch checked={form.enabled} disabled={isRemote || busy} label="Provider enabled" onChange={(value) => patchForm({ enabled: value })} />
        </Field>
        <Field label="Temperature" hint="Higher values increase response variety">
          <input
            className="settings-text settings-number"
            type="number"
            min={0}
            max={2}
            step={0.05}
            aria-label="Provider temperature"
            disabled={isRemote || busy}
            value={form.temperature}
            onChange={(event) => patchForm({ temperature: Number(event.target.value) })}
          />
        </Field>
        <Field label="Max tokens" hint="Upper bound for each response">
          <input
            className="settings-text settings-number"
            type="number"
            min={1}
            max={128000}
            step={128}
            aria-label="Provider max tokens"
            disabled={isRemote || busy}
            value={form.maxTokens}
            onChange={(event) => patchForm({ maxTokens: Number(event.target.value) })}
          />
        </Field>
        <Field label="Timeout" hint="Cancel a stalled provider request">
          <select
            className="settings-text settings-number"
            aria-label="Provider timeout"
            disabled={isRemote || busy}
            value={form.timeout}
            onChange={(event) => patchForm({ timeout: Number(event.target.value) })}
          >
            <option value={30000}>30 seconds</option>
            <option value={60000}>60 seconds</option>
            <option value={120000}>120 seconds</option>
            <option value={300000}>5 minutes</option>
            <option value={600000}>10 minutes</option>
          </select>
        </Field>

        <div className="provider-form-actions">
          <button type="button" data-air-target className="gmail-action primary" disabled={isRemote || busy} onClick={save}>
            {busy ? <Loader2 size={13} className="spin" /> : <Check size={13} />}
            Save provider
          </button>
          <button type="button" data-air-target className="gmail-action" disabled={isRemote || busy} onClick={test}>
            {busy ? <Loader2 size={13} className="spin" /> : <Radio size={13} />}
            Test connection
          </button>
          <button type="button" data-air-target className="gmail-action" disabled={isRemote || busy} onClick={discoverModels}>
            <RefreshCw size={13} /> Discover models
          </button>
          {form.id && (
            <button type="button" data-air-target className="gmail-action" disabled={isRemote || busy} onClick={startNew}>
              <Plus size={13} /> New
            </button>
          )}
          {form.id && savedProvider?.hasApiKey && keysNeedSecret && (
            <button
              type="button"
              data-air-target
              className="gmail-action danger"
              disabled={isRemote || busy}
              onClick={clearSavedKey}
            >
              <Trash2 size={13} /> Clear key
            </button>
          )}
        </div>
        {(status || error) && (
          <div className={`provider-status ${error ? "error" : "good"}`}>
            {error || status}
          </div>
        )}
      </div>

      <div className="settings-note">
        <Server size={14} />
        <span>
          Custom providers run directly from this desktop through the Electron main process. Use <strong>OpenAI-compatible</strong> for OpenAI, OpenRouter, Groq, Together, vLLM, llama.cpp, and Ollama's <code>/v1</code> API; <strong>Anthropic</strong>, <strong>Gemini</strong>, and <strong>Ollama native</strong> are also supported. Keys are stored in <code>goliath-providers.json</code> with restrictive permissions and are never returned to remote browsers. Remote sessions can view provider metadata but cannot add, edit, test, remove, or switch providers.
        </span>
      </div>
    </div>
  );
}
