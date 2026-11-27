import React, { useId } from "react";
import { Activity, AlertTriangle, Cpu, Globe2, MemoryStick, Monitor, Network, RefreshCw, Thermometer, Waves } from "lucide-react";
import { checkDomains, isRemote } from "../api.js";
import { displayTemp, normalizeDomainSettings, normalizeTempAlerts, tempSymbol } from "../settings.js";

function Sparkline({ data = [], color = "#38e8ff", max = 100, height = 34, warning, critical }) {
  const width = 200;
  const values = data.length ? data : [0, 0];
  const yFor = (value) => height - (Math.min(Math.max(value || 0, 0), max) / max) * (height - 4) - 2;
  const points = values
    .map((value, index) => {
      const x = (index / Math.max(values.length - 1, 1)) * width;
      return `${x.toFixed(1)},${yFor(value).toFixed(1)}`;
    })
    .join(" ");
  const area = `0,${height} ${points} ${width},${height}`;
  const gradientId = useId().replace(/:/g, "");

  return (
    <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`spark-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#spark-${gradientId})`} />
      {warning != null && warning <= max && (
        <line x1="0" x2={width} y1={yFor(warning)} y2={yFor(warning)} stroke="#f6b73c" strokeWidth="1" strokeDasharray="4 4" opacity="0.65" vectorEffect="non-scaling-stroke" />
      )}
      {critical != null && critical <= max && (
        <line x1="0" x2={width} y1={yFor(critical)} y2={yFor(critical)} stroke="#ff4d5e" strokeWidth="1" strokeDasharray="2 4" opacity="0.7" vectorEffect="non-scaling-stroke" />
      )}
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Gauge({ value, max = 100, color, label, unit, icon: Icon, history, foot, accents, severity, warning, critical, decimals = 0 }) {
  const gradientId = useId().replace(/:/g, "");
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const ratio = value == null || !Number.isFinite(value) ? 0 : Math.min(Math.max(value / max, 0), 1);
  const display = value == null || !Number.isFinite(value) ? "--" : value.toFixed(decimals);

  const ticks = Array.from({ length: 36 }, (_, index) => {
    const angle = (index / 36) * Math.PI * 2 - Math.PI / 2;
    const inner = 64;
    const outer = index % 3 === 0 ? 69 : 67;
    return (
      <line
        key={index}
        x1={70 + Math.cos(angle) * inner}
        y1={70 + Math.sin(angle) * inner}
        x2={70 + Math.cos(angle) * outer}
        y2={70 + Math.sin(angle) * outer}
        stroke={index / 36 <= ratio ? color : "rgba(120,160,200,0.18)"}
        strokeWidth={index % 3 === 0 ? 1.5 : 1}
        opacity={index / 36 <= ratio ? 0.75 : 1}
      />
    );
  });

  return (
    <div className={`vital-card ${severity || ""}`} data-air-target>
      <div className="vital-head">
        <span className="vital-icon" style={{ color }}>
          <Icon size={15} strokeWidth={1.8} />
        </span>
        <span className="vital-label">{label}</span>
        {severity && (
          <span className={`thermal-badge ${severity}`} title={`Temperature ${severity}`}>
            <AlertTriangle size={9} /> {severity === "critical" ? "CRIT" : "WARN"}
          </span>
        )}
        <span className="vital-accents">{accents}</span>
      </div>

      <div className="gauge-wrap">
        <svg viewBox="0 0 140 140" className="gauge-svg" aria-hidden="true">
          <defs>
            <linearGradient id={`gauge-${gradientId}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.55" />
              <stop offset="100%" stopColor={color} />
            </linearGradient>
          </defs>
          {ticks}
          <circle cx="70" cy="70" r={radius} className="gauge-track" />
          <circle
            cx="70"
            cy="70"
            r={radius}
            className="gauge-progress"
            stroke={`url(#gauge-${gradientId})`}
            strokeDasharray={`${circumference * ratio} ${circumference}`}
            style={{ filter: `drop-shadow(0 0 6px ${color}66)` }}
          />
        </svg>
        <div className="gauge-center">
          <div className="gauge-value" style={{ color }}>
            {display}
            <small>{unit}</small>
          </div>
        </div>
      </div>

      <div className="vital-spark">
        <Sparkline data={history} color={color} max={max} warning={warning} critical={critical} />
      </div>
      <div className="vital-foot">{foot}</div>
    </div>
  );
}

function formatBytes(bytes) {
  if (!bytes || !Number.isFinite(bytes)) return "--";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function formatSpeed(bytesPerSecond) {
  if (bytesPerSecond == null || !Number.isFinite(bytesPerSecond)) return "--";
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  let value = bytesPerSecond;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function DomainTile({ snapshot }) {
  const statuses = snapshot?.statuses || [];
  const up = statuses.filter((status) => status.state === "up").length;
  const down = statuses.filter((status) => status.state === "down").length;
  const checkedAt = snapshot?.checkedAt;
  return (
    <div className="vital-card domain-tile" data-air-target>
      <div className="vital-head">
        <span className="vital-icon" style={{ color: "#2dd4bf" }}>
          <Globe2 size={15} strokeWidth={1.8} />
        </span>
        <span className="vital-label">DOMAINS</span>
        <span className="vital-accents">{up} UP · {down} DOWN</span>
        <button
          type="button"
          className="domain-refresh"
          title={isRemote ? "Desktop only" : "Check domains now"}
          aria-label="Check domains now"
          data-air-target
          disabled={isRemote}
          onClick={() => checkDomains().catch(() => {})}
        >
          <RefreshCw size={12} />
        </button>
      </div>
      <div className="domain-list">
        {statuses.length === 0 && (
          <div className="domain-empty">No domains configured. Add them in Settings → Telemetry.</div>
        )}
        {statuses.map((status) => (
          <div className="domain-row" key={status.url} title={status.error || status.url}>
            <span className={`pulse-dot ${status.state === "up" ? "good" : status.state === "down" ? "bad" : "warn"}`} />
            <span className="domain-host">{status.host}</span>
            <span className={`domain-state ${status.state}`}>
              {status.state === "up"
                ? `${status.latencyMs ?? "--"} ms`
                : status.state === "down"
                  ? (status.error || "DOWN")
                  : "CHECKING"}
            </span>
          </div>
        ))}
      </div>
      <div className="vital-foot">
        {checkedAt ? `checked ${new Date(checkedAt).toLocaleTimeString()}` : "awaiting first check"}
      </div>
    </div>
  );
}

function formatUptime(seconds) {
  if (!Number.isFinite(seconds)) return "--";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${days}d ${hours}h ${minutes}m`;
}

export function VitalsPanel({ stats, history, settings, alertLevels = {}, domainStatus }) {
  const cpu = stats?.cpu || {};
  const gpu = stats?.gpu || {};
  const ram = stats?.ram || {};
  const system = stats?.system || {};
  const unit = settings?.telemetry?.temperatureUnit || "C";
  const symbol = tempSymbol(unit);
  const visible = settings?.telemetry || {};
  const refresh = (settings?.telemetry?.refreshInterval || 2000) / 1000;
  const alertConfig = normalizeTempAlerts(visible.tempAlerts);
  const cpuSeverity = alertLevels.cpu || null;
  const gpuSeverity = alertLevels.gpu || null;
  const alertColor = (severity, normal) => (
    severity === "critical" ? "#ff4d5e" : severity === "warning" ? "#f6b73c" : normal
  );
  const tempHistory = (values) => (values || []).map((value) => displayTemp(value, unit) ?? 0);
  const sensorFoot = cpu.maxTemp != null
    ? `peak ${displayTemp(cpu.maxTemp, unit)}${symbol}`
    : cpu.tempSource
      ? `sensor · ${cpu.tempSource}`
      : "sensor via system";
  const cpuTempFoot = `${sensorFoot} · warn ${displayTemp(alertConfig.cpu.warning, unit)}${symbol}`;
  const gpuTempFoot = `${gpu.fan != null ? `fan ${Math.round(gpu.fan)}%` : gpu.source || "gpu sensor"} · warn ${displayTemp(alertConfig.gpu.warning, unit)}${symbol}`;
  const memUsedGB = ram.used ? (ram.used / 1024 ** 3).toFixed(1) : "--";
  const memTotalGB = ram.total ? (ram.total / 1024 ** 3).toFixed(1) : "--";

  const network = stats?.network || {};
  const networkHistory = (values) => (values || []).map((value) => (
    Number.isFinite(value) ? value / 1024 ** 2 : 0
  ));
  const speedScale = (values) => {
    const peak = Math.max(0, ...(values || []).filter((value) => Number.isFinite(value)));
    return Math.max(0.5, Math.ceil((peak / 1024 ** 2) * 10) / 10);
  };
  const rxHistory = networkHistory(history.networkRx);
  const txHistory = networkHistory(history.networkTx);
  const rxMB = Number.isFinite(network.rxSec) ? network.rxSec / 1024 ** 2 : null;
  const txMB = Number.isFinite(network.txSec) ? network.txSec / 1024 ** 2 : null;
  const gaugeCount =
    (visible.showCpuTemp !== false ? 1 : 0) +
    (visible.showCpuLoad !== false ? 1 : 0) +
    (visible.showGpu !== false ? 2 : 0) +
    (visible.showRam !== false ? 1 : 0) +
    (visible.showNetwork !== false ? 2 : 0);
  const domainConfig = normalizeDomainSettings(visible.domains);
  const showDomains = visible.showDomains !== false && domainConfig.enabled;

  return (
    <section className={`vitals-panel panel ${gaugeCount > 4 ? "dense" : ""}`} data-air-target>
      <div className="panel-header">
        <div>
          <div className="eyebrow">TELEMETRY / LIVE</div>
          <h2>System Vitals</h2>
        </div>
        <div className="panel-header-tag">
          <span className="pulse-dot" /> {refresh.toFixed(1)}s REFRESH
        </div>
      </div>

      <div className="gauge-grid">
        {visible.showCpuTemp !== false && (
          <Gauge
            label="CPU TEMP"
            icon={Thermometer}
            value={displayTemp(cpu.temp, unit)}
            max={unit === "F" ? 212 : 100}
            unit={symbol}
            color={alertColor(cpuSeverity, "#38e8ff")}
            severity={cpuSeverity}
            warning={displayTemp(alertConfig.cpu.warning, unit)}
            critical={displayTemp(alertConfig.cpu.critical, unit)}
            history={tempHistory(history.cpuTemp)}
            foot={cpuTempFoot}
            accents={`${cpu.cores ?? "--"} cores`}
          />
        )}
        {visible.showCpuLoad !== false && (
          <Gauge
            label="CPU LOAD"
            icon={Activity}
            value={cpu.usage}
            max={100}
            unit="%"
            color="#fb923c"
            history={history.cpuLoad}
            foot={`${cpu.cores ?? "--"} cores · all threads`}
            accents="LOAD"
          />
        )}
        {visible.showGpu !== false && (
          <>
            <Gauge
              label="GPU TEMP"
              icon={Waves}
              value={displayTemp(gpu.temp, unit)}
              max={unit === "F" ? 212 : 100}
              unit={symbol}
              color={alertColor(gpuSeverity, "#a78bfa")}
              severity={gpuSeverity}
              warning={displayTemp(alertConfig.gpu.warning, unit)}
              critical={displayTemp(alertConfig.gpu.critical, unit)}
              history={tempHistory(history.gpuTemp)}
              foot={gpuTempFoot}
              accents={gpu.source === "nvidia-smi" ? "nvidia-smi" : ""}
            />
            <Gauge
              label="GPU LOAD"
              icon={Monitor}
              value={gpu.utilization}
              max={100}
              unit="%"
              color="#f472b6"
              history={history.gpuLoad}
              foot={`${Math.round(gpu.memUsedMB || 0)} / ${Math.round(gpu.memTotalMB || 0)} MB`}
              accents={gpu.powerDraw != null ? `${Math.round(gpu.powerDraw)}W` : ""}
            />
          </>
        )}
        {visible.showRam !== false && (
          <Gauge
            label="MEMORY"
            icon={MemoryStick}
            value={ram.percent}
            max={100}
            unit="%"
            color="#34d399"
            history={history.ram}
            foot={`${memUsedGB} / ${memTotalGB} GB`}
            accents="RAM"
          />
        )}
        {visible.showNetwork !== false && (
          <>
            <Gauge
              label="NET DOWN"
              icon={Network}
              value={rxMB}
              max={speedScale(history.networkRx)}
              unit="MB/s"
              decimals={1}
              color="#22d3ee"
              history={rxHistory}
              foot={`${formatSpeed(network.rxSec)} · total ${formatBytes(network.rxTotal)}`}
              accents="RX"
            />
            <Gauge
              label="NET UP"
              icon={Network}
              value={txMB}
              max={speedScale(history.networkTx)}
              unit="MB/s"
              decimals={1}
              color="#818cf8"
              history={txHistory}
              foot={`${formatSpeed(network.txSec)} · ${network.adapter || "adapter"}`}
              accents="TX"
            />
          </>
        )}
        {showDomains && <DomainTile snapshot={domainStatus} />}
      </div>

      {gaugeCount === 0 && !showDomains && (
        <div className="vitals-empty">No metrics selected. Enable them in Settings → Telemetry.</div>
      )}

      <div className="system-strip">
        <div className="strip-row">
          <Cpu size={14} />
          <span className="strip-key">CPU</span>
          <span className="strip-value" title={cpu.model}>
            {cpu.model || "--"}
          </span>
          <span className="strip-extra">{cpu.usage != null ? `${Math.round(cpu.usage)}% load` : ""}</span>
        </div>
        <div className="strip-row">
          <Monitor size={14} />
          <span className="strip-key">GPU</span>
          <span className="strip-value" title={gpu.name}>
            {gpu.name || "--"}
          </span>
          <span className="strip-extra">{gpu.memTotalMB ? formatBytes(gpu.memTotalMB * 1024 * 1024) : ""}</span>
        </div>
        <div className="strip-row">
          <MemoryStick size={14} />
          <span className="strip-key">SWAP</span>
          <span className="strip-value">
            {formatBytes(ram.swapUsed)} / {formatBytes(ram.swapTotal)}
          </span>
          <span className="strip-extra">{system.platform || ""}</span>
        </div>
        {visible.showNetwork !== false && (
          <div className="strip-row">
            <Network size={14} />
            <span className="strip-key">NET</span>
            <span className="strip-value" title={network.adapter}>
              {network.adapter || "--"}
            </span>
            <span className="strip-extra">
              ↓{formatSpeed(network.rxSec)} ↑{formatSpeed(network.txSec)}
            </span>
          </div>
        )}
        <div className="strip-row">
          <Waves size={14} />
          <span className="strip-key">UPTIME</span>
          <span className="strip-value">{formatUptime(system.uptime)}</span>
          <span className="strip-extra">{system.hostname || ""}</span>
        </div>
      </div>
    </section>
  );
}
