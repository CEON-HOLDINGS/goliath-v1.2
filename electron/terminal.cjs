const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { collectStats } = require("./monitors.cjs");

const HOME = os.homedir();
const isWindows = process.platform === "win32";

function shortCwd(cwd) {
  if (!cwd) return "~";
  if (cwd.toLowerCase() === HOME.toLowerCase()) return "~";
  const prefix = HOME.endsWith(path.sep) ? HOME : HOME + path.sep;
  if (cwd.toLowerCase().startsWith(prefix.toLowerCase())) return `~${path.sep}${cwd.slice(prefix.length).replace(/\\/g, "/")}`;
  return cwd.replace(/\\/g, "/");
}

function promptFor(cwd) {
  return `\x1b[1;36mgoliath\x1b[0m \x1b[38;5;243m${shortCwd(cwd)}\x1b[0m \x1b[1;32m❯\x1b[0m `;
}

function killChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    if (isWindows) {
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      process.kill(-child.pid, "SIGINT");
    }
  } catch {
    try { child.kill("SIGINT"); } catch { /* already gone */ }
  }
}

const HELP_TEXT = [
  "\x1b[1;36mGOLIATH TERMINAL — built-in commands\x1b[0m",
  "  \x1b[1;37mhelp\x1b[0m              show this help",
  "  \x1b[1;37mclear\x1b[0m             clear the screen (Ctrl+L)",
  "  \x1b[1;37mcd <dir>\x1b[0m          change directory ('cd -' for previous)",
  "  \x1b[1;37mpwd\x1b[0m              print working directory",
  "  \x1b[1;37mhistory\x1b[0m           show command history",
  "  \x1b[1;37mecho <text>\x1b[0m       print text",
  "  \x1b[1;37mgoliath status\x1b[0m     print live telemetry summary",
  "  \x1b[1;37mgoliath theme <name>\x1b[0m  cyan | purple | green | amber",
  "  \x1b[1;37mexit\x1b[0m             reset the terminal session",
  "",
  "Any other command runs in your system shell. Use \x1b[1;37m↑/↓\x1b[0m for history,",
  "\x1b[1;37mCtrl+C\x1b[0m to cancel a running command.",
  "",
].join("\r\n");

class TerminalManager {
  constructor(send) {
    this.send = send;
    this.sessions = new Map();
  }

  emit(id, channel, payload) {
    this.send(channel, { id, ...payload });
  }

  write(id, data) {
    this.emit(id, "term:data", { data });
  }

  get(id) {
    return this.sessions.get(id);
  }

  create(id, options = {}) {
    const requested = typeof options.cwd === "string" && options.cwd.trim() ? options.cwd : HOME;
    let cwd = HOME;
    try {
      const resolved = path.resolve(requested);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) cwd = resolved;
    } catch { /* fall back to home */ }

