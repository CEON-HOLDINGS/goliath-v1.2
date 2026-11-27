const crypto = require("node:crypto");
const http = require("node:http");

const TOOLS = [
  {
    name: "goliath_status",
    description: "Read the desktop telemetry snapshot: CPU, GPU, RAM, network, and system info.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "goliath_domains_status",
    description: "Read the last known UP/DOWN status for all monitored domains.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "goliath_domains_check",
    description: "Force an immediate check of all monitored domains from the desktop host.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "goliath_projects_list",
    description: "List GOLIATH's pinned local projects with names, paths, notes, and linked workflows.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "goliath_project_open",
    description: "Open a pinned GOLIATH project folder in the desktop file manager.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Saved project id." },
        path: { type: "string", description: "Optional explicit local path instead of an id." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "goliath_workflows_list",
    description: "List saved GOLIATH workflows and recent runs.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "goliath_workflow_run",
    description: "Run a saved GOLIATH workflow on the desktop host.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Workflow id." },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "goliath_terminal_open",
    description: "Open or reset the GOLIATH terminal in a local directory.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string", description: "Local directory. Defaults to the configured terminal start directory." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "goliath_terminal_send",
    description: "Send text or a command to the active GOLIATH terminal session.",
    inputSchema: {
      type: "object",
      properties: {
        input: { type: "string", description: "Text to send. Include a newline to execute a command." },
      },
      required: ["input"],
      additionalProperties: false,
    },
  },
  {
    name: "goliath_settings_get",
    description: "Read GOLIATH settings with credentials removed.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "goliath_settings_patch",
    description: "Update only the safe display and agent-tool settings whitelisted by GOLIATH.",
    inputSchema: {
      type: "object",
      properties: {
        patch: {
          type: "object",
          description: "Settings patch limited to general, appearance, telemetry display flags, terminal font, and agentTools.",
          additionalProperties: true,
        },
      },
      required: ["patch"],
      additionalProperties: false,
    },
  },
];

function writeJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error("MCP request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve(null);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function asText(value, max = 2000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

class GoliathMcpServer {
  constructor({ invoke, getPublicSettings, patchSettings, log = () => {} }) {
    this.invoke = invoke;
    this.getPublicSettings = getPublicSettings || (() => ({}));
    this.patchSettings = patchSettings || (() => Promise.resolve({ ok: false, error: "Settings updates are unavailable" }));
    this.log = log;
    this.server = null;
    this.url = null;
    this.token = null;
    this.sseClients = new Set();
  }

  async start() {
    if (this.server && this.url) return { url: this.url, token: this.token };
    this.token = crypto.randomBytes(32).toString("hex");
    this.server = http.createServer((req, res) => {
      this._handleRequest(req, res).catch((error) => {
        this.log("GOLIATH MCP request failed:", error.message);
        if (!res.headersSent) writeJson(res, 500, rpcError(null, -32603, error.message));
        else res.end();
      });
    });
    this.server.on("clientError", (error, socket) => {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    });
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => {
        this.server.off("error", reject);
        resolve();
      });
    });
    const address = this.server.address();
    if (!address || typeof address === "string") throw new Error("GOLIATH MCP server did not bind");
    this.url = `http://127.0.0.1:${address.port}/mcp`;
    this.log("GOLIATH MCP server listening", { url: this.url });
    return { url: this.url, token: this.token };
  }

  async stop() {
    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
        /* ignore */
      }
    }
    this.sseClients.clear();
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    this.url = null;
    this.token = null;
    await new Promise((resolve) => server.close(() => resolve()));
  }

  info() {
    return {
      running: Boolean(this.server && this.url),
      url: this.url,
      name: "goliath",
      toolCount: TOOLS.length,
    };
  }

  _authorized(req) {
    const auth = String(req.headers.authorization || "");
    if (!auth.toLowerCase().startsWith("bearer ")) return false;
    const token = auth.slice(7).trim();
    if (!this.token || token.length !== this.token.length) return false;
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(this.token));
  }

  _validOrigin(req) {
    const origin = String(req.headers.origin || "");
    if (!origin || origin === "null") return true;
    try {
      const parsed = new URL(origin);
      return ["127.0.0.1", "localhost", "::1"].includes(parsed.hostname);
    } catch {
      return false;
    }
  }

  async _handleRequest(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      writeJson(res, 400, rpcError(null, -32600, "Invalid URL"));
      return;
    }
    if (pathname !== "/mcp" && pathname !== "/") {
      writeJson(res, 404, rpcError(null, -32601, "Not found"));
      return;
    }
    if (req.method === "DELETE") {
      writeJson(res, 405, rpcError(null, -32600, "Session termination is not required"));
      return;
    }
    if (!this._validOrigin(req)) {
      writeJson(res, 403, rpcError(null, -32002, "Forbidden origin"));
      return;
    }
    if (!this._authorized(req)) {
      writeJson(res, 401, rpcError(null, -32001, "Unauthorized"));
      return;
    }
    if (req.method === "GET") {
      // Streamable HTTP clients may open an event stream for server notifications.
      if (!String(req.headers.accept || "").includes("text/event-stream")) {
        writeJson(res, 405, rpcError(null, -32600, "Use POST for MCP messages"));
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(": goliath-mcp connected\n\n");
      this.sseClients.add(res);
      req.on("close", () => this.sseClients.delete(res));
      return;
    }
    if (req.method !== "POST") {
      writeJson(res, 405, rpcError(null, -32600, "Method not allowed"));
      return;
    }

    const body = await readBody(req);
    if (!body) {
      writeJson(res, 400, rpcError(null, -32700, "Empty MCP request"));
      return;
    }
    const messages = Array.isArray(body) ? body : [body];
    const responses = [];
    for (const message of messages) {
      const response = await this._processMessage(message);
      if (response) responses.push(response);
    }
    if (!responses.length) {
      res.writeHead(202);
      res.end();
      return;
    }
    writeJson(res, 200, Array.isArray(body) ? responses : responses[0]);
  }

  async _processMessage(message) {
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
      return rpcError(message?.id ?? null, -32600, "Invalid JSON-RPC request");
    }
    const id = message.id;
    const isNotification = id === undefined;
    let result;
    try {
      switch (message.method) {
        case "initialize":
          result = {
            protocolVersion: asText(message.params?.protocolVersion, 64) || "2026-07-28",
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: { name: "goliath", version: "1.2.0" },
          };
          break;
        case "notifications/initialized":
        case "notifications/cancelled":
          return null;
        case "ping":
          result = {};
          break;
        case "tools/list":
          result = { tools: TOOLS };
          break;
        case "resources/list":
          result = { resources: [], resourceTemplates: [] };
          break;
        case "prompts/list":
          result = { prompts: [] };
          break;
        case "tools/call":
          result = await this._callTool(message.params?.name, message.params?.arguments || {});
          break;
        default:
          if (isNotification) return null;
          return rpcError(id, -32601, `Method not found: ${message.method}`);
      }
    } catch (error) {
      if (isNotification) return null;
      return rpcError(id, -32603, error.message || "Internal error");
    }
    if (isNotification) return null;
    return { jsonrpc: "2.0", id, result };
  }

  async _callTool(name, args) {
    const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    try {
      let data;
      switch (name) {
        case "goliath_status":
          data = await this.invoke("stats:get");
          break;
        case "goliath_domains_status":
          data = await this.invoke("domain:status");
          break;
        case "goliath_domains_check":
          data = await this.invoke("domain:check");
          break;
        case "goliath_projects_list": {
          const settings = await this.invoke("settings:get");
          data = { ok: true, projects: settings?.projects?.items || [] };
          break;
        }
        case "goliath_project_open": {
          const id = asText(input.id, 120);
          if (!id && !asText(input.path, 1000)) {
            data = { ok: false, error: "A project id or path is required" };
            break;
          }
          data = await this.invoke("app:open-path", { id, path: asText(input.path, 1000) });
          break;
        }
        case "goliath_workflows_list":
          data = await this.invoke("workflow:list");
          break;
        case "goliath_workflow_run": {
          const id = asText(input.id, 120);
          data = id
            ? await this.invoke("workflow:run", id)
            : { ok: false, error: "A workflow id is required" };
          break;
        }
        case "goliath_terminal_open": {
          const cwd = asText(input.cwd, 1000);
          await this.invoke("term:abort");
          data = await this.invoke("term:create", { cwd });
          break;
        }
        case "goliath_terminal_send": {
          const textValue = typeof input.input === "string" ? input.input.slice(0, 8000) : "";
          data = textValue
            ? await this.invoke("term:input", textValue)
            : { ok: false, error: "Terminal input is required" };
          break;
        }
        case "goliath_settings_get":
          data = { ok: true, settings: this.getPublicSettings() };
          break;
        case "goliath_settings_patch": {
          const patch = input.patch && typeof input.patch === "object" && !Array.isArray(input.patch)
            ? input.patch
            : null;
          data = patch
            ? await this.patchSettings(patch)
            : { ok: false, error: "A settings patch object is required" };
          break;
        }
        default:
          data = { ok: false, error: `Unknown tool: ${name}` };
      }
      const text = JSON.stringify(data, null, 2);
      return { content: [{ type: "text", text }], isError: data?.ok === false };
    } catch (error) {
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: false, error: error.message }, null, 2) }],
        isError: true,
      };
    }
  }
}

module.exports = { GoliathMcpServer, GOLIATH_MCP_TOOLS: TOOLS };
