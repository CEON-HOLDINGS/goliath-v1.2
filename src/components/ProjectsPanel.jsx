import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  FolderOpen,
  Pencil,
  Play,
  PlugZap,
  Plus,
  RefreshCw,
  Save,
  Server,
  TerminalSquare,
  Trash2,
  Unplug,
  Workflow,
  X,
} from "lucide-react";
import {
  activateSkill,
  connectMcpServer,
  disconnectMcpServer,
  getAgentSkills,
  getMcpStatus,
  installGoliathMcp,
  isRemote,
  listMcpServers,
  openLocalPath,
  pickFolder,
  saveProjects,
  subscribe,
  workflowList,
  workflowRun,
} from "../api.js";
import { normalizeProjectsSettings } from "../settings.js";

function newId() {
  return `project_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function nameFromPath(value) {
  return String(value || "").split(/[\\/]/).filter(Boolean).pop() || "";
}

function timeLabel(value) {
  if (!value) return "--";
  return new Date(value).toLocaleString([], { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function mcpTone(status) {
  if (status === "connected") return "good";
  if (status === "failed" || status === "needs_auth") return "bad";
  if (status === "pending") return "warn";
  return "idle";
}

function statusLabel(status) {
  if (typeof status === "string") return status.replaceAll("_", " ").toUpperCase();
  if (status?.status) return statusLabel(status.status);
  return "UNKNOWN";
}

function blankEditor() {
  return { id: "", name: "", path: "", notes: "", workflowId: "" };
}

const PATH_PLACEHOLDER =
  typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "")
    ? "C:\\Users\\you\\projects\\app"
    : "/home/you/projects/app";

export function ProjectsPanel({ active, settings, onOpenTerminal, onPatchSettings, onToast }) {
  const canEdit = !isRemote;
  const canUseFiles = canEdit && settings?.permissions?.localFiles !== false;
  const canUseTools = canEdit && settings?.permissions?.agentTools !== false;
  const canUseTerminal = canUseFiles && settings?.terminal?.enabled !== false;
  const projects = useMemo(
    () => normalizeProjectsSettings(settings?.projects).items,
    [settings?.projects]
  );
  const [editor, setEditor] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [workflows, setWorkflows] = useState([]);
  const [runs, setRuns] = useState([]);
  const [skills, setSkills] = useState([]);
  const [mcpServers, setMcpServers] = useState([]);
  const [mcpStatus, setMcpStatus] = useState({ running: false, enabled: true, toolCount: 0 });
  const [busy, setBusy] = useState("");

  const refresh = useCallback(async () => {
    const results = await Promise.allSettled([
      workflowList(),
      getAgentSkills(),
      listMcpServers(),
      getMcpStatus(),
    ]);
    const [wf, skillResult, mcpResult, statusResult] = results.map((result) =>
      result.status === "fulfilled" ? result.value : null
    );
    if (wf?.ok) {
      setWorkflows(wf.workflows || []);
      setRuns(wf.runs || []);
    }
    if (skillResult?.ok) setSkills(skillResult.skills || []);
    if (mcpResult?.ok) setMcpServers(mcpResult.servers || []);
    if (statusResult?.ok) setMcpStatus(statusResult);
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    refresh();
    const unsubscribers = [
      subscribe("workflow:update", (payload) => {
        if (payload?.workflows) setWorkflows(payload.workflows);
        if (payload?.runs) setRuns(payload.runs);
      }),
      subscribe("agent:action", (payload) => {
        if (payload?.type === "skill") onToast?.(`SKILL ACTIVATED · ${payload.id}`);
      }),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  }, [active, refresh, onToast]);

  const setBusyAction = async (key, promise) => {
    setBusy(key);
    try {
      return await promise;
    } finally {
      setBusy("");
    }
  };

  const handlePickFolder = async () => {
    if (!canUseFiles) {
      onToast?.("LOCAL FOLDER ACCESS IS DISABLED", "error");
      return;
    }
    const result = await setBusyAction("pick", pickFolder());
    if (!result?.ok) {
      if (!result?.canceled) onToast?.(result?.error || "FOLDER SELECTION FAILED", "error");
      return;
    }
    setEditor({
      ...blankEditor(),
      path: result.path,
      name: nameFromPath(result.path),
    });
  };

  const handleSave = async (event) => {
    event.preventDefault();
    if (!canUseFiles) {
      onToast?.("LOCAL FOLDER ACCESS IS DISABLED", "error");
      return;
    }
    if (!editor?.path?.trim()) {
      onToast?.("PROJECT PATH IS REQUIRED", "error");
      return;
    }
    const entry = {
      id: editor.id || newId(),
      name: editor.name.trim() || nameFromPath(editor.path) || "Untitled project",
      path: editor.path.trim(),
      notes: editor.notes.trim(),
      workflowId: editor.workflowId,
      createdAt: projects.find((item) => item.id === editor.id)?.createdAt || Date.now(),
      lastOpenedAt: projects.find((item) => item.id === editor.id)?.lastOpenedAt || null,
    };
    const next = editor.id
      ? projects.map((item) => (item.id === editor.id ? entry : item))
      : [entry, ...projects];
    const result = await setBusyAction("save", saveProjects(next));
    if (result?.ok === false) {
      onToast?.(result.error || "COULD NOT SAVE PROJECT", "error");
      return;
    }
    setEditor(null);
    onToast?.(`PROJECT SAVED · ${entry.name.toUpperCase()}`);
  };

  const handleRemove = async (id) => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    const result = await setBusyAction("remove", saveProjects(projects.filter((item) => item.id !== id)));
    setConfirmId(null);
    if (result?.ok === false) onToast?.(result.error || "COULD NOT REMOVE PROJECT", "error");
    else onToast?.("PROJECT REMOVED");
  };

  const handleOpen = async (project) => {
    if (!canUseFiles) {
      onToast?.("LOCAL FOLDER ACCESS IS DISABLED", "error");
      return;
    }
    const result = await setBusyAction(`open:${project.id}`, openLocalPath({ id: project.id }));
    if (!result?.ok) {
      onToast?.(result.error || "COULD NOT OPEN FOLDER", "error");
      return;
    }
    await saveProjects(projects.map((item) =>
      item.id === project.id ? { ...item, lastOpenedAt: Date.now() } : item
    ));
    onToast?.(`OPENED · ${project.name.toUpperCase()}`);
  };

  const handleTerminal = (project) => {
    if (!canUseTerminal) {
      onToast?.(canUseFiles ? "TERMINAL ACCESS IS DISABLED" : "LOCAL FOLDER ACCESS IS DISABLED", "error");
      return;
    }
    onOpenTerminal?.(project.path);
    onToast?.(`TERMINAL · ${project.name.toUpperCase()}`);
  };

  const handleWorkflowRun = async (project) => {
    const result = await setBusyAction(`run:${project.id}`, workflowRun(project.workflowId));
    if (!result?.ok) {
      onToast?.(result.error || "WORKFLOW RUN FAILED", "error");
      return;
    }
    onToast?.(`WORKFLOW STARTED · ${project.name.toUpperCase()}`);
    refresh();
  };

  const handleSkillActivate = async (skill) => {
    if (!canUseTools) {
      onToast?.("AGENT TOOL ACCESS IS DISABLED", "error");
      return;
    }
    const result = await setBusyAction(`skill:${skill.id}`, activateSkill(skill.id));
    if (!result?.ok) {
      onToast?.(result.error || "SKILL ACTIVATION FAILED", "error");
      return;
    }
    onToast?.(`SKILL LOADED · ${skill.name.toUpperCase()}`);
  };

  const handleMcpConnect = async (server, connect) => {
    if (!canUseTools) {
      onToast?.("AGENT TOOL ACCESS IS DISABLED", "error");
      return;
    }
    const result = await setBusyAction(
      `mcp:${server.name}`,
      connect ? connectMcpServer(server.name) : disconnectMcpServer(server.name)
    );
    if (!result?.ok) {
      onToast?.(result.error || "MCP ACTION FAILED", "error");
      return;
    }
    onToast?.(`${connect ? "CONNECTED" : "DISCONNECTED"} · ${server.name.toUpperCase()}`);
    refresh();
  };

  const handleInstallMcp = async () => {
    if (!canUseTools) {
      onToast?.("AGENT TOOL ACCESS IS DISABLED", "error");
      return;
    }
    const result = await setBusyAction("mcp-install", installGoliathMcp());
    if (!result?.ok && !result?.skipped) {
      onToast?.(result.error || "GOLIATH MCP SETUP FAILED", "error");
      return;
    }
    onToast?.(result?.skipped ? "GOLIATH MCP IS DISABLED" : "GOLIATH TOOLS REGISTERED WITH OPENCODE");
    refresh();
  };

  const handleToggleMcp = (enabled) => {
    if (!canUseTools) return;
    onPatchSettings?.({ agentTools: { goliathMcp: { enabled } } });
    onToast?.(enabled ? "GOLIATH TOOL ACCESS ENABLED" : "GOLIATH TOOL ACCESS DISABLED");
  };

  const workflowName = (id) => workflows.find((workflow) => workflow.id === id)?.name || "Unlinked";
  const projectRun = (project) => runs.find((run) => run.workflowId === project.workflowId);

  return (
    <section className="projects-panel panel" data-air-target>
      <div className="workflow-toolbar">
        <div>
          <div className="eyebrow">LOCAL WORKSPACE / LAUNCHER</div>
          <h2><FolderOpen size={15} /> Projects</h2>
        </div>
        <div className="workflow-toolbar-actions">
          {!canEdit && <span className="projects-readonly">READ ONLY</span>}
          {canEdit && (
            <button type="button" onClick={handlePickFolder} disabled={!canUseFiles || Boolean(busy)}>
              <Plus size={12} /> ADD FOLDER
            </button>
          )}
          <button type="button" onClick={refresh} disabled={Boolean(busy)}>
            <RefreshCw size={12} className={busy ? "spin" : ""} /> REFRESH
          </button>
        </div>
      </div>

      <div className="projects-body">
        <div className="projects-main">
          {editor && canEdit && (
            <form className="project-editor" onSubmit={handleSave}>
              <div className="project-editor-head">
                <strong>{editor.id ? "EDIT PROJECT" : "NEW PROJECT"}</strong>
                <button type="button" onClick={() => setEditor(null)} aria-label="Cancel editing">
                  <X size={13} />
                </button>
              </div>
              <label>
                NAME
                <input
                  value={editor.name}
                  onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                  maxLength={80}
                  placeholder="Project name"
                />
              </label>
              <label>
                LOCAL PATH
                <input
                  value={editor.path}
                  onChange={(event) => setEditor({ ...editor, path: event.target.value })}
                  maxLength={1000}
                  placeholder={PATH_PLACEHOLDER}
                  required
                />
              </label>
              <label>
                NOTES
                <textarea
                  value={editor.notes}
                  onChange={(event) => setEditor({ ...editor, notes: event.target.value })}
                  maxLength={2000}
                  rows={2}
                  placeholder="Quick context for this project"
                />
              </label>
              <label>
                LINKED WORKFLOW
                <select
                  value={editor.workflowId}
                  onChange={(event) => setEditor({ ...editor, workflowId: event.target.value })}
                >
                  <option value="">None</option>
                  {workflows.map((workflow) => (
                    <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
                  ))}
                </select>
              </label>
              <div className="project-editor-actions">
                <button type="submit" className="primary" disabled={Boolean(busy)}>
                  <Save size={12} /> SAVE
                </button>
              </div>
            </form>
          )}

          {projects.length === 0 && !editor && (
            <div className="projects-empty">
              <FolderOpen size={24} />
              <strong>NO PINNED PROJECTS</strong>
              <span>Add a local folder to launch it from the command deck.</span>
            </div>
          )}

          <div className="project-list">
            {projects.map((project) => {
              const run = projectRun(project);
              return (
                <article className="project-card" key={project.id}>
                  <div className="project-card-head">
                    <span className="project-icon"><FolderOpen size={15} /></span>
                    <div className="project-card-title">
                      <strong>{project.name}</strong>
                      <span title={project.path}>{project.path}</span>
                    </div>
                    <span className={`project-status ${run?.status || "ready"}`}>
                      <span className="pulse-dot good" />
                      {run ? statusLabel(run.status) : "READY"}
                    </span>
                  </div>
                  {project.notes && <p className="project-notes">{project.notes}</p>}
                  <div className="project-meta">
                    <span><Workflow size={11} /> {workflowName(project.workflowId)}</span>
                    <span>OPENED {timeLabel(project.lastOpenedAt)}</span>
                  </div>
                  <div className="project-card-actions">
                    <button type="button" disabled={!canUseFiles || Boolean(busy)} onClick={() => handleOpen(project)}>
                      <FolderOpen size={12} /> EXPLORER
                    </button>
                    <button type="button" disabled={!canUseTerminal || Boolean(busy)} onClick={() => handleTerminal(project)}>
                      <TerminalSquare size={12} /> TERMINAL
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit || !project.workflowId || Boolean(busy)}
                      onClick={() => handleWorkflowRun(project)}
                    >
                      <Play size={12} /> RUN
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit || Boolean(busy)}
                      onClick={() => setEditor({ ...project })}
                      aria-label={`Edit ${project.name}`}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className={confirmId === project.id ? "danger confirm" : "danger"}
                      disabled={!canEdit || Boolean(busy)}
                      onClick={() => handleRemove(project.id)}
                      aria-label={`Remove ${project.name}`}
                    >
                      {confirmId === project.id ? <Check size={12} /> : <Trash2 size={12} />}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        <aside className="projects-tools">
          <div className="projects-tools-section">
            <div className="projects-tools-head">
              <div>
                <div className="eyebrow">OPENCODE / SKILLS</div>
                <strong>Skill Library</strong>
              </div>
              <button type="button" onClick={refresh} disabled={Boolean(busy)} aria-label="Refresh skills">
                <RefreshCw size={12} />
              </button>
            </div>
            {skills.length === 0 ? (
              <p className="projects-tools-empty">No skills discovered in this workspace.</p>
            ) : (
              <div className="skill-list">
                {skills.map((skill) => (
                  <div className="skill-item" key={skill.id}>
                    <div>
                      <strong>{skill.name || skill.id}</strong>
                      {skill.description && <span>{skill.description}</span>}
                    </div>
                    <button
                      type="button"
                      disabled={!canUseTools || Boolean(busy)}
                      onClick={() => handleSkillActivate(skill)}
                      title="Activate in the AI Console session"
                    >
                      LOAD
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="projects-tools-section">
            <div className="projects-tools-head">
              <div>
                <div className="eyebrow">OPENCODE / MCP</div>
                <strong>Tool Servers</strong>
              </div>
              <button type="button" onClick={handleInstallMcp} disabled={!canUseTools || Boolean(busy)}>
                <PlugZap size={12} /> INSTALL GOLIATH
              </button>
            </div>
            <label className="projects-toggle">
              <input
                type="checkbox"
                checked={mcpStatus.enabled !== false}
                disabled={!canUseTools || Boolean(busy)}
                onChange={(event) => handleToggleMcp(event.target.checked)}
              />
              Expose GOLIATH tools to OpenCode
            </label>
            <div className="mcp-status-line">
              <span className={`pulse-dot ${mcpStatus.running ? "good" : "idle"}`} />
              LOCAL SERVER {mcpStatus.running ? `ONLINE · ${mcpStatus.toolCount || 0} TOOLS` : "OFFLINE"}
            </div>
            {mcpServers.length === 0 ? (
              <p className="projects-tools-empty">No MCP servers configured.</p>
            ) : (
              <div className="mcp-list">
                {mcpServers.map((server) => {
                  const connected = server.status?.status === "connected";
                  return (
                    <div className="mcp-item" key={server.name}>
                      <div className="mcp-item-copy">
                        <strong><Server size={11} /> {server.title || server.name}</strong>
                        <span className={`mcp-state ${mcpTone(server.status?.status || server.status)}`}>
                          {statusLabel(server.status)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={!canUseTools || Boolean(busy)}
                        onClick={() => handleMcpConnect(server, !connected)}
                      >
                        {connected ? <Unplug size={12} /> : <PlugZap size={12} />}
                        {connected ? "STOP" : "START"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {!canEdit && (
              <p className="projects-tools-note"><AlertTriangle size={11} /> Remote sessions can view tool status but cannot connect or activate skills.</p>
            )}
            {canEdit && (!canUseFiles || !canUseTools) && (
              <p className="projects-tools-note"><AlertTriangle size={11} /> Some actions are disabled by Settings → Permissions.</p>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
