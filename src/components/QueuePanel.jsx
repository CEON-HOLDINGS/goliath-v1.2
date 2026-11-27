import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  Clock,
  LayoutDashboard,
  List,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Square,
  Terminal,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import {
  isRemote,
  queueAdd,
  queueCancel,
  queueClearAll,
  queueClearCompleted,
  queueConfigure,
  queueList,
  queueMove,
  queuePause,
  queueRemove,
  queueRequeue,
  queueUpdate,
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

const PRIORITIES = [
  { value: 5, label: "P5 · Critical" },
  { value: 4, label: "P4 · High" },
  { value: 3, label: "P3 · Normal" },
  { value: 2, label: "P2 · Low" },
  { value: 1, label: "P1 · Background" },
];

const STATUS_ICON = {
  queued: Clock,
  running: Loader2,
  completed: Check,
  failed: X,
  cancelled: Square,
};

function blankItem() {
  return {
    id: "",
    name: "",
    description: "",
    action: "notify",
    priority: 3,
    maxAttempts: 2,
    workflowId: "",
    command: "",
    cwd: "",
    timeout: 10000,
    message: "GOLIATH queued notice",
    panel: "queue",
  };
}

function statusTone(status) {
  if (status === "completed") return "good";
  if (status === "failed") return "bad";
  if (status === "running") return "warn";
  return "idle";
}

function formatTime(value) {
  if (!value) return "--";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function actionSummary(item) {
  if (item.action === "notify") return item.message || "Notification";
  if (item.action === "command") return item.command || "Shell command";
  if (item.action === "workflow") return item.workflowName || item.workflowId || "Workflow";
  if (item.action === "panel") return PANEL_OPTIONS.find((entry) => entry.id === item.panel)?.label || item.panel;
  return item.action;
}

export function QueuePanel({ active = false }) {
  const [data, setData] = useState({ config: { paused: false, concurrency: 1, maxAttempts: 2 }, items: [], stats: {} });
  const [workflows, setWorkflows] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const [result, workflowResult] = await Promise.all([queueList(), workflowList()]);
      if (result?.items) setData(result);
      if (result?.error) setError(result.error);
      if (workflowResult?.workflows) setWorkflows(workflowResult.workflows);
    } catch (requestError) {
      setError(requestError.message || "Could not load task queue");
    }
  }, []);

  useEffect(() => {
    refresh();
    return subscribe("queue:update", (value) => {
      if (value?.items) setData(value);
    });
  }, [refresh]);

  useEffect(() => {
    if (active) refresh();
  }, [active, refresh]);

  const items = data.items || [];
  const stats = data.stats || {};
  const config = data.config || {};
  const selected = items.find((item) => item.id === selectedId) || items[0] || null;

  const runAction = async (handler, id, key) => {
    setBusy(key || id || "action");
    setError(null);
    try {
      const result = await handler(id);
      if (result && result.ok === false) setError(result.error || "Queue action failed");
      return result;
    } catch (requestError) {
      setError(requestError.message || "Queue action failed");
      return null;
    } finally {
      setBusy(null);
    }
  };

  const startEdit = (item) => {
    setSelectedId(item?.id || null);
    setDraft(structuredClone(item || { ...blankItem(), maxAttempts: config.maxAttempts || 2 }));
    setConfirmDeleteId(null);
    setError(null);
  };

  const saveDraft = async () => {
    if (!draft?.name?.trim()) {
      setError("Give the task a name first");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const result = draft.id ? await queueUpdate(draft) : await queueAdd(draft);
      if (result?.ok) {
        setDraft(null);
        setSelectedId(result.item?.id || draft.id || null);
        await refresh();
      } else {
        setError(result?.error || "Could not save task");
      }
    } catch (requestError) {
      setError(requestError.message || "Could not save task");
    } finally {
      setBusy(null);
    }
  };

  const deleteItem = async (id) => {
    if (!id) return;
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    await runAction(queueRemove, id, "delete");
    if (selectedId === id) setSelectedId(null);
  };

  const changeConfig = async (patch) => {
    setError(null);
    try {
      const result = await queueConfigure(patch);
      if (result && result.ok === false) setError(result.error || "Could not update queue");
    } catch (requestError) {
      setError(requestError.message || "Could not update queue");
    }
  };

  const updateDraft = (patch) => setDraft((current) => ({ ...current, ...patch }));

  return (
    <section className="workflow-panel queue-panel">
      <div className="workflow-toolbar">
        <div>
          <div className="eyebrow">AUTOMATION / QUEUE</div>
          <h2>Task Queue</h2>
        </div>
        <div className="workflow-toolbar-actions">
          <button type="button" data-air-target title="Refresh" onClick={refresh}><RefreshCw size={13} /></button>
          <button
            type="button"
            data-air-target
            title={config.paused ? "Resume queue" : "Pause queue"}
            disabled={isRemote || busy === "pause"}
            onClick={() => runAction(queuePause, !config.paused, "pause")}
          >
            {config.paused ? <Play size={13} /> : <Clock size={13} />}
            {config.paused ? "RESUME" : "PAUSE"}
          </button>
          <button
            type="button"
            data-air-target
            title="Clear completed and cancelled tasks"
            disabled={isRemote}
            onClick={() => runAction(queueClearCompleted, undefined, "clear-done")}
          >
            CLEAR DONE
          </button>
          <button
            type="button"
            data-air-target
            className="primary"
            disabled={isRemote}
            title={isRemote ? "Desktop only" : "Queue a task"}
            onClick={() => startEdit(null)}
          >
            {isRemote ? <List size={13} /> : <Plus size={13} />}
            {isRemote ? "DESKTOP ONLY" : "NEW"}
          </button>
        </div>
      </div>

      {error && <div className="workflow-error"><AlertTriangle size={12} /> {error}</div>}

      <div className="queue-stats">
        {[
          { key: "queued", label: "QUEUED", tone: "idle" },
          { key: "running", label: "RUNNING", tone: "warn" },
          { key: "completed", label: "COMPLETED", tone: "good" },
          { key: "failed", label: "FAILED", tone: "bad" },
        ].map((stat) => (
          <div key={stat.key} className={`queue-stat ${stat.tone}`}>
            <strong>{stats[stat.key] || 0}</strong>
            <span>{stat.label}</span>
          </div>
        ))}
      </div>

      <div className="workflow-body">
        <div className="workflow-list">
          <div className="workflow-list-label">TASKS · {items.length}</div>
          {items.map((item) => {
            const Icon = STATUS_ICON[item.status] || Clock;
            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                data-air-target
                className={`workflow-item queue-item status-${item.status} ${selected?.id === item.id ? "selected" : ""}`}
                onClick={() => {
                  setSelectedId(item.id);
                  setDraft(null);
                  setConfirmDeleteId(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelectedId(item.id);
                    setDraft(null);
                  }
                }}
              >
                <div className="workflow-item-head">
                  <span className={`workflow-dot ${statusTone(item.status)}`} />
                  <strong>{item.name}</strong>
                  <span className="queue-priority">P{item.priority}</span>
                </div>
                <p>{item.description || actionSummary(item)}</p>
                <div className="queue-item-meta">
                  <Icon size={10} className={item.status === "running" ? "spin" : ""} />
                  <span>{String(item.status).toUpperCase()}</span>
                  <span>·</span>
                  <span>TRY {item.attempts}/{item.maxAttempts}</span>
                </div>
                <div className="workflow-item-foot">
                  <span>{item.finishedAt ? formatTime(item.finishedAt) : item.startedAt ? `STARTED ${formatTime(item.startedAt)}` : "WAITING"}</span>
                  <div className="workflow-item-actions">
                    <button
                      type="button"
                      title="Move up"
                      disabled={isRemote || item.status !== "queued"}
                      onClick={(event) => { event.stopPropagation(); runAction(queueMove, { id: item.id, direction: -1 }, item.id); }}
                    >
                      <ArrowUp size={11} />
                    </button>
                    <button
                      type="button"
                      title="Move down"
                      disabled={isRemote || item.status !== "queued"}
                      onClick={(event) => { event.stopPropagation(); runAction(queueMove, { id: item.id, direction: 1 }, item.id); }}
                    >
                      <ArrowDown size={11} />
                    </button>
                    <button
                      type="button"
                      title="Edit"
                      disabled={isRemote || item.status === "running" || item.status === "completed"}
                      onClick={(event) => { event.stopPropagation(); startEdit(item); }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      title={item.status === "queued" || item.status === "running" ? "Cancel" : "Requeue"}
                      disabled={isRemote || busy === item.id}
                      onClick={(event) => {
                        event.stopPropagation();
                        const active = item.status === "queued" || item.status === "running";
                        runAction(active ? queueCancel : queueRequeue, item.id, item.id);
                      }}
                    >
                      {busy === item.id
                        ? <Loader2 size={11} className="spin" />
                        : item.status === "queued" || item.status === "running" ? <Square size={11} /> : <RotateCcw size={11} />}
                    </button>
                    <button
                      type="button"
                      title={confirmDeleteId === item.id ? "Confirm delete" : "Delete"}
                      className={confirmDeleteId === item.id ? "confirm" : ""}
                      disabled={isRemote}
                      onClick={(event) => { event.stopPropagation(); deleteItem(item.id); }}
                    >
                      {confirmDeleteId === item.id ? <X size={11} /> : <Trash2 size={11} />}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {!items.length && (
            <div className="workflow-empty">
              <List size={20} />
              <span>Queue is empty</span>
              <small>Add a task to line up notifications, commands, workflows, and panel focus.</small>
            </div>
          )}
        </div>

        <div className="workflow-detail">
          {draft ? (
            <>
              <div className="workflow-detail-head">
                <div>
                  <div className="eyebrow">TASK EDITOR</div>
                  <input
                    className="workflow-title-input"
                    aria-label="Task name"
                    placeholder="Task name"
                    value={draft.name}
                    onChange={(event) => updateDraft({ name: event.target.value })}
                  />
                </div>
                <div className="workflow-detail-actions">
                  <button type="button" onClick={() => setDraft(null)}><X size={13} /> CANCEL</button>
                  <button type="button" className="primary" disabled={busy === "save"} onClick={saveDraft}>
                    {busy === "save" ? <Loader2 size={13} className="spin" /> : <Save size={13} />} QUEUE
                  </button>
                </div>
              </div>

              <input
                className="workflow-description-input"
                aria-label="Task description"
                placeholder="Short description"
                value={draft.description || ""}
                onChange={(event) => updateDraft({ description: event.target.value })}
              />

              <div className="queue-editor-grid">
                <label className="cron-field">
                  <span>PRIORITY</span>
                  <select
                    aria-label="Task priority"
                    value={draft.priority}
                    onChange={(event) => updateDraft({ priority: Number(event.target.value) })}
                  >
                    {PRIORITIES.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
                  </select>
                </label>
                <label className="cron-field">
                  <span>MAX ATTEMPTS</span>
                  <select
                    aria-label="Task max attempts"
                    value={draft.maxAttempts}
                    onChange={(event) => updateDraft({ maxAttempts: Number(event.target.value) })}
                  >
                    {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
              </div>

              <div className="workflow-section-label">ACTION</div>
              <div className="cron-action-config">
                <select
                  aria-label="Task action"
                  value={draft.action}
                  onChange={(event) => updateDraft({ action: event.target.value })}
                >
                  {ACTIONS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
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
                      placeholder="echo GOLIATH queued task"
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
                    value={draft.panel || "queue"}
                    onChange={(event) => updateDraft({ panel: event.target.value })}
                  >
                    {PANEL_OPTIONS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                  </select>
                )}
              </div>
            </>
          ) : selected ? (
            <>
              <div className="workflow-detail-head">
                <div>
                  <div className="eyebrow">TASK DETAIL</div>
                  <h3>{selected.name}</h3>
                  {selected.description && <p>{selected.description}</p>}
                </div>
                <div className="workflow-detail-actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={isRemote || busy === selected.id}
                    onClick={() => runAction(
                      selected.status === "queued" || selected.status === "running" ? queueCancel : queueRequeue,
                      selected.id,
                      selected.id
                    )}
                  >
                    {busy === selected.id
                      ? <Loader2 size={13} className="spin" />
                      : selected.status === "queued" || selected.status === "running" ? <Square size={13} /> : <RotateCcw size={13} />}
                    {selected.status === "queued" || selected.status === "running" ? "CANCEL" : "REQUEUE"}
                  </button>
                  <button
                    type="button"
                    disabled={isRemote || selected.status === "running" || selected.status === "completed"}
                    onClick={() => startEdit(selected)}
                  >
                    <Pencil size={13} /> EDIT
                  </button>
                  <button
                    type="button"
                    disabled={isRemote}
                    onClick={() => deleteItem(selected.id)}
                  >
                    <Trash2 size={13} /> DELETE
                  </button>
                </div>
              </div>

              <div className="queue-control-card">
                <label>
                  <span>CONCURRENCY</span>
                  <select
                    aria-label="Queue concurrency"
                    value={config.concurrency || 1}
                    disabled={isRemote}
                    onChange={(event) => changeConfig({ concurrency: Number(event.target.value) })}
                  >
                    {[1, 2, 3, 4].map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                <label>
                  <span>DEFAULT ATTEMPTS</span>
                  <select
                    aria-label="Queue default attempts"
                    value={config.maxAttempts || 2}
                    disabled={isRemote}
                    onChange={(event) => changeConfig({ maxAttempts: Number(event.target.value) })}
                  >
                    {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                <div className={`queue-state ${config.paused ? "paused" : "active"}`}>
                  {config.paused ? "QUEUE PAUSED" : "QUEUE ACTIVE"}
                </div>
              </div>

              <div className="cron-timing-card">
                <div>
                  <span className="eyebrow">STATUS</span>
                  <strong>{String(selected.status).toUpperCase()}</strong>
                  <code>P{selected.priority} · {ACTIONS.find((entry) => entry.id === selected.action)?.label || selected.action}</code>
                </div>
                <div>
                  <span className="eyebrow">ATTEMPTS</span>
                  <strong>{selected.attempts} / {selected.maxAttempts}</strong>
                  <code>{selected.error ? "Retry or failure recorded" : "No error recorded"}</code>
                </div>
                <div>
                  <span className="eyebrow">TIMING</span>
                  <strong>{formatTime(selected.startedAt)} → {formatTime(selected.finishedAt)}</strong>
                  <code>Created {formatTime(selected.createdAt)}</code>
                </div>
              </div>

              <div className="workflow-section-label">ACTION</div>
              <div className="cron-action-summary">
                <span className="workflow-step-icon">
                  {React.createElement(ACTIONS.find((entry) => entry.id === selected.action)?.icon || Bell, { size: 12 })}
                </span>
                <div>
                  <strong>{ACTIONS.find((entry) => entry.id === selected.action)?.label || selected.action}</strong>
                  <code>{actionSummary(selected)}</code>
                </div>
              </div>

              {(selected.output || selected.error) && (
                <>
                  <div className="workflow-section-label">OUTPUT</div>
                  <pre className={`queue-output ${selected.status === "failed" ? "bad" : ""}`}>{selected.error || selected.output}</pre>
                </>
              )}

              {items.length > 0 && (
                <>
                  <div className="workflow-section-label workflow-history-label">
                    QUEUE CONTROLS
                    <button
                      type="button"
                      disabled={isRemote}
                      onClick={() => runAction(queueClearAll, undefined, "clear-all")}
                    >
                      <Trash2 size={11} /> CLEAR ALL
                    </button>
                  </div>
                  <div className="queue-note">
                    Higher priority tasks run first. Use the arrows on queued tasks to change their order within the same priority.
                  </div>
                </>
              )}
            </>
          ) : (
            <div className="workflow-placeholder">
              <List size={26} />
              <strong>Select a task</strong>
              <span>Queue a new task or select an existing one to see its status.</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
