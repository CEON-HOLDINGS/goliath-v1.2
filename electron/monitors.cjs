const si = require("systeminformation");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MB = 1024 * 1024;

function runCommand(command, args, timeout = 3000) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(stderr || error.message));
        else resolve(stdout.trim());
      }
    );
  });
}

async function withTimeout(promise, ms, fallback = null) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function parseNvidiaSmi(output) {
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const values = lines.slice(1).map((line) => line.split(",").map((v) => v.trim()));
  if (!values.length) return [];
  return values.map((v) => ({
    name: v[0] || "NVIDIA GPU",
    temp: numberOrNull(v[1]),
    utilization: numberOrNull(v[2]),
    memUsedMB: numberOrNull(v[3]),
    memTotalMB: numberOrNull(v[4]),
    fan: numberOrNull(v[5]),
    source: "nvidia-smi",
  }));
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === "" || value === "[N/A]") return null;
  const parsed = Number.parseFloat(String(value).replace(/[^\d.\-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

async function nvidiaGpus() {
  try {
    const output = await runCommand(
      "nvidia-smi",
      [
        "--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,fan.speed",
        "--format=csv,noheader,nounits",
      ],
      4000
    );
    return parseNvidiaSmi(output);
  } catch {
    return [];
  }
}

const TEMP_CACHE_MS = 10000;
let windowsTempCache = { value: null, expires: 0 };

function plausibleCpuTemp(celsius) {
  return Number.isFinite(celsius) && celsius >= 5 && celsius <= 125 ? Math.round(celsius) : null;
}

async function hardwareMonitorTemp(namespace, source) {
  try {
    const script = `Get-CimInstance -Namespace '${namespace}' -ClassName Sensor -ErrorAction SilentlyContinue | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Name -match 'CPU|Package|Tctl|Tdie' } | Sort-Object Value -Descending | Select-Object -First 1 -ExpandProperty Value`;
    const output = await runCommand(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      3000
    );
    const value = plausibleCpuTemp(numberOrNull(output));
    return value === null ? null : { value, source };
  } catch {
    return null;
  }
}

async function thermalZoneTemp() {
  // Windows reports thermal-zone counters in Kelvin; the hottest zone is the best CPU proxy.
  try {
    const output = await runCommand(
      "typeperf.exe",
      ["\\Thermal Zone Information(*)\\Temperature", "-sc", "1"],
      6000
    );
    const kelvinValues = [...output.matchAll(/"([2-4]\d{2}(?:\.\d+)?)"/g)]
      .map((match) => Number.parseFloat(match[1]))
      .filter((value) => value > 200 && value < 400);
    if (kelvinValues.length) {
      const value = plausibleCpuTemp(Math.max(...kelvinValues) - 273.15);
      if (value !== null) return { value, source: "thermal zone" };
    }
  } catch {
    /* try PowerShell counter below */
  }

  try {
    const script = `$s = Get-Counter -Counter '\\Thermal Zone Information(*)\\Temperature' -ErrorAction SilentlyContinue; if ($s) { $s.CounterSamples | ForEach-Object { $_.CookedValue } | Where-Object { $_ -gt 200 -and $_ -lt 400 } | Sort-Object -Descending | Select-Object -First 1 }`;
    const output = await runCommand(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      8000
    );
    const value = plausibleCpuTemp(numberOrNull(output) - 273.15);
    return value === null ? null : { value, source: "thermal zone" };
  } catch {
    return null;
  }
}

async function acpiThermalTemp() {
  try {
    const script = `$v = Get-CimInstance -Namespace root/WMI -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | ForEach-Object { $_.CurrentTemperature / 10 - 273.15 }; if ($v) { $v | Sort-Object -Descending | Select-Object -First 1 }`;
    const output = await runCommand(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      3000
    );
    const value = plausibleCpuTemp(numberOrNull(output));
    return value === null ? null : { value, source: "ACPI" };
  } catch {
    return null;
  }
}

async function windowsCpuTemp() {
  if (process.platform !== "win32") return null;
  const now = Date.now();
  if (windowsTempCache.expires > now) return windowsTempCache.value;

  const readers = [
    () => hardwareMonitorTemp("root/LibreHardwareMonitor", "LHM"),
    () => hardwareMonitorTemp("root/OpenHardwareMonitor", "OHM"),
    thermalZoneTemp,
    acpiThermalTemp,
  ];

  const results = await Promise.all(readers.map((reader) => reader().catch(() => null)));
  const result = results.find(Boolean) || null;

  windowsTempCache = { value: result, expires: Date.now() + TEMP_CACHE_MS };
  return result;
}

function linuxSysfsTemp() {
  if (process.platform !== "linux") return null;
  const candidates = [];
  try {
    for (const entry of fs.readdirSync("/sys/class/thermal")) {
      if (!/^thermal_zone\d+$/.test(entry)) continue;
      const base = path.join("/sys/class/thermal", entry);
      let type = "";
      try { type = fs.readFileSync(path.join(base, "type"), "utf8").trim().toLowerCase(); } catch { /* optional */ }
      let raw;
      try { raw = Number.parseInt(fs.readFileSync(path.join(base, "temp"), "utf8"), 10); } catch { continue; }
      if (!Number.isFinite(raw)) continue;
      const value = plausibleCpuTemp(Math.abs(raw) > 1000 ? raw / 1000 : raw);
      if (value === null) continue;
      candidates.push({ value, cpuLike: /cpu|package|pkg|core|soc|tdie|tctl/i.test(type) });
    }
  } catch {
    return null;
  }
  const preferred = candidates.filter((item) => item.cpuLike);
  const best = (preferred.length ? preferred : candidates).sort((a, b) => b.value - a.value)[0];
  return best ? { value: best.value, source: "sysfs" } : null;
}

function pickGpu(siGraphics, nvidia) {
  if (nvidia.length) {
    const best = nvidia.reduce((a, b) => ((b.memTotalMB || 0) > (a.memTotalMB || 0) ? b : a));
    return {
      name: best.name,
      temp: best.temp,
      utilization: best.utilization,
      memUsedMB: best.memUsedMB,
      memTotalMB: best.memTotalMB,
      fan: best.fan,
      powerDraw: null,
      powerLimit: null,
      source: best.source,
    };
  }

  const controllers = (siGraphics && siGraphics.controllers) || [];
  const candidates = controllers.filter((c) => c && (c.temperatureGpu !== undefined || c.utilizationGpu !== undefined));
  const pool = candidates.length ? candidates : controllers;
  if (!pool.length) {
    return {
      name: "No GPU detected",
      temp: null,
      utilization: null,
      memUsedMB: null,
      memTotalMB: null,
      fan: null,
      powerDraw: null,
      powerLimit: null,
      source: "unavailable",
    };
  }
  const best = pool.reduce((a, b) => {
    const score = (c) =>
      (c.temperatureGpu || 0) + (c.utilizationGpu || 0) + (c.memoryTotal || 0) / 1024;
    return score(b) > score(a) ? b : a;
  });
  return {
    name: best.name || best.model || "Unknown GPU",
    temp: numberOrNull(best.temperatureGpu),
    utilization: numberOrNull(best.utilizationGpu),
    memUsedMB: numberOrNull(best.memoryUsed),
    memTotalMB: numberOrNull(best.memoryTotal) || numberOrNull(best.vram),
    fan: numberOrNull(best.fanSpeed),
    powerDraw: numberOrNull(best.powerDraw),
    powerLimit: numberOrNull(best.powerLimit),
    source: "systeminformation",
  };
}

const UNAVAILABLE_NETWORK = {
  available: false,
  adapter: null,
  rxSec: null,
  txSec: null,
  rxTotal: null,
  txTotal: null,
};

async function networkStats() {
  const [interfacesResult, countersResult] = await Promise.allSettled([
    withTimeout(si.networkInterfaces(), 12000, null),
    withTimeout(si.networkStats(), 15000, null),
  ]);
  const interfaces = interfacesResult.status === "fulfilled" ? interfacesResult.value : null;
  const counters = countersResult.status === "fulfilled" ? countersResult.value : null;
  if (!Array.isArray(counters) || !counters.length) return UNAVAILABLE_NETWORK;

  const activeNames = new Set(
    (Array.isArray(interfaces) ? interfaces : [])
      .filter((iface) => iface && iface.iface && !iface.virtual && iface.operstate === "up")
      .map((iface) => iface.iface)
  );
  const usable = counters.filter((entry) => {
    if (!entry || !entry.iface || /^lo(?:opback)?$/i.test(entry.iface)) return false;
    if (activeNames.size) return activeNames.has(entry.iface);
    return entry.operstate !== "down";
  });
  if (!usable.length) return UNAVAILABLE_NETWORK;

  const sum = (key) => usable.reduce(
    (total, entry) => total + (Number.isFinite(entry[key]) ? entry[key] : 0),
    0
  );
  const rounded = (value) => Math.round(value * 10) / 10;
  return {
    available: true,
    adapter: usable.length === 1 ? usable[0].iface : `${usable.length} adapters`,
    rxSec: rounded(sum("rx_sec")),
    txSec: rounded(sum("tx_sec")),
    rxTotal: Math.round(sum("rx_bytes")),
    txTotal: Math.round(sum("tx_bytes")),
  };
}

const NETWORK_CACHE_MS = 4000;
let networkCache = { value: UNAVAILABLE_NETWORK, expires: 0, pending: null };

function refreshNetworkStats() {
  const now = Date.now();
  if (networkCache.expires > now) return networkCache.value;
  if (networkCache.pending) return networkCache.pending;
  networkCache.pending = networkStats()
    .then((value) => {
      networkCache = { value, expires: Date.now() + NETWORK_CACHE_MS, pending: null };
      return value;
    })
    .catch(() => {
      networkCache.pending = null;
      return networkCache.value;
    });
  return networkCache.pending;
}

// Warm the counter baseline at startup; the first platform call can take several seconds.
refreshNetworkStats();

async function collectFreshStats() {
  const useSystemInformationTemp = process.platform !== "win32";
  const [loadResult, memResult, graphicsResult, tempResult, cpuResult] = await Promise.allSettled([
    withTimeout(si.currentLoad(), 6000, null),
    withTimeout(si.mem(), 8000, null),
    withTimeout(si.graphics(), 12000, null),
    useSystemInformationTemp ? withTimeout(si.cpuTemperature(), 8000, null) : Promise.resolve(null),
    withTimeout(si.cpu(), 8000, null),
  ]);

  const load = loadResult.status === "fulfilled" ? loadResult.value : null;
  const mem = memResult.status === "fulfilled" ? memResult.value : null;
  const graphics = graphicsResult.status === "fulfilled" ? graphicsResult.value : null;
  const cpuTemp = tempResult.status === "fulfilled" ? tempResult.value : null;
  const cpuInfo = cpuResult.status === "fulfilled" ? cpuResult.value : null;
  // Network counters are refreshed in the background so their multi-second
  // platform query never delays the rest of the vitals snapshot.
  refreshNetworkStats();
  const network = networkCache.value;

  const nvidia = await nvidiaGpus();
  const gpu = pickGpu(graphics, nvidia);

  let cpuTemperature = numberOrNull(cpuTemp && (cpuTemp.main ?? cpuTemp.max));
  let cpuTempSource = cpuTemperature === null ? null : "system";
  if (cpuTemperature === null) {
    const fallback = (await windowsCpuTemp()) || linuxSysfsTemp();
    if (fallback) {
      cpuTemperature = fallback.value;
      cpuTempSource = fallback.source;
    }
  }

  const cpuUsage = load ? load.currentLoad : null;
  const ramTotal = mem ? mem.total : 0;
  const ramUsed = mem ? mem.used : 0;

  return {
    timestamp: Date.now(),
    cpu: {
      usage: cpuUsage === null ? null : Math.round(cpuUsage * 10) / 10,
      temp: cpuTemperature,
      tempSource: cpuTempSource,
      maxTemp: numberOrNull(cpuTemp && cpuTemp.max),
      model: cpuInfo
        ? ([cpuInfo.manufacturer, cpuInfo.brand].filter(Boolean).join(" ").trim() || cpuInfo.model || "Unknown CPU")
        : os.cpus()[0]?.model || "Unknown CPU",
      cores: cpuInfo ? cpuInfo.cores : os.cpus().length,
    },
    gpu,
    ram: {
      total: ramTotal,
      used: ramUsed,
      available: mem ? mem.available : 0,
      percent: ramTotal ? Math.round((ramUsed / ramTotal) * 1000) / 10 : null,
      swapTotal: mem ? mem.swaptotal : 0,
      swapUsed: mem ? mem.swapused : 0,
    },
    network,
    system: {
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname(),
      uptime: os.uptime(),
      release: os.release(),
    },
    limits: { MB },
  };
}

const STATS_CACHE_MS = 4000;
let statsCache = { value: null, expires: 0, pending: null };

async function collectStats() {
  const now = Date.now();
  if (statsCache.value && statsCache.expires > now) return statsCache.value;
  if (statsCache.pending) return statsCache.pending;

  statsCache.pending = collectFreshStats()
    .then((value) => {
      statsCache = { value, expires: Date.now() + STATS_CACHE_MS, pending: null };
      return value;
    })
    .catch((error) => {
      statsCache.pending = null;
      throw error;
    });

  return statsCache.pending;
}

module.exports = { collectStats };
