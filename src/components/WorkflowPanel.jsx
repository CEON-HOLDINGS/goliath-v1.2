import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  Clock,
  LayoutDashboard,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Square,
  Terminal,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import {
  isRemote,
  subscribe,
  workflowClearHistory,
  workflowList,
  workflowRemove,
  workflowRun,
  workflowSave,
  workflowStop,
} from "../api.js";

const STEP_TYPES = [
  { id: "notify", label: "Notification", icon: Bell },
  { id: "command", label: "Shell command", icon: Terminal },
  { id: "panel", label: "Focus panel", icon: LayoutDashboard },
  { id: "delay", label: "Delay", icon: Clock },
];

const PANEL_OPTIONS = [
  { id: "chat", label: "AI Console" },
  { id: "terminal", label: "Terminal" },
  { id: "workflow", label: "Workflows" },
  { id: "cron", label: "Cron" },
  { id: "queue", label: "Queue" },
  { id: "hermes", label: "Hermes Agent" },
  { id: "telegram", label: "Telegram Bridge" },
  { id: "neural", label: "Neural Core" },
  { id: "vitals", label: "System Vitals" },
  { id: "gesture", label: "Gesture Dock" },
];

const STATUS_ICON = {
  completed: Check,
  failed: X,
  running: Loader2,
  pending: Clock,
  stopped: Square,
  skipped: X,
};

function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function blankStep(type = "notify") {
  const base = { id: newId("step"), type, label: "", duration: 500, command: "", cwd: "", timeout: 10000, message: "", panel: "chat" };
  const labels = { notify: "Notify", command: "Run command", panel: "Focus panel", delay: "Wait" };
  return { ...base, label: labels[type], message: type === "notify" ? "GOLIATH workflow step" : "" };
}

function blankWorkflow() {
  return { id: "", name: "", description: "", enabled: true, steps: [blankStep()] };
}