    const session = {
      id,
      cwd,
      previousCwd: HOME,
      history: [],
      historyIndex: 0,
      buffer: "",
      child: null,
      running: false,
      cols: 80,
      rows: 24,
      shell: isWindows ? "cmd.exe" : "/bin/sh",
    };
    this.sessions.set(id, session);
    this.emit(id, "term:ready", { cwd, shell: session.shell });
    this.write(
      id,
      "\x1b[1;35mGOLIATH TERMINAL\x1b[0m \x1b[38;5;243m· local shell · type 'help'\x1b[0m\r\n"
    );
    this.write(id, promptFor(cwd));
    return { ok: true, id, cwd, shell: session.shell };
  }

  resize(id, cols, rows) {
    const session = this.sessions.get(id);
    if (!session) return { ok: false };
    if (Number.isFinite(cols)) session.cols = cols;
    if (Number.isFinite(rows)) session.rows = rows;
    return { ok: true };
  }

  abort(id) {
    const session = this.sessions.get(id);
    if (!session) return { ok: false };
    this.write(id, "^C\r\n");
    if (session.child) killChild(session.child);
    session.child = null;
    session.running = false;
    session.buffer = "";
    session.historyIndex = session.history.length;
    this.write(id, promptFor(session.cwd));
    return { ok: true };
  }

  async input(id, data) {
    const session = this.sessions.get(id);
    if (!session || typeof data !== "string") return { ok: false };

    if (session.running) {
      if (data === "\x03") this.abort(id);
      return { ok: true };
    }

    let i = 0;
    while (i < data.length) {
      // CSI escape sequences (arrow keys, etc.)
      if (data.startsWith("\x1b[", i)) {
        let j = i + 2;
        while (j < data.length && !/[A-Za-z~]/.test(data[j])) j += 1;
        const seq = data.slice(i, j + 1);
        if (seq === "\x1b[A") this.#navigate(session, -1);
        else if (seq === "\x1b[B") this.#navigate(session, 1);
        i = j + 1;
        continue;
      }
      const ch = data[i];
      if (ch === "\x1b") { i += 1; continue; }

      if (ch === "\r" || ch === "\n") {
        this.write(id, "\r\n");
        const command = session.buffer.trim();
        session.buffer = "";
        if (command) {
          session.history.push(command);
          if (session.history.length > 200) session.history.shift();
        }
        session.historyIndex = session.history.length;
        if (command) await this.#execute(session, command);
        else this.write(id, promptFor(session.cwd));
        i += 1;
        continue;
      }

      if (ch === "\x7f" || ch === "\b") {
        if (session.buffer.length) {
          session.buffer = session.buffer.slice(0, -1);
          this.write(id, "\b \b");
        }
        i += 1;
        continue;
      }

      if (ch === "\x03") {
        this.write(id, "^C\r\n" + promptFor(session.cwd));
        session.buffer = "";
        session.historyIndex = session.history.length;
        i += 1;
        continue;
      }

      if (ch === "\x0c") {
        this.write(id, "\x1b[2J\x1b[H" + promptFor(session.cwd) + session.buffer);
        i += 1;
        continue;
      }

      if (ch === "\t") { i += 1; continue; }

      if (ch >= " ") {
        session.buffer += ch;
        this.write(id, ch);
      }
      i += 1;
    }
    return { ok: true };
  }

  #navigate(session, delta) {
    const history = session.history;
    if (!history.length) return;
    let index = session.historyIndex + delta;
    if (index < 0) index = 0;
    if (index > history.length) index = history.length;
    session.historyIndex = index;
    const value = index === history.length ? "" : history[index];
    session.buffer = value;
    this.write(session.id, "\r\x1b[2K" + promptFor(session.cwd) + value);
  }

  async #execute(session, command) {
    const id = session.id;
    const parts = command.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
    const name = (parts[0] || "").toLowerCase();
    const args = parts.slice(1).map((arg) => arg.replace(/^["']|["']$/g, ""));

    if (name === "help" || name === "?") {
      this.write(id, HELP_TEXT);
      this.write(id, promptFor(session.cwd));
      return;
    }
    if (name === "clear" || name === "cls") {
      this.write(id, "\x1b[2J\x1b[H");
      this.write(id, promptFor(session.cwd));
      return;
    }
    if (name === "pwd") {
      this.write(id, session.cwd + "\r\n" + promptFor(session.cwd));
      return;
    }
    if (name === "cd") {
      const target = args[0] || HOME;
      const resolved = target === "-" ? session.previousCwd : path.resolve(session.cwd, target);
      try {
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new Error("Not a directory");
        session.previousCwd = session.cwd;
        session.cwd = resolved;
      } catch {
        this.write(id, `\x1b[31mcd: no such directory: ${target}\x1b[0m\r\n`);
      }
      this.write(id, promptFor(session.cwd));
      return;
    }
    if (name === "history") {
      this.write(id, session.history.map((item, index) => `  ${String(index + 1).padStart(3)}  ${item}`).join("\r\n") + "\r\n");
      this.write(id, promptFor(session.cwd));
      return;
    }
    if (name === "echo") {
      this.write(id, args.join(" ") + "\r\n" + promptFor(session.cwd));
      return;
    }
    if (name === "exit" || name === "logout") {
      session.history = [];
      session.historyIndex = 0;
      this.write(id, "\x1b[38;5;243mSession reset.\x1b[0m\r\n" + promptFor(session.cwd));
      return;
    }
    if (name === "goliath") {
      await this.#goliath(session, args);
      return;
    }

    this.#runProcess(session, command);
  }

  async #goliath(session, args) {
    const id = session.id;
    const sub = (args[0] || "help").toLowerCase();
    if (sub === "status") {
      try {
        const stats = await collectStats();
        const fmt = (value, suffix = "") => (value == null || !Number.isFinite(value) ? "--" : `${Math.round(value)}${suffix}`);
        const lines = [
          "\x1b[1;36mLIVE TELEMETRY\x1b[0m",
          `  CPU      ${fmt(stats.cpu?.usage, "%")}  ·  ${fmt(stats.cpu?.temp, "°C")}`,
          `  GPU      ${fmt(stats.gpu?.temp, "°C")}  ·  ${fmt(stats.gpu?.utilization, "%")} load`,
          `  MEMORY   ${fmt(stats.ram?.percent, "%")}`,
          `  HOST     ${stats.system?.hostname || "--"} · ${stats.system?.platform || "--"}`,
          "",
        ];
        this.write(id, lines.join("\r\n"));
      } catch (error) {
        this.write(id, `\x1b[31mstatus: ${error.message}\x1b[0m\r\n`);
      }
    } else if (sub === "theme") {
      const theme = (args[1] || "").toLowerCase();
      const themes = ["cyan", "purple", "green", "amber"];
      if (!themes.includes(theme)) {
        this.write(id, `\x1b[31mUsage: goliath theme <${themes.join("|")}>\x1b[0m\r\n`);
      } else {
        this.emit(id, "term:action", { action: "theme", value: theme });
        this.write(id, `\x1b[38;5;243mAccent → ${theme}\x1b[0m\r\n`);
      }
    } else if (sub === "clear") {
      this.write(id, "\x1b[2J\x1b[H");
    } else {
      this.write(id, [
        "\x1b[1;36mGOLIATH UTILITIES\x1b[0m",
        "  goliath status          live telemetry summary",
        "  goliath theme <name>    cyan | purple | green | amber",
        "  goliath clear           clear the screen",
        "",
      ].join("\r\n"));
    }
    this.write(id, promptFor(session.cwd));
  }

  #runProcess(session, command) {
    const id = session.id;
    session.running = true;
    let child;
    try {
      child = spawn(command, {
        shell: true,
        cwd: session.cwd,
        env: { ...process.env, COLUMNS: String(session.cols || 80), LINES: String(session.rows || 24) },
        windowsHide: true,
        detached: !isWindows,
      });
    } catch (error) {
      session.running = false;
      this.write(id, `\x1b[31m${error.message}\x1b[0m\r\n` + promptFor(session.cwd));
      return;
    }
    session.child = child;

    const forward = (chunk) => this.write(id, chunk.toString("utf8"));
    child.stdout?.on("data", forward);
    child.stderr?.on("data", forward);

    const finish = (code) => {
      if (session.child !== child) return;
      session.child = null;
      session.running = false;
      this.emit(id, "term:exit", { code });
      this.write(id, promptFor(session.cwd));
    };
    child.on("error", (error) => {
      this.write(id, `\x1b[31m${error.message}\x1b[0m\r\n`);
      finish(1);
    });
    child.on("close", (code) => finish(code));
  }

  destroy(id) {
    const session = this.sessions.get(id);
    if (session?.child) killChild(session.child);
    this.sessions.delete(id);
  }

  destroyAll() {
    for (const id of this.sessions.keys()) this.destroy(id);
  }
}

module.exports = { TerminalManager };
