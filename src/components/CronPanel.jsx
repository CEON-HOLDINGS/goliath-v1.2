import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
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
  cronClearHistory,
  cronList,
  cronPreview,
  cronRemove,
  cronRun,
  cronSave,
  cronToggle,
  isRemote,
  subscribe,
  workflowList,
} from "../api.js";

const ACTIONS = [
  { id: "notify", label: "Notification", icon: Bell },
  { id: "command", label: "Shell command", icon: Terminal },
  { id: "workflow", label: "Workflow", icon: Workflow },
  { id: "panel", label: "Focus panel", icon: LayoutDashboard },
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

const PRESETS = [
  { label: "EVERY MIN", value: "* * * * *" },
  { label: "EVERY 5 MIN", value: "*/5 * * * *" },
  { label: "HOURLY", value: "0 * * * *" },
  { label: "DAILY 09:00", value: "0 9 * * *" },
  { label: "WEEKDAYS 09:00", value: "0 9 * * 1-5" },
];

const STATUS_ICON = {
  completed: Check,
  failed: X,
  running: Loader2,
  pending: Clock,
  stopped: Square,
  skipped: X,
};

function blankJob() {
  return {
    id: "",
    name: "",
    description: "",
    expression: "0 * * * *",
    enabled: true,
    action: "notify",
    workflowId: "",
    command: "",
    cwd: "",
    timeout: 10000,
    message: "GOLIATH scheduled notice",
    panel: "cron",
  };
}

function formatTime(value) {
  if (!value) return "--";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatShort(value) {
  if (!value) return "--";
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusTone(value) {
  if (value === "completed") return "good";
  if (value === "failed") return "bad";
  if (value === "running") return "warn";
  return "idle";
}

function ActionIcon({ action }) {
  const found = ACTIONS.find((item) => item.id === action);
  const Icon = found?.icon || Bell;
  return <Icon size={12} />;
}

function actionSummary(job) {
  if (job.action === "notify") return job.message || "Notification";
  if (job.action === "command") return job.command || "Shell command";
  if (job.action === "workflow") return job.workflowName || job.workflowId || "Workflow";
  if (job.action === "panel") return PANEL_OPTIONS.find((item) => item.id === job.panel)?.label || job.panel;
  return job.action;
}

function RunResult({ run }) {
  const Icon = STATUS_ICON[run.status] || Clock;
  return (
    <div className={`workflow-step-result ${statusTone(run.status)}`}>
      <span className="workflow-step-icon"><Icon size={12} className={run.status === "running" ? "spin" : ""} /></span>
      <div className="workflow-step-copy">
        <div className="workflow-step-name">
          <span>{run.trigger === "manual" ? "Manual run" : "Scheduled run"}</span>
          <span className="workflow-step-status">{String(run.status || "pending").toUpperCase()}</span>
        </div>
        <code className="workflow-step-output">{run.output || run.error || "—"}</code>
      </div>
    </div>
  );
}

export function CronPanel({ active = false }) {
  const [data, setData] = useState({ jobs: [], runs: [] });
  const [workflows, setWorkflows] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const [result, workflowResult] = await Promise.all([cronList(), workflowList()]);
      if (result?.jobs) setData(result);
      if (result?.error) setError(result.error);
      if (workflowResult?.workflows) setWorkflows(workflowResult.workflows);
    } catch (requestError) {
      setError(requestError.message || "Could not load cron schedules");
    }
  }, []);

  useEffect(() => {
    refresh();
    return subscribe("cron:update", (value) => {
      if (value?.jobs) setData(value);
    });
  }, [refresh]);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  useEffect(() => {
    let alive = true;
    if (!draft?.expression) {
      setPreview(null);
      return () => { alive = false; };
    }
    const timer = setTimeout(() => {
      cronPreview(draft.expression).then((result) => {
        if (alive) setPreview(result);
      }).catch((requestError) => {
        if (alive) setPreview({ ok: false, error: requestError.message || "Invalid expression" });
      });
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [draft?.expression]);

  const jobs = data.jobs || [];
  const runs = data.runs || [];
  const selected = jobs.find((item) => item.id === selectedId) || jobs[0] || null;
  const selectedRun = useMemo(
    () => runs.find((item) => item.id === selectedRunId)
      || runs.find((item) => item.jobId === selected?.id)
      || null,
    [runs, selectedRunId, selected?.id]
  );
  const runningIds = useMemo(
    () => new Set(runs.filter((run) => run.status === "running").map((run) => run.jobId)),
    [runs]
  );

  const runAction = async (handler, id, key) => {
    setBusy(key || id);
    setError(null);
    try {
      const result = await handler(id);
      if (result && result.ok === false) setError(result.error || "Cron action failed");
      return result;
    } catch (requestError) {
      setError(requestError.message || "Cron action failed");
      return null;
    } finally {
      setBusy(null);
    }
  };

  const startEdit = (job) => {
    setSelectedId(job?.id || null);
    setSelectedRunId(null);
    setConfirmDeleteId(null);
    setDraft(structuredClone(job || blankJob()));
    setPreview(null);
    setError(null);
  };

  const saveDraft = async () => {
    if (!draft?.name?.trim()) {
      setError("Give the schedule a name first");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const result = await cronSave(draft);
      if (result?.ok) {
        setDraft(null);
        setSelectedId(result.job?.id || draft.id);
        await refresh();
      } else {
        setError(result?.error || "Could not save schedule");
      }
    } catch (requestError) {
      setError(requestError.message || "Could not save schedule");
    } finally {
      setBusy(null);
    }
  };

  const deleteJob = async (id) => {
    if (!id) return;
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    await runAction(cronRemove, id, "delete");
    if (selectedId === id) {
      setSelectedId(null);
      setDraft(null);
    }
  };

  const toggleJob = async (job) => {
    if (isRemote) return;
    setBusy(job.id);
    setError(null);
    try {
      const result = await cronToggle(job.id, !job.enabled);
      if (result && result.ok === false) setError(result.error || "Could not update schedule");
    } catch (requestError) {
      setError(requestError.message || "Could not update schedule");
    } finally {
      setBusy(null);
    }
  };

  const updateDraft = (patch) => setDraft((current) => ({ ...current, ...patch }));

  return (
    <section className="workflow-panel cron-panel">
      <div className="workflow-toolbar">
        <div>
          <div className="eyebrow">AUTOMATION / CRON</div>
          <h2>Cron Console</h2>
        </div>
        <div className="workflow-toolbar-actions">
          <button type="button" data-air-target title="Refresh" onClick={refresh}><RefreshCw size={13} /></button>
          <button
            type="button"
            data-air-target
            className="primary"
            disabled={isRemote}
            title={isRemote ? "Desktop only" : "New schedule"}
            onClick={() => startEdit(null)}
          >
            {isRemote ? <Clock size={13} /> : <Plus size={13} />}
            {isRemote ? "DESKTOP ONLY" : "NEW"}
          </button>
        </div>
      </div>

      {error && <div className="workflow-error"><AlertTriangle size={12} /> {error}</div>}

      <div className="workflow-body">
        <div className="workflow-list">
          <div className="workflow-list-label">SCHEDULES · {jobs.length}</div>
          {jobs.map((job) => {
            const running = runningIds.has(job.id);
            return (
              <div
                key={job.id}
                role="button"
                tabIndex={0}
                data-air-target
                className={`workflow-item ${selected?.id === job.id ? "selected" : ""} ${job.enabled ? "" : "disabled"}`}
                onClick={() => {
                  setSelectedId(job.id);
                  setSelectedRunId(null);
                  setDraft(null);
                  setConfirmDeleteId(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelectedId(job.id);
                    setDraft(null);
                  }
                }}
              >
                <div className="workflow-item-head">
                  <span className={`workflow-dot ${running ? "running" : job.enabled && job.valid ? "ready" : "off"}`} />
                  <strong>{job.name}</strong>
                  {running && <span className="workflow-running-tag">RUNNING</span>}
                </div>
                <p>{job.description || job.descriptionLabel}</p>
                <div className="cron-job-schedule">
                  <code>{job.expression}</code>
                  <span>{job.descriptionLabel}</span>
                </div>
                <div className="workflow-item-foot">
                  <span>{job.enabled ? `NEXT ${formatShort(job.nextRunAt)}` : "PAUSED"}</span>
                  <div className="workflow-item-actions">
                    <button
                      type="button"
                      title="Edit"
                      disabled={isRemote}
                      onClick={(event) => { event.stopPropagation(); startEdit(job); }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      title={job.enabled ? "Disable" : "Enable"}
                      disabled={isRemote || busy === job.id}
                      onClick={(event) => { event.stopPropagation(); toggleJob(job); }}
                    >
                      {busy === job.id ? <Loader2 size={11} className="spin" /> : job.enabled ? <Clock size={11} /> : <Play size={11} />}
                    </button>
                    <button
                      type="button"
                      title="Run now"
                      disabled={isRemote || running || busy === job.id}
                      onClick={(event) => { event.stopPropagation(); runAction(cronRun, job.id, job.id); }}
                    >
                      <Play size={11} />
                    </button>
                    <button
                      type="button"
                      title={confirmDeleteId === job.id ? "Confirm delete" : "Delete"}
                      className={confirmDeleteId === job.id ? "confirm" : ""}
                      disabled={isRemote}
                      onClick={(event) => { event.stopPropagation(); deleteJob(job.id); }}
                    >
                      {confirmDeleteId === job.id ? <X size={11} /> : <Trash2 size={11} />}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {!jobs.length && (
            <div className="workflow-empty">
              <Clock size={20} />
              <span>No schedules yet</span>
              <small>Create a cron job to automate notifications, commands, workflows, and panel focus.</small>
            </div>
          )}
        </div>

        <div className="workflow-detail">
          {draft ? (
            <>
              <div className="workflow-detail-head">
                <div>
                  <div className="eyebrow">SCHEDULE EDITOR</div>
                  <input
                    className="workflow-title-input"
                    aria-label="Schedule name"
                    placeholder="Schedule name"
                    value={draft.name}
                    onChange={(event) => updateDraft({ name: event.target.value })}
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
                aria-label="Schedule description"
                placeholder="Short description"
                value={draft.description || ""}
                onChange={(event) => updateDraft({ description: event.target.value })}
              />

              <div className="workflow-section-label">TIMING</div>
              <div className="cron-editor-grid">
                <label className="cron-field">
                  <span>CRON EXPRESSION</span>
                  <input
                    aria-label="Cron expression"
                    placeholder="*/5 * * * *"
                    value={draft.expression}
                    onChange={(event) => updateDraft({ expression: event.target.value })}
                  />
                </label>
                <label className="cron-field cron-enabled-field">
                  <span>ENABLED</span>
                  <input
                    type="checkbox"
                    aria-label="Schedule enabled"
                    checked={Boolean(draft.enabled)}
                    onChange={(event) => updateDraft({ enabled: event.target.checked })}
                  />
                </label>
              </div>

              <div className="cron-presets">
                {PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset.value}
                    className={draft.expression === preset.value ? "active" : ""}
                    onClick={() => updateDraft({ expression: preset.value })}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className={`cron-preview ${preview?.valid ? "valid" : preview?.error ? "invalid" : ""}`}>
                <strong>{preview?.description || "Validating schedule…"}</strong>
                {preview?.error && <span><AlertTriangle size={11} /> {preview.error}</span>}
                {preview?.nextRuns?.length > 0 && (
                  <div className="cron-next-list">
                    {preview.nextRuns.map((timestamp) => (
                      <span key={timestamp}><Clock size={10} /> {formatShort(timestamp)}</span>
                    ))}
                  </div>
                )}
              </div>

              <div className="workflow-section-label">ACTION</div>
              <div className="cron-action-config">
                <select
                  aria-label="Schedule action"
                  value={draft.action}
                  onChange={(event) => updateDraft({ action: event.target.value })}
                >
                  {ACTIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
                {draft.action === "notify" && (
                  <input
                    aria-label="Notification message"
                    placeholder="Notification message"
                    value={draft.message || ""}
                    onChange={(event) => updateDraft({ message: event.target.value })}
                  />
                )}
                {draft.action === "command" && (
                  <>
                    <input
                      aria-label="Shell command"
                      placeholder="echo GOLIATH scheduled task"
                      value={draft.command || ""}
                      onChange={(event) => updateDraft({ command: event.target.value })}
                    />
                    <div className="cron-action-inline">
                      <input
                        aria-label="Working directory"
                        placeholder="Working directory (optional)"
                        value={draft.cwd || ""}
                        onChange={(event) => updateDraft({ cwd: event.target.value })}
                      />
                      <input
                        aria-label="Command timeout"
                        type="number"
                        min="500"
                        max="120000"
                        step="500"
                        value={draft.timeout}
                        onChange={(event) => updateDraft({ timeout: Number(event.target.value) })}
                      />
                    </div>
                  </>
                )}
                {draft.action === "workflow" && (
                  <select
                    aria-label="Workflow to trigger"
                    value={draft.workflowId || ""}
                    onChange={(event) => updateDraft({ workflowId: event.target.value })}
                  >
                    <option value="">Select a workflow…</option>
                    {workflows.map((workflow) => (
                      <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
                    ))}
                  </select>
                )}
                {draft.action === "panel" && (
                  <select
                    aria-label="Panel to focus"
                    value={draft.panel || "cron"}
                    onChange={(event) => updateDraft({ panel: event.target.value })}
                  >
                    {PANEL_OPTIONS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                )}
              </div>
            </>
          ) : selected ? (
            <>
              <div className="workflow-detail-head">
                <div>
                  <div className="eyebrow">SCHEDULE DETAIL</div>
                  <h3>{selected.name}</h3>
                  {selected.description && <p>{selected.description}</p>}
                </div>
                <div className="workflow-detail-actions">
                  <button
                    type="button"
                    disabled={isRemote || busy === selected.id}
                    onClick={() => toggleJob(selected)}
                  >
                    {selected.enabled ? <Clock size={13} /> : <Play size={13} />}
                    {selected.enabled ? "PAUSE" : "ENABLE"}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={isRemote || runningIds.has(selected.id) || busy === selected.id}
                    onClick={() => runAction(cronRun, selected.id, selected.id)}
                  >
                    {busy === selected.id ? <Loader2 size={13} className="spin" /> : <Play size={13} />} RUN NOW
                  </button>
                  <button type="button" disabled={isRemote} onClick={() => startEdit(selected)}>
                    <Pencil size={13} /> EDIT
                  </button>
                </div>
              </div>

              <div className="cron-timing-card">
                <div>
                  <span className="eyebrow">SCHEDULE</span>
                  <code>{selected.expression}</code>
                  <strong>{selected.descriptionLabel}</strong>
                </div>
                <div>
                  <span className="eyebrow">NEXT RUNS</span>
                  <div className="cron-next-list">
                    {selected.nextRuns?.slice(0, 3).map((timestamp) => (
                      <span key={timestamp}><Clock size={10} /> {formatShort(timestamp)}</span>
                    ))}
                    {!selected.nextRuns?.length && <span>{selected.enabled ? "Calculating…" : "Paused"}</span>}
                  </div>
                </div>
                <div>
                  <span className="eyebrow">LAST RUN</span>
                  <strong>{selected.lastRunAt ? `${formatTime(selected.lastRunAt)} · ${String(selected.lastStatus || "").toUpperCase()}` : "--"}</strong>
                </div>
              </div>

              <div className="workflow-section-label">ACTION</div>
              <div className="cron-action-summary">
                <span className="workflow-step-icon"><ActionIcon action={selected.action} /></span>
                <div>
                  <strong>{ACTIONS.find((item) => item.id === selected.action)?.label || selected.action}</strong>
                  <code>{actionSummary(selected)}</code>
                </div>
              </div>

              {selectedRun && (
                <>
                  <div className="workflow-section-label">
                    LAST RUN · {String(selectedRun.status || "pending").toUpperCase()} · {formatTime(selectedRun.startedAt)}
                  </div>
                  <div className="workflow-steps"><RunResult run={selectedRun} /></div>
                </>
              )}

              {runs.length > 0 && (
                <>
                  <div className="workflow-section-label workflow-history-label">
                    HISTORY
                    <button
                      type="button"
                      disabled={isRemote}
                      onClick={() => runAction(cronClearHistory, undefined, "clear-history")}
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
                        <small>{run.trigger === "manual" ? "MANUAL" : "SCHED"} · {statusTone(run.status).toUpperCase()}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          ) : (
            <div className="workflow-placeholder">
              <Clock size={26} />
              <strong>Select a schedule</strong>
              <span>Run a cron job now or create a new one to get started.</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