function formatTime(value) {
  if (!value) return "--";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function statusText(value) {
  return String(value || "pending").toUpperCase();
}

function statusTone(value) {
  if (value === "completed") return "good";
  if (value === "failed") return "bad";
  if (value === "running") return "warn";
  return "idle";
}

function StepIcon({ type }) {
  const found = STEP_TYPES.find((item) => item.id === type);
  const Icon = found?.icon || Bell;
  return <Icon size={12} />;
}

function StepResult({ step }) {
  const Icon = STATUS_ICON[step.status] || Clock;
  const output = step.output || step.error;
  return (
    <div className={`workflow-step-result ${statusTone(step.status)}`}>
      <span className="workflow-step-icon"><Icon size={12} className={step.status === "running" ? "spin" : ""} /></span>
      <div className="workflow-step-copy">
        <div className="workflow-step-name">
          <span>{step.label || step.type}</span>
          <span className="workflow-step-status">{statusText(step.status)}</span>
        </div>
        {output && <pre className="workflow-step-output">{output}</pre>}
      </div>
    </div>
  );
}

function StepEditor({ step, index, onChange, onRemove, onMove, canMoveUp, canMoveDown, disabled }) {
  const update = (patch) => onChange(index, { ...step, ...patch });
  return (
    <div className="workflow-step-editor">
      <div className="workflow-step-editor-head">
        <span className="workflow-step-index">{String(index + 1).padStart(2, "0")}</span>
        <select
          aria-label={`Step ${index + 1} type`}
          value={step.type}
          disabled={disabled}
          onChange={(event) => {
            const type = event.target.value;
            const fresh = blankStep(type);
            onChange(index, { ...fresh, id: step.id, label: step.label || fresh.label });
          }}
        >
          {STEP_TYPES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <div className="workflow-step-controls">
          <button type="button" title="Move up" disabled={disabled || !canMoveUp} onClick={() => onMove(index, -1)}><ArrowUp size={12} /></button>
          <button type="button" title="Move down" disabled={disabled || !canMoveDown} onClick={() => onMove(index, 1)}><ArrowDown size={12} /></button>
          <button type="button" title="Remove step" disabled={disabled} onClick={() => onRemove(index)}><Trash2 size={12} /></button>
        </div>
      </div>
      <input
        aria-label={`Step ${index + 1} label`}
        placeholder="Step label"
        value={step.label || ""}
        disabled={disabled}
        onChange={(event) => update({ label: event.target.value })}
      />
      {step.type === "notify" && (
        <input
          aria-label={`Step ${index + 1} message`}
          placeholder="Notification message"
          value={step.message || ""}
          disabled={disabled}
          onChange={(event) => update({ message: event.target.value })}
        />
      )}
      {step.type === "command" && (
        <>
          <input
            aria-label={`Step ${index + 1} command`}
            placeholder="echo GOLIATH online"
            value={step.command || ""}
            disabled={disabled}
            onChange={(event) => update({ command: event.target.value })}
          />
          <div className="workflow-step-inline">
            <input
              aria-label={`Step ${index + 1} working directory`}
              placeholder="Working directory (optional)"
              value={step.cwd || ""}
              disabled={disabled}
              onChange={(event) => update({ cwd: event.target.value })}
            />
            <input
              aria-label={`Step ${index + 1} timeout`}
              type="number"
              min="500"
              max="120000"
              step="500"
              value={step.timeout}
              disabled={disabled}
              onChange={(event) => update({ timeout: Number(event.target.value) })}
            />
          </div>
        </>
      )}
      {step.type === "delay" && (
        <input
          aria-label={`Step ${index + 1} duration`}
          type="number"
          min="50"
          max="60000"
          step="50"
          value={step.duration}
          disabled={disabled}
          onChange={(event) => update({ duration: Number(event.target.value) })}
        />
      )}
      {step.type === "panel" && (
        <select
          aria-label={`Step ${index + 1} panel`}
          value={step.panel || "chat"}
          disabled={disabled}
          onChange={(event) => update({ panel: event.target.value })}
        >
          {PANEL_OPTIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      )}
    </div>
  );
}

export function WorkflowPanel({ active = false }) {
  const [data, setData] = useState({ workflows: [], runs: [] });
  const [selectedId, setSelectedId] = useState(null);
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const result = await workflowList();
      if (result?.ok) setData(result);
      if (result?.error) setError(result.error);
    } catch (requestError) {
      setError(requestError.message || "Could not load workflows");
    }
  }, []);

  useEffect(() => {
    refresh();
    return subscribe("workflow:update", (value) => {
      if (value?.workflows) setData(value);
    });
  }, [refresh]);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  const workflows = data.workflows || [];
  const runs = data.runs || [];
  const selected = workflows.find((item) => item.id === selectedId) || workflows[0] || null;
  const selectedRun = useMemo(
    () => runs.find((item) => item.id === selectedRunId)
      || runs.find((item) => item.workflowId === selected?.id)
      || null,
    [runs, selectedRunId, selected?.id]
  );
  const runningIds = useMemo(
    () => new Set(runs.filter((run) => run.status === "running").map((run) => run.workflowId)),
    [runs]
  );

  const runAction = async (handler, id, label) => {
    setBusy(label || id);
    setError(null);
    try {
      const result = await handler(id);
      if (result && result.ok === false) setError(result.error || "Workflow action failed");
      return result;
    } catch (requestError) {
      setError(requestError.message || "Workflow action failed");
      return null;
    } finally {
      setBusy(null);
    }
  };

  const startEdit = (workflow) => {
    setSelectedId(workflow?.id || null);
    setSelectedRunId(null);
    setConfirmDeleteId(null);
    setDraft(structuredClone(workflow || blankWorkflow()));
    setError(null);
  };

  const saveDraft = async () => {
    if (!draft?.name?.trim()) {
      setError("Give the workflow a name first");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const result = await workflowSave(draft);
      if (result?.ok) {
        setDraft(null);
        setSelectedId(result.workflow?.id || draft.id);
        await refresh();
      } else {
        setError(result?.error || "Could not save workflow");
      }
    } catch (requestError) {
      setError(requestError.message || "Could not save workflow");
    } finally {
      setBusy(null);
    }
  };

  const deleteWorkflow = async (id) => {
    if (!id) return;
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    await runAction(workflowRemove, id, "delete");
    if (selectedId === id) {
      setSelectedId(null);
      setDraft(null);
    }
  };

  const updateDraftStep = (index, step) => {
    setDraft((current) => ({
      ...current,
      steps: current.steps.map((item, itemIndex) => (itemIndex === index ? step : item)),
    }));
  };

  const moveDraftStep = (index, direction) => {
    setDraft((current) => {
      const steps = [...current.steps];
      const target = index + direction;
      if (target < 0 || target >= steps.length) return current;
      [steps[index], steps[target]] = [steps[target], steps[index]];
      return { ...current, steps };
    });
  };

  const shownSteps = draft ? draft.steps : selectedRun?.steps || selected?.steps || [];

  return (
    <section className="workflow-panel">
      <div className="workflow-toolbar">
        <div>
          <div className="eyebrow">AUTOMATION / WORKFLOWS</div>
          <h2>Workflow Console</h2>
        </div>
        <div className="workflow-toolbar-actions">
          <button type="button" data-air-target title="Refresh" onClick={refresh}><RefreshCw size={13} /></button>
          <button
            type="button"
            data-air-target
            className="primary"
            disabled={isRemote}
            title={isRemote ? "Desktop only" : "New workflow"}
            onClick={() => startEdit(null)}
          >
            {isRemote ? <Workflow size={13} /> : <Plus size={13} />}
            {isRemote ? "DESKTOP ONLY" : "NEW"}
          </button>
        </div>
      </div>

      {error && <div className="workflow-error"><AlertTriangle size={12} /> {error}</div>}

      <div className="workflow-body">
        <div className="workflow-list">
          <div className="workflow-list-label">WORKFLOWS · {workflows.length}</div>
          {workflows.map((workflow) => {
            const running = runningIds.has(workflow.id);
            return (
              <div
                key={workflow.id}
                role="button"
                tabIndex={0}
                data-air-target
                className={`workflow-item ${selected?.id === workflow.id ? "selected" : ""} ${workflow.enabled ? "" : "disabled"}`}
                onClick={() => {
                  setSelectedId(workflow.id);
                  setSelectedRunId(null);
                  setDraft(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelectedId(workflow.id);
                    setDraft(null);
                  }
                }}
              >
                <div className="workflow-item-head">
                  <span className={`workflow-dot ${running ? "running" : workflow.enabled ? "ready" : "off"}`} />
                  <strong>{workflow.name}</strong>
                  {running && <span className="workflow-running-tag">RUNNING</span>}
                </div>
                {workflow.description && <p>{workflow.description}</p>}
                <div className="workflow-item-foot">
                  <span>{(workflow.steps || []).length} STEPS</span>
                  <div className="workflow-item-actions">
                    <button
                      type="button"
                      title="Edit"
                      disabled={isRemote}
                      onClick={(event) => { event.stopPropagation(); startEdit(workflow); }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      title={running ? "Stop" : "Run"}
                      disabled={isRemote || busy === workflow.id}
                      onClick={(event) => {
                        event.stopPropagation();
                        runAction(running ? workflowStop : workflowRun, workflow.id, workflow.id);
                      }}
                    >
                      {busy === workflow.id
                        ? <Loader2 size={11} className="spin" />
                        : running ? <Square size={11} /> : <Play size={11} />}
                    </button>
                    <button
                      type="button"
                      title={confirmDeleteId === workflow.id ? "Confirm delete" : "Delete"}
                      className={confirmDeleteId === workflow.id ? "confirm" : ""}
                      disabled={isRemote}
                      onClick={(event) => { event.stopPropagation(); deleteWorkflow(workflow.id); }}
                    >
                      {confirmDeleteId === workflow.id ? <X size={11} /> : <Trash2 size={11} />}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {!workflows.length && (
            <div className="workflow-empty">
              <Workflow size={20} />
              <span>No workflows yet</span>
              <small>Create one to automate commands, focus panels, and notifications.</small>
            </div>
          )}
        </div>

        <div className="workflow-detail">
          {draft ? (
            <>
              <div className="workflow-detail-head">
                <div>
                  <div className="eyebrow">WORKFLOW EDITOR</div>
                  <input
                    className="workflow-title-input"
                    aria-label="Workflow name"
                    placeholder="Workflow name"
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </div>
                <div className="workflow-detail-actions">
                  <button type="button" onClick={() => setDraft(null)}><X size={13} /> CANCEL</button>
                  <button type="button" className="primary" disabled={busy === "save"} onClick={saveDraft}>
                    {busy === "save" ? <Loader2 size={13} className="spin" /> : <Save size={13} />} SAVE
                  </button>
                </div>
              </div>
              <input
                className="workflow-description-input"
                aria-label="Workflow description"
                placeholder="Short description"
                value={draft.description || ""}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
              <div className="workflow-section-label">STEPS · {draft.steps.length}</div>
              <div className="workflow-steps">
                {draft.steps.map((step, index) => (
                  <StepEditor
                    key={step.id}
                    step={step}
                    index={index}
                    onChange={updateDraftStep}
                    onRemove={(stepIndex) => setDraft((current) => ({ ...current, steps: current.steps.filter((_, i) => i !== stepIndex) }))}
                    onMove={moveDraftStep}
                    canMoveUp={index > 0}
                    canMoveDown={index < draft.steps.length - 1}
                    disabled={false}
                  />
                ))}
              </div>
              <div className="workflow-add-step">
                {STEP_TYPES.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => setDraft((current) => ({ ...current, steps: [...current.steps, blankStep(item.id)] }))}
                  >
                    <item.icon size={12} /> {item.label.toUpperCase()}
                  </button>
                ))}
              </div>
            </>
          ) : selected ? (
            <>
              <div className="workflow-detail-head">
                <div>
                  <div className="eyebrow">WORKFLOW DETAIL</div>
                  <h3>{selected.name}</h3>
                  {selected.description && <p>{selected.description}</p>}
                </div>
                <div className="workflow-detail-actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={isRemote || busy === selected.id}
                    onClick={() => runAction(runningIds.has(selected.id) ? workflowStop : workflowRun, selected.id, selected.id)}
                  >
                    {busy === selected.id
                      ? <Loader2 size={13} className="spin" />
                      : runningIds.has(selected.id) ? <Square size={13} /> : <Play size={13} />}
                    {runningIds.has(selected.id) ? "STOP" : "RUN"}
                  </button>
                </div>
              </div>

              <div className="workflow-section-label">
                {selectedRun ? `LAST RUN · ${statusText(selectedRun.status)} · ${formatTime(selectedRun.startedAt)}` : "CONFIGURED STEPS"}
              </div>
              <div className="workflow-steps">
                {shownSteps.map((step, index) => (
                  <div key={step.id || index} className="workflow-step-config">
                    <span className="workflow-step-icon"><StepIcon type={step.type} /></span>
                    <div className="workflow-step-copy">
                      <div className="workflow-step-name">
                        <span>{step.label || step.type}</span>
                        <span className="workflow-step-type">{step.type}</span>
                      </div>
                      <code>
                        {step.type === "notify" && step.message}
                        {step.type === "command" && step.command}
                        {step.type === "delay" && `${step.duration} ms`}
                        {step.type === "panel" && PANEL_OPTIONS.find((item) => item.id === step.panel)?.label}
                      </code>
                    </div>
                  </div>
                ))}
              </div>

              {selectedRun && (
                <>
                  <div className="workflow-section-label">RUN RESULT</div>
                  <div className="workflow-steps">
                    {(selectedRun.steps || []).map((step) => <StepResult key={step.id} step={step} />)}
                  </div>
                </>
              )}

              {runs.length > 0 && (
                <>
                  <div className="workflow-section-label workflow-history-label">
                    HISTORY
                    <button
                      type="button"
                      disabled={isRemote}
                      onClick={() => runAction(workflowClearHistory, undefined, "clear-history")}
                    >
                      <Trash2 size={11} /> CLEAR
                    </button>
                  </div>
                  <div className="workflow-history">
                    {runs.slice(0, 8).map((run) => (
                      <button
                        type="button"
                        key={run.id}
                        className={run.id === selectedRun?.id ? "selected" : ""}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        <span className={`workflow-history-dot ${statusTone(run.status)}`} />
                        <span>{run.name}</span>
                        <small>{statusText(run.status)} · {formatTime(run.startedAt)}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          ) : (
            <div className="workflow-placeholder">
              <Workflow size={26} />
              <strong>Select a workflow</strong>
              <span>Run an automation or create a new one to get started.</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
